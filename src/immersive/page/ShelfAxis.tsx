import { ChevronDown12Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { ContextMenu } from '../../kit/context-menu/ContextMenu.tsx';
import type { ContextMenuPoint } from '../../kit/context-menu/contextMenuGeometry.ts';
import { useMediaQuery } from '../../kit/useMediaQuery.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { DURATION_MS } from '../../motion/timing.ts';
import { useQueueCover } from '../../playback/queue/useQueueCover.ts';
import { createWheelStepper } from '../../playback/volume/wheelSteps.ts';
import type { ShelfSort } from '../jewel-case/arrangement.ts';
import { caseSelectedAtom, type CaseEntry } from '../jewel-case/JewelCase.tsx';
import { axisMarks, sectionJump, sectionsOf } from '../jewel-case/shelfSections.ts';
import styles from './ShelfAxis.module.css';
import { createShelfLens, LENS_RADIUS } from './shelfLens.ts';
import { SHELF_SORT_LABELS, useShelfSortMenu } from './useShelfSortMenu.ts';

/** 平面封面为时间轴在下方多让出的高度（CSS 像素）：轴高 28 加与播放栏的间距 12 */
export const SHELF_AXIS_RESERVE = 40;
/** 相邻两张的刻度至少相距这么远（像素）才画每张的短刻度 */
const TICK_GAP = 4;

/** 条目太密、画不下每张一根时，改画等距的刻度，相邻两根隔这么远（像素） */
const RULER_GAP = 6;

/** 指针进轴后停这么久才放大（毫秒），同子菜单的悬停等待；只是划过轴时不放大 */
const HOVER_WAIT_MS = 400;
/**
 * 进轴后沿轴横走这么远（像素）也放大，不必等满：等于放大范围的半宽。
 * 从舞台挪向播放栏时斜着划过 28 像素高的轴，只要比 24° 陡，横向走不到这么远
 */
const HOVER_TRAVEL = LENS_RADIUS;

/** 一个标签要占的宽度（像素）：按字号 12 估算字宽，汉字一类的宽字 12、其余 7，再加与下一个标签的间隔 10 */
const roomOf = (label: string) =>
  [...label].reduce((sum, char) => sum + ((char.codePointAt(0) ?? 0) >= 0x2e80 ? 12 : 7), 10);

type ShelfLens = ReturnType<typeof createShelfLens>;

/** 布局与放大共用相对起始边的位置，刻度或选中标记换位时重新登记 */
function placedAt(lens: ShelfLens, at: number) {
  const style: CSSProperties & { '--at': number } = { '--at': at };
  return {
    style,
    ref(element: HTMLElement | null) {
      if (element) return lens.attach(element, at);
    },
  };
}

const shareOf = (index: number, count: number) => `${((index + 0.5) / count) * 100}%`;

interface MarkerProps {
  readonly lens: ShelfLens;
  readonly labels: readonly string[];
  readonly dragging: boolean;
}

/** 对着选中那张的位置标记，拖动期间上方另有气泡。只有它订阅选中项，轴上的刻度不随浏览重渲染 */
function Marker({ lens, labels, dragging }: MarkerProps) {
  const t = useAtomValueRawSync(translateAtom);
  const selected = useAtomValueRawSync(caseSelectedAtom);
  const count = labels.length;
  if (selected < 0 || selected >= count) return null;
  return (
    <>
      <i className={styles.marker} {...placedAt(lens, (selected + 0.5) / count)} />
      {dragging && (
        <div className={styles.bubble} style={{ insetInlineStart: shareOf(selected, count) }}>
          {labels[selected]}
          <span className={styles.position}>
            {t('immersive.coverflow.axisPosition', { index: selected + 1, count })}
          </span>
        </div>
      )}
    </>
  );
}

export interface ShelfAxisProps {
  /** 架上的条目，各带所在的节 */
  readonly entries: readonly CaseEntry[];
  /** 架上实际用的排序字段，写在轴的左端 */
  readonly sort: ShelfSort;
  /** CD 盒样式开了左右镜像：架上的次序在画面上从右到左，轴跟着对调 */
  readonly mirror: boolean;
  readonly dragging: boolean;
  readonly onDraggingChange: (dragging: boolean) => void;
  /** 选中第几张 */
  readonly onSelect: (index: number) => void;
}

/**
 * Coverflow 专辑状态的时间轴：悬在播放栏上方，位置按架上的序号线性排，刻度按排序字段分节
 * （年份或首字母，见 `sectionLabelOf`）。点或拖到哪里选中哪一张，滚轮按节跳；封面图钉标出正在播放的那张，点它回到那张；
 * 左端的排序名点开排序的选项。没有条目时不画
 *
 * 指针在轴上停一会儿、沿轴移动一段或按下拖着时，附近的刻度、标签、位置标记与图钉照 macOS 程序坞的样子放大：离指针越近越大，间距跟着大小一起撑开，
 * 更远的整体往两边让开，轴的两端与排序名随之外移；指针正下方的位置不动，对着哪一张不变。放大的开合走一段过渡，
 * 之后各件紧跟指针。减弱动态效果时不做。放大期间指针上方写指针所指那一张所在的节，拖动时由气泡接替
 *
 * 只接指针，不进 Tab 顺序与读屏：键盘走舞台的 Home、End、PageUp、PageDown，读屏读舞台的列表
 */
export const ShelfAxis = memo(function ShelfAxis({
  entries,
  sort,
  mirror,
  dragging,
  onDraggingChange,
  onSelect,
}: ShelfAxisProps) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const sortMenu = useShelfSortMenu();
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [lens] = useState(createShelfLens);
  // 轴的最大宽度 1160 加两侧各 32 像素
  const narrow = useMediaQuery('(width < 1224px)');
  useLayoutEffect(() => {
    lens.configure(width, mirror, narrow, reduced);
  }, [lens, width, mirror, narrow, reduced]);
  const count = entries.length;
  // 没有条目时轴不在，有了条目轴挂上后才量得到宽
  const shown = count > 0;
  useLayoutEffect(() => {
    const element = track.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);
  const unknown = t('album.unknownSection');
  const sections = useMemo(() => entries.map((entry) => entry.section ?? ''), [entries]);
  const labels = useMemo(() => sections.map((label) => label || unknown), [sections, unknown]);
  const marks = useMemo(
    () => axisMarks(sectionsOf(labels), count, width, roomOf),
    [labels, count, width],
  );
  // 拖动开始与结束时气泡会变，刻度不用重新登记
  const ticks = width >= count * TICK_GAP ? count : Math.floor(width / RULER_GAP);
  const ruler = useMemo(
    () => (
      <>
        {Array.from({ length: ticks }, (_, at) => (
          <i key={at} className={styles.tick} {...placedAt(lens, (at + 0.5) / ticks)} />
        ))}
        {marks.map((mark) => (
          <Fragment key={mark.at}>
            <i
              className={styles.tick}
              data-major={mark.fits || undefined}
              {...placedAt(lens, mark.at)}
            />
            {mark.fits && (
              <span className={styles.label} {...placedAt(lens, mark.at)}>
                {mark.label}
              </span>
            )}
          </Fragment>
        ))}
      </>
    ),
    [lens, ticks, marks],
  );
  const playingAt = useMemo(() => entries.findIndex((entry) => entry.current), [entries]);
  const cover = useQueueCover(entries[playingAt]?.cover?.path ?? '', false);
  const [sortAt, setSortAt] = useState<ContextMenuPoint | null>(null);
  const [stepper] = useState(createWheelStepper);
  /** 指针对着第几张；轴还没量出宽度或没有条目时为 -1 */
  const indexAt = (clientX: number, box: DOMRect) => {
    if (box.width <= 0 || count === 0) return -1;
    const along = (clientX - box.left) / box.width;
    return Math.max(0, Math.min(count - 1, Math.floor((mirror ? 1 - along : along) * count)));
  };
  // 拖动时指针每动一下都来问，序号变了才换选中项
  const sought = useRef(-1);
  const seek = (clientX: number, box: DOMRect) => {
    const at = indexAt(clientX, box);
    if (at < 0 || at === sought.current) return;
    sought.current = at;
    onSelect(at);
  };
  // 放大时指针上方的提示，写指针所指那一张所在的节。直接改字，指针移动时轴不重渲染
  const hint = useRef<HTMLDivElement>(null);
  const point = (clientX: number, box: DOMRect) => {
    const along = mirror ? box.right - clientX : clientX - box.left;
    lens.point(along);
    const element = hint.current;
    if (!element) return;
    element.style.setProperty('--pointer', String(along));
    const text = labels[indexAt(clientX, box)] ?? '';
    if (element.textContent !== text) element.textContent = text;
  };
  const easing = useRef(0);
  // 进轴时的横坐标与等着放大的计时；不在轴上时为 null
  const entered = useRef<number | null>(null);
  const waiting = useRef(0);
  useEffect(() => {
    if (!shown) return;
    return () => {
      window.clearTimeout(easing.current);
      window.clearTimeout(waiting.current);
      entered.current = null;
      lens.magnify(false);
      onDraggingChange(false);
    };
  }, [shown, onDraggingChange, lens]);
  /** 放大的开合：开合的那一段各件带过渡，走完撤掉，此后紧跟指针 */
  const magnify = (on: boolean) => {
    const element = root.current;
    if (!element || 'lens' in element.dataset === on) return;
    element.dataset['easing'] = '';
    if (on) element.dataset['lens'] = '';
    else delete element.dataset['lens'];
    lens.magnify(on);
    window.clearTimeout(easing.current);
    easing.current = window.setTimeout(() => delete element.dataset['easing'], DURATION_MS.fast);
  };
  /** 指针进轴：停满 `HOVER_WAIT_MS` 或横走满 `HOVER_TRAVEL` 才放大，划过去就离开的不放大 */
  const onPointerEnter = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    point(event.clientX, box);
    entered.current = event.clientX;
    window.clearTimeout(waiting.current);
    waiting.current = window.setTimeout(() => magnify(true), HOVER_WAIT_MS);
  };
  const onPointerLeave = () => {
    entered.current = null;
    window.clearTimeout(waiting.current);
    magnify(false);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    sought.current = -1;
    onDraggingChange(true);
    point(event.clientX, box);
    magnify(true);
    seek(event.clientX, box);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    // 轴的位置只量一次，量在写样式变量之前：写过之后再量，浏览器要当场重算整条轴的样式
    const box = event.currentTarget.getBoundingClientRect();
    point(event.clientX, box);
    const from = entered.current;
    if (from !== null && Math.abs(event.clientX - from) >= HOVER_TRAVEL) magnify(true);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(event.clientX, box);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    // 快速松手时，最后一次移动和抬起的位置可能不同
    const box = event.currentTarget.getBoundingClientRect();
    point(event.clientX, box);
    seek(event.clientX, box);
    onDraggingChange(false);
  };
  const onWheel = (event: WheelEvent) => {
    const steps = stepper(event);
    if (steps === 0) return;
    const to = sectionJump(sections, store.get(caseSelectedAtom), steps > 0 ? -1 : 1);
    if (to >= 0) onSelect(to);
  };
  if (!shown) return null;
  return (
    <>
      {/* 按下不把键盘焦点从舞台拿走，方向键才一直归舞台 */}
      <div
        ref={root}
        className={styles.axis}
        data-scene-element="shelf-axis"
        data-dragging={dragging || undefined}
        data-magnify={!reduced || undefined}
        data-mirror={mirror || undefined}
        aria-hidden
        onMouseDown={(event) => event.preventDefault()}
      >
        <button
          type="button"
          tabIndex={-1}
          className={styles.sort}
          {...placedAt(lens, mirror ? 1 : 0)}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setSortAt({ x: box.left, y: box.top });
          }}
        >
          {t(SHELF_SORT_LABELS[sort])}
          <ChevronDown12Regular />
        </button>
        <div
          ref={track}
          className={styles.track}
          dir={mirror ? 'rtl' : 'ltr'}
          onPointerDown={onPointerDown}
          onPointerEnter={onPointerEnter}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          onPointerUp={onPointerUp}
          onPointerCancel={() => onDraggingChange(false)}
          onLostPointerCapture={() => onDraggingChange(false)}
          onWheel={onWheel}
        >
          {ruler}
          {playingAt >= 0 && (
            <span className={styles['pin-zone']} {...placedAt(lens, (playingAt + 0.5) / count)} />
          )}
          {playingAt >= 0 && (
            <span
              className={styles.pin}
              data-scene-element="shelf-axis-pin"
              {...placedAt(lens, (playingAt + 0.5) / count)}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (event.button === 0) onSelect(playingAt);
              }}
            >
              {cover && (
                <FadeImage steady className={styles.cover} src={cover} alt="" draggable={false} />
              )}
            </span>
          )}
          <Marker lens={lens} labels={labels} dragging={dragging} />
          <div ref={hint} className={styles.hint} data-axis-hint />
        </div>
      </div>
      <ContextMenu
        at={sortAt}
        targetKey="shelf-sort"
        title={t('immersive.coverflow.sort')}
        items={sortMenu.kind === 'submenu' ? sortMenu.items : []}
        backLabel={t('context.back')}
        headless
        onClose={() => setSortAt(null)}
      />
    </>
  );
});
