import { mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { translateAtom } from '../../i18n/locale.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { createWheelStepper } from '../../playback/volume/wheelSteps.ts';
import { EscapeClaimContext, useControlSlots, useSceneFrame } from '../scene/sceneContext.ts';
import {
  FIT,
  MAX_ZOOM,
  clampView,
  landingRect,
  pageLabel,
  pageTotal,
  pageWidths,
  sheetRect,
  sheetsOf,
  visiblePart,
  zoomAt,
  type BookletPage,
  type Leaf,
  type Sheet,
  type View,
} from './booklet.ts';
import { BOOKLET_MM, flightPath } from './bookletFlight.ts';
import { createPageImages, type PageWant } from './bookletImages.ts';
import { ZOOM_STEP, Pager, ZoomKeys, useMapSurface } from './BookletKeys.tsx';
import { createBookletMotion, type Turn } from './bookletMotion.ts';
import { Book, LeafImage, Minimap, type BookProps } from './BookletSheet.tsx';
import styles from './Booklet.module.css';
import { clamp01, smooth } from './springs.ts';
import { DISTANCE } from './formation.ts';

/** 取出进度在此值以内时，小册子与盒盖内的纸张交叠过渡。超过后隐藏盒盖内的纸张，放回时相反 */
const LID = 0.15;
/** 取出前等待封面与最后一页图片的最长时间（毫秒），避免飞行途中才显示图片 */
const FACE_WAIT_MS = 300;
/** 点击翻页前等待的时间（毫秒），用于区分双击 */
const DOUBLE_TAP_MS = 250;
/** Ctrl + 滚轮与捏合缩放时，每像素滚动量对应的指数系数 */
const WHEEL_ZOOM = 0.002;
/** 按下后移动超过此距离（CSS 像素）视为拖动，不视为点击 */
const DRAG_SLOP = 4;

/** 小册子的封面（落地时朝前）与最后一页（在盒盖中朝外）。外封包含左页时，左页即最后一页 */
function facesOf(sheets: readonly Sheet[]): { cover: Leaf | null; last: Leaf | null } {
  const leafOf = (sheet: Sheet | undefined, prefer: 'left' | 'right'): Leaf | null => {
    if (!sheet) return null;
    if (sheet.kind === 'loose') return { page: sheet.page, half: 'whole' };
    return prefer === 'right' ? (sheet.right ?? sheet.left) : (sheet.left ?? sheet.right);
  };
  const outer = sheets[0]?.kind === 'open' ? sheets[0].left : null;
  return { cover: leafOf(sheets[0], 'right'), last: outer ?? leafOf(sheets.at(-1), 'left') };
}

/** 一个版面在当前帧的绘制参数，不含缩放与平移 */
type Layout = Omit<BookProps, 'images' | 'view'> & { readonly key: string };

/**
 * 当前翻页状态对应的版面。停止时为一个版面。两个翻开的版面之间翻动一张纸，正面为前一版面的右页，背面为后一版面的左页。
 * 遇到长折页或竖长页、翻动的纸缺少一面，或减弱动态效果时，两个版面以淡入淡出过渡
 */
function booksAt(
  { lo, hi, progress }: Turn,
  sheets: readonly Sheet[],
  pages: readonly BookletPage[],
  stage: { width: number; height: number },
  reduced: boolean,
): Layout[] {
  const from = sheets[lo];
  const to = sheets[hi];
  if (!from || !to) return [];
  const flat = (sheet: Sheet, key: number): Layout => ({
    key: `${key}`,
    rect: sheetRect(sheet, pages, stage),
    ...(sheet.kind === 'loose'
      ? { loose: { page: sheet.page, half: 'whole' } }
      : { left: sheet.left, right: sheet.right }),
  });
  if (lo === hi || progress < 1e-3) return [flat(from, lo)];
  if (progress > 1 - 1e-3) return [flat(to, hi)];
  if (!reduced && from.kind === 'open' && to.kind === 'open' && from.right && to.left)
    return [
      {
        ...flat(from, lo),
        right: to.right,
        leaf: { front: from.right, back: to.left, progress },
      },
    ];
  return [
    { ...flat(from, lo), opacity: 1 - progress },
    { ...flat(to, hi), opacity: progress },
  ];
}

export interface BookletProps {
  readonly pages: readonly BookletPage[];
  /** 盒盖内页当前的变换（`pageMatrix`），作为取出的起点与放回的终点。没有时以淡入淡出过渡 */
  readonly origin: () => number[] | null;
  /** 小册子离开盒盖的程度（0 到 1）。取出时随小册子淡入而增大，为 1 时应隐藏盒盖内的纸张，放回时相反 */
  readonly onLid: (amount: number) => void;
  /** 取出的进度（0 到 1），供调用方虚化舞台并淡出周围的界面 */
  readonly onProgress: (amount: number) => void;
  /** 是否仍有页图需要读取，为 true 时盒子应暂停读图 */
  readonly onBusy: (busy: boolean) => void;
  /** 开始放回时调用，此后舞台应恢复响应操作 */
  readonly onClosing: () => void;
  /** 放回完成时调用 */
  readonly onClosed: () => void;
  /** 所有页图都无法读取时调用 */
  readonly onDead: () => void;
}

/**
 * 歌词本。扫描的小册子从盒盖中取出，展开为左右两页，可以翻页、放大与平移
 *
 * - 点击右页、→、PageDown 或向下滚动：下一个版面
 * - 点击左页、←、PageUp 或向上滚动：上一个版面
 * - Home、End：第一个与最后一个版面
 * - Ctrl + 滚轮、捏合、+、−、0 或双击：缩放。放大后拖动或滚动可以平移，翻页时恢复为适应窗口
 * - 点击版面以外的区域：放回
 * - Esc 与右上角的退出键：放大时恢复为适应窗口，其余情况放回。取出途中按下时沿原路返回
 *
 * 翻页与缩放在取出完成后可用。动画由 `bookletMotion` 的弹簧驱动，期间每帧重新渲染此组件
 */
export function Booklet({
  pages,
  origin,
  onLid,
  onProgress,
  onBusy,
  onClosing,
  onClosed,
  onDead,
}: BookletProps) {
  const t = useAtomValueRawSync(translateAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const frame = useSceneFrame();
  const slots = useControlSlots();
  const claimEscape = useContext(EscapeClaimContext);
  const mapSurface = useMapSurface();
  const stage = useMemo(
    () => ({ width: frame.width, height: frame.height }),
    [frame.width, frame.height],
  );
  const sheets = useMemo(() => sheetsOf(pages), [pages]);
  const total = useMemo(() => pageTotal(pages), [pages]);
  const faces = useMemo(() => facesOf(sheets), [sheets]);
  const [motion] = useState(() => {
    const first = sheets[0];
    return createBookletMotion(
      sheets.length,
      first?.kind === 'open' && !!first.left && !!first.right,
    );
  });
  useLayoutEffect(() => motion.setReduced(reduced), [motion, reduced]);
  const [, setTick] = useState(0);
  const [dragging, setDragging] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const tap = useRef(0);
  const handlers = useRef({ onLid, onProgress, onBusy, onClosing, onClosed, onDead });
  handlers.current = { onLid, onProgress, onBusy, onClosing, onClosed, onDead };
  const waiters = useRef(new Set<() => void>());
  const [images] = useState(() =>
    createPageImages(
      pages,
      () => {
        setTick((tick) => tick + 1);
        for (const wake of waiters.current) wake();
        if (images.dead) handlers.current.onDead();
      },
      (busy) => handlers.current.onBusy(busy),
    ),
  );
  useEffect(() => () => images.dispose(), [images]);
  // 飞行路径，取出时按盒盖的位置计算，放回时重新计算。小册子按落地时的大小排版，`q` 是落地时每毫米的像素数
  const landing = sheets[0] ? landingRect(sheets[0], pages, stage) : null;
  const q = (landing?.width ?? BOOKLET_MM) / BOOKLET_MM;
  const path = useRef<((progress: number) => string) | null>(null);
  const flight = (): ((progress: number) => string) | null => {
    const start = reduced ? null : origin();
    return start && landing ? flightPath(start, landing, stage, q) : null;
  };
  const [launchPath] = useState(flight);
  path.current ??= launchPath;

  // 逐帧推进弹簧，仍在运动时请求下一帧，停止后不再渲染
  const raf = useRef(0);
  const last = useRef(0);
  const told = useRef({ lid: 0, out: 0 });
  const done = useRef(false);
  const tick = useRef<(time: number) => void>(() => undefined);
  tick.current = (time: number) => {
    raf.current = 0;
    const dt = Math.min(0.05, Math.max(0, (time - last.current) / 1000));
    last.current = time;
    const moving = motion.step(dt);
    const lid = smooth(0, LID, motion.out);
    const progress = clamp01(motion.out);
    if (lid !== told.current.lid) handlers.current.onLid(lid);
    if (progress !== told.current.out) handlers.current.onProgress(progress);
    told.current = { lid, out: progress };
    if (motion.closing && !moving && !done.current) {
      done.current = true;
      handlers.current.onClosed();
      return;
    }
    setTick((count) => count + 1);
    if (moving) raf.current = requestAnimationFrame((next) => tick.current(next));
  };
  // 只读取 ref，使引用保持不变，只注册一次的回调也可以使用
  const [kick] = useState(() => () => {
    if (raf.current || done.current) return;
    last.current = performance.now();
    raf.current = requestAnimationFrame((next) => tick.current(next));
  });
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const target = motion.target;
  const targetSheet = sheets[target];
  const rect = targetSheet
    ? sheetRect(targetSheet, pages, stage)
    : { x: 0, y: 0, width: 1, height: 1 };
  const goal = motion.goal;
  const zoomed = goal.zoom > 1;
  const resting = motion.resting;
  const landed = motion.landed;

  // 页图的读取次序：飞行期间先读取封面与最后一页，之后依次为目标版面、翻动的纸两侧的版面，以及目标前后各两个版面。
  // 放大时目标版面读取原图。正在显示的版面始终在读取列表中，翻页途中不会释放
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const { lo, hi } = motion.turn;
  useEffect(() => {
    const list: PageWant[] = [];
    const seen = new Set<number>();
    const push = (page: number, width: number) => {
      if (seen.has(page)) return;
      seen.add(page);
      list.push({ page, width });
    };
    const add = (index: number, original = false) => {
      const sheet = sheets[index];
      if (!sheet) return;
      for (const { page, width } of pageWidths(sheet, pages, stage))
        push(page, original ? Infinity : Math.ceil(width * ratio));
    };
    if (!resting) {
      add(0);
      add(sheets.length - 1);
    }
    add(target, zoomed);
    for (const index of [
      lo,
      hi,
      target + 1,
      target - 1,
      0,
      sheets.length - 1,
      target + 2,
      target - 2,
    ])
      add(index);
    images.want(list);
  }, [images, sheets, pages, stage, ratio, target, zoomed, resting, lo, hi]);

  useLayoutEffect(() => root.current?.focus({ preventScroll: true }), []);

  // 封面与最后一页的图片就绪后开始飞行，最多等待 FACE_WAIT_MS。等待期间仍显示盒盖内的纸张
  useEffect(() => {
    const ready = () =>
      [faces.cover, faces.last].every(
        (leaf) => !leaf || images.bitmap(leaf.page) !== null || images.failed(leaf.page),
      );
    let launched = false;
    const launch = () => {
      if (launched) return;
      launched = true;
      motion.launch();
      kick();
    };
    const check = () => {
      if (ready()) launch();
    };
    const timer = window.setTimeout(launch, FACE_WAIT_MS);
    const set = waiters.current;
    set.add(check);
    check();
    return () => {
      window.clearTimeout(timer);
      set.delete(check);
    };
  }, [images, faces, motion, kick]);

  const go = (delta: number) => {
    if (!motion.landed) return;
    window.clearTimeout(tap.current);
    motion.go(motion.target + delta);
    motion.setView(FIT, true);
    kick();
  };
  const goTo = (index: number) => go(index - motion.target);
  const close = () => {
    if (motion.closing) return;
    window.clearTimeout(tap.current);
    path.current = flight() ?? (motion.resting ? null : path.current);
    motion.close();
    handlers.current.onClosing();
    kick();
  };
  const zoomTo = (zoom: number, x = stage.width / 2, y = stage.height / 2, glide = true) => {
    if (!motion.landed) return;
    motion.setView(zoomAt(motion.goal, zoom, x, y, rect, stage), glide);
    kick();
  };
  const pan = (dx: number, dy: number) => {
    const from = motion.goal;
    motion.setView(clampView({ ...from, x: from.x + dx, y: from.y + dy }, rect, stage), false);
    kick();
  };
  /** 处理 Esc 与退出键：放大时恢复为适应窗口，其余情况放回歌词本 */
  const escape = () => {
    if (motion.landed && motion.goal.zoom > 1) zoomTo(1);
    else close();
  };
  const escapeNow = useRef(escape);
  escapeNow.current = escape;

  // 取出期间，右上角的退出键用于放回歌词本，不退出沉浸视图
  const closing = motion.closing;
  const putBackLabel = t('immersive.jewelCase.putBackBooklet');
  useEffect(() => {
    if (!claimEscape || closing) return;
    claimEscape({ label: putBackLabel, run: () => escapeNow.current() });
    return () => claimEscape(null);
  }, [claimEscape, closing, putBackLabel]);

  const usable = () => motion.landed;
  useCommand({
    id: 'immersive.jewelCase.booklet.next',
    layer: 'overlay',
    keys: [{ key: 'ArrowRight' }, { key: 'PageDown' }],
    enabled: usable,
    run: () => go(1),
  });
  useCommand({
    id: 'immersive.jewelCase.booklet.previous',
    layer: 'overlay',
    keys: [{ key: 'ArrowLeft' }, { key: 'PageUp' }],
    enabled: usable,
    run: () => go(-1),
  });
  useCommand({
    id: 'immersive.jewelCase.booklet.ends',
    layer: 'overlay',
    keys: [{ key: 'Home' }, { key: 'End' }],
    enabled: usable,
    run: (input) => goTo(input?.key === 'Home' ? 0 : sheets.length - 1),
  });
  useCommand({
    id: 'immersive.jewelCase.booklet.zoom',
    layer: 'overlay',
    keys: [{ key: '+' }, { key: '+', shift: true }, { key: '=' }, { key: '-' }, { key: '0' }],
    enabled: usable,
    run: (input) => {
      const zoom = motion.goal.zoom;
      if (input?.key === '0') zoomTo(1);
      else zoomTo(input?.key === '-' ? zoom / ZOOM_STEP : zoom * ZOOM_STEP);
    },
  });
  useCommand({
    id: 'immersive.jewelCase.booklet.close',
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    enabled: () => !motion.closing,
    run: escape,
  });

  const [stepper] = useState(createWheelStepper);
  const local = (x: number, y: number) => {
    const box = root.current?.getBoundingClientRect();
    return { x: x - (box?.left ?? 0), y: y - (box?.top ?? 0) };
  };
  // 需要阻止浏览器以 Ctrl + 滚轮缩放整个页面。React 注册的滚轮监听为被动监听，无法阻止默认行为，因此在此自行注册
  const wheel = useRef<(event: WheelEvent) => void>(() => undefined);
  wheel.current = (event: WheelEvent) => {
    event.preventDefault();
    if (!motion.landed) return;
    const point = local(event.clientX, event.clientY);
    const lines = event.deltaMode === 1 ? 100 / 3 : 1;
    if (event.ctrlKey) {
      zoomTo(
        motion.goal.zoom * Math.exp(-event.deltaY * lines * WHEEL_ZOOM),
        point.x,
        point.y,
        false,
      );
    } else if (motion.goal.zoom > 1) {
      if (event.shiftKey) pan(-event.deltaY * lines, 0);
      else pan(-event.deltaX * lines, -event.deltaY * lines);
    } else {
      const steps = stepper(event);
      if (steps !== 0) go(-steps);
    }
  };
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const listener = (event: WheelEvent) => wheel.current(event);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, []);

  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  const moved = useRef(false);
  const control = (target: EventTarget) =>
    target instanceof Element && target.closest('[data-booklet-control]') !== null;
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    moved.current = false;
    if (event.button !== 0 || !motion.landed || control(event.target)) return;
    drag.current = { x: event.clientX, y: event.clientY, view: motion.goal, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    if (!from.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    from.moved = true;
    if (from.view.zoom <= 1) return;
    setDragging(true);
    motion.setView(
      clampView({ ...from.view, x: from.view.x + dx, y: from.view.y + dy }, rect, stage),
      false,
    );
    kick();
  };
  const onPointerUp = () => {
    moved.current = drag.current?.moved ?? false;
    drag.current = null;
    setDragging(false);
  };
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (moved.current || !motion.landed || control(event.target) || motion.goal.zoom > 1) return;
    const point = local(event.clientX, event.clientY);
    const inside =
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height;
    if (!inside) {
      close();
      return;
    }
    const delta = point.x < rect.x + rect.width / 2 ? -1 : 1;
    window.clearTimeout(tap.current);
    tap.current = window.setTimeout(() => go(delta), DOUBLE_TAP_MS);
  };
  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    window.clearTimeout(tap.current);
    if (!motion.landed || control(event.target)) return;
    const point = local(event.clientX, event.clientY);
    if (motion.goal.zoom > 1) zoomTo(1);
    else zoomTo(2, point.x, point.y);
  };
  useEffect(() => () => window.clearTimeout(tap.current), []);

  // 当前帧的绘制参数
  const out = motion.out;
  const flying = resting ? null : path.current;
  const view = motion.view;
  const count = sheets.length;
  const fade = path.current ? 1 : clamp01(out);
  const books = booksAt(motion.turn, sheets, pages, stage, reduced);
  // 不透明度应设置在不参与三维变换的这一层。设置在小册子上会使其三维效果失效，背面朝前时显示为镜像的正面
  const flightStyle: CSSProperties & Record<`--${string}`, string> = {
    perspective: `${DISTANCE}px`,
    opacity: smooth(0, LID, out),
    '--q': `${q}px`,
  };
  const frameRect = sheetRect(
    { kind: 'open', left: null, right: null, first: 0, last: 0 },
    pages,
    stage,
  );
  const away = !landed;

  return (
    <div
      ref={root}
      className={styles.booklet}
      role="region"
      tabIndex={-1}
      aria-label={t('immersive.jewelCase.booklet')}
      data-zoomed={zoomed || undefined}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div className={styles.dim} style={{ opacity: clamp01(out) }} />
      {!flying &&
        books.map(({ key, ...book }) => (
          <Book
            key={key}
            {...book}
            images={images}
            view={view}
            opacity={(book.opacity ?? 1) * fade}
            unfold={motion.unfold}
          />
        ))}
      {flying && landing && (
        <div className={styles.flight} style={flightStyle}>
          <div className={styles.flyer} style={{ transform: flying(out) }}>
            <div>{faces.last && <LeafImage images={images} leaf={faces.last} />}</div>
            {/* 背面显示落地后的版面，位置以落地时的右页为基准。取出时在落地后展开，放回时合页与飞回同时进行 */}
            <div data-back>
              {books.map(({ key, rect: at, ...book }) => (
                <Book
                  key={key}
                  {...book}
                  rect={{ ...at, x: at.x - landing.x, y: at.y - landing.y }}
                  images={images}
                  view={view}
                  unfold={motion.unfold}
                />
              ))}
            </div>
          </div>
        </div>
      )}
      {targetSheet && (
        <Pager
          className={styles.pager}
          style={{ top: frameRect.y + frameRect.height + 24 }}
          label={pageLabel(targetSheet, total)}
          canPrevious={target > 0}
          canNext={target < count - 1}
          away={away}
          onStep={go}
        />
      )}
      {landed && zoomed && targetSheet && (
        <Minimap
          sheet={targetSheet}
          images={images}
          ratio={rect.width / rect.height}
          part={visiblePart(view, rect, stage)}
          className={mergeClasses(styles.minimap, mapSurface)}
          onDrag={(dx, dy) => pan(-dx * rect.width * goal.zoom, -dy * rect.height * goal.zoom)}
        />
      )}
      {slots?.corner &&
        createPortal(
          <ZoomKeys zoom={goal.zoom} max={MAX_ZOOM} away={away} onZoom={(zoom) => zoomTo(zoom)} />,
          slots.corner,
        )}
    </div>
  );
}
