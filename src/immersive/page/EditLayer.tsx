import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type SVGProps,
  type WheelEvent,
} from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { SceneLayoutEntry } from '../presets/presets.ts';
import {
  settleValue,
  type EditHandle,
  type EditHandles,
  type EditTarget,
  type HandleGuide,
  type Point,
  type Size,
} from '../scene/editHandles.ts';
import { mergeOptions, withStoredOption, type StoredOptions } from '../scene/presetOptions.ts';
import { useSceneFrame } from '../scene/sceneContext.ts';
import { presetOptionsPref } from '../scene/scenePrefs.ts';
import { editPointedAtom, openEditPage, pointEditOption } from './editSession.ts';
import type { EditLayerProps } from './EditHost.tsx';
import styles from './EditLayer.module.css';
import { hitTarget, useTargets } from './editTargets.ts';
import { withoutOptions, writePresetOptions } from './PresetSections.tsx';
import { useBlankClick } from './useBlankClick.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

/** 画面上能点的元素的名字 */
const TARGET_LABELS: Readonly<Record<string, MessageKey>> = {
  cover: 'immersive.edit.target.cover',
  capsule: 'immersive.group.capsule',
};

const NONE: EditHandles = { handles: [], gestures: [] };
const EMPTY: StoredOptions = {};

/** 小签的高，以及它离元素、离握条的间距 */
const TAG_HEIGHT = 32;
const TAG_GAP = 8;
/** 线在窗口这一比例以右时，小签放到线的左边，不压到面板底下 */
const TAG_FLIP = 0.6;
/** 元素顶到窗口上缘时，名字写在里面，与顶部的键同一行 */
const TAG_INSET = { x: 32, y: 20 };

/**
 * 描框：指针指到的元素带名字，当前内页的元素只描一圈（贴着窗口边的封面不描）。贴合元素的实际边缘与圆角，线在元素内侧；
 * 贴着或超出窗口边缘的边推到窗外，不画半条线
 */
function Outline({
  target,
  box,
  label,
}: {
  readonly target: EditTarget;
  readonly box: Size;
  readonly label?: string;
}) {
  const { rect, radius } = target;
  const left = rect.x <= 0.5 ? -4 : rect.x;
  const top = rect.y <= 0.5 ? -4 : rect.y;
  const right = rect.x + rect.width >= box.width - 0.5 ? box.width + 4 : rect.x + rect.width;
  const bottom = rect.y + rect.height >= box.height - 0.5 ? box.height + 4 : rect.y + rect.height;
  if (right <= left || bottom <= top) return null;
  const outside = top >= TAG_HEIGHT + TAG_GAP;
  return (
    <>
      <div
        className={styles.outline}
        style={{ left, top, width: right - left, height: bottom - top, borderRadius: radius }}
      />
      {label && (
        <span
          className={styles.tag}
          style={
            outside
              ? { left: Math.max(left, 0), top: top - TAG_HEIGHT - TAG_GAP }
              : { left: Math.max(left, 0) + TAG_INSET.x, top: Math.max(top, 0) + TAG_INSET.y }
          }
        >
          {label}
        </span>
      )}
    </>
  );
}

/** 握条的位置：直线的中点，椭圆弧最外的一点 */
function gripOf(guide: HandleGuide): Point {
  if (guide.kind === 'ellipse') return { x: guide.center.x + guide.rx, y: guide.center.y };
  return { x: (guide.from.x + guide.to.x) / 2, y: (guide.from.y + guide.to.y) / 2 };
}

/** 线的渐变走向：沿着线，两端淡出。弧按竖向算 */
function fadeOf(guide: HandleGuide): { readonly from: Point; readonly to: Point } {
  if (guide.kind === 'line') return guide;
  const { x, y, height } = guide.clip;
  return { from: { x, y }, to: { x, y: y + height } };
}

type GuideEvents = Pick<
  SVGProps<SVGElement>,
  'onPointerEnter' | 'onPointerLeave' | 'onPointerDown' | 'onDoubleClick'
>;

/** 一层线：直线，或裁在 `clip` 里的椭圆弧 */
function Shape({
  guide,
  className,
  stroke,
  clip,
  events,
}: {
  readonly guide: HandleGuide;
  readonly className: string;
  /** 描边用的渐变标识；命中带不给 */
  readonly stroke?: string;
  readonly clip: string | undefined;
  readonly events?: GuideEvents;
}) {
  const paint = stroke && `url(#${stroke})`;
  if (guide.kind === 'line') {
    return (
      <line
        className={className}
        stroke={paint}
        x1={guide.from.x}
        y1={guide.from.y}
        x2={guide.to.x}
        y2={guide.to.y}
        {...events}
      />
    );
  }
  return (
    <ellipse
      className={className}
      stroke={paint}
      cx={guide.center.x}
      cy={guide.center.y}
      rx={guide.rx}
      ry={guide.ry}
      clipPath={clip && `url(#${clip})`}
      {...events}
    />
  );
}

/** 一条能拖的线：深色垫底、看得见的线、两侧各 6 像素的命中带。前两层用同一走向的渐变，两端淡出 */
function Guide({
  id,
  guide,
  events,
}: {
  readonly id: string;
  readonly guide: HandleGuide;
  readonly events: GuideEvents;
}) {
  const { from, to } = fadeOf(guide);
  const clip = guide.kind === 'ellipse' ? `${id}-clip` : undefined;
  const fade = (name: string, className: string | undefined) => (
    <linearGradient
      id={`${id}-${name}`}
      className={className}
      gradientUnits="userSpaceOnUse"
      x1={from.x}
      y1={from.y}
      x2={to.x}
      y2={to.y}
    >
      <stop offset="0" stopOpacity="0" />
      <stop offset="0.3" />
      <stop offset="0.7" />
      <stop offset="1" stopOpacity="0" />
    </linearGradient>
  );
  return (
    <g>
      {fade('halo', styles.haloFade)}
      {fade('line', styles.lineFade)}
      {guide.kind === 'ellipse' && (
        <clipPath id={clip}>
          <rect {...guide.clip} />
        </clipPath>
      )}
      <Shape guide={guide} className={styles.halo} stroke={`${id}-halo`} clip={clip} />
      <Shape guide={guide} className={styles.stroke} stroke={`${id}-line`} clip={clip} />
      <Shape guide={guide} className={styles.hit} clip={clip} events={events} />
    </g>
  );
}

/**
 * 设置编辑时盖在预设画面上的一层：接管指针，画出能点的元素与当前内页能拖的线
 *
 * 指到元素时描框写名，点一下进入第一个以它为目标的内页；当前内页的目标就是它时不动。线由预设声明
 * （`PresetEntry.handles`），平时是两端渐隐的细线，中段带握条；指到或拖动时换成强调色，旁边写项名与值，
 * 面板里对应的一行同时亮起，反过来指到那一行时线也亮。值按步长取整、夹在范围里，变了才写存档；双击线回到缺省。
 * 手势目标（满幅封面）上可以直接拖着取景、滚轮缩放。点在元素与线以外等于「完成」
 *
 * 拖动时面板让位，画面上只留正在拖的那条线与它的值，取景时一条线也不留。
 * 这一层不接键盘焦点，对读屏隐藏：同样的值都能在面板里调
 */
export function EditLayer({
  pages,
  current,
  onDragging,
  leaving,
  quiet,
  preset,
  centered,
}: EditLayerProps & { readonly preset: SceneLayoutEntry; readonly centered: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const frame = useSceneFrame();
  const layer = useRef<HTMLDivElement>(null);
  const targets = useTargets(layer);
  const stored = useAtomValueRawSync(presetOptionsPref.atom)[preset.id] ?? EMPTY;
  const values = useMemo(() => mergeOptions(preset.schema, stored), [preset.schema, stored]);
  const box = useMemo(
    () => ({ width: frame.width, height: frame.height }),
    [frame.width, frame.height],
  );
  const plan = useMemo(
    () => preset.handles?.({ box, centered, values, targets }) ?? NONE,
    [preset, box, centered, values, targets],
  );
  const handles = plan.handles.filter((handle) => handle.group === current?.id);
  const gesture = plan.gestures.find((candidate) => candidate.group === current?.id);
  const [hover, setHover] = useState<string | null>(null);
  // 指着的项记在编辑状态里，与面板的行共用；拖动时线另记一份，指针移出去仍算拖着它
  const pointed = useAtomValueRawSync(editPointedAtom);
  const [over, setOver] = useState(false);
  const [held, setHeld] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  /** 取景与缩放没有线，值写在指针旁 */
  const [readout, setReadout] = useState<{ readonly text: string; readonly at: Point } | null>(
    null,
  );

  const items = preset.panel.flatMap((group) => group.items);
  const describe = (next: Readonly<Record<string, unknown>>) =>
    Object.entries(next)
      .map(([key, value]) => {
        const item = items.find((candidate) => candidate.key === key);
        return item ? `${t(item.label)} ${String(value)}${item.unit ?? ''}` : '';
      })
      .filter(Boolean)
      .join(FACT_GAP);

  /** 按步长取整、夹到范围里再写存档，返回取整后的值 */
  const write = (raw: Readonly<Record<string, number>>): Record<string, number> => {
    const latest = store.get(presetOptionsPref.atom)[preset.id] ?? EMPTY;
    let next = latest;
    const settled: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw)) {
      const spec = Object.hasOwn(preset.schema, key) ? preset.schema[key] : undefined;
      settled[key] = settleValue(spec, value);
      next = withStoredOption(preset.schema, next, key, settled[key]);
    }
    if (next !== latest) writePresetOptions(store, preset, next);
    return settled;
  };

  const toScene = (event: { readonly clientX: number; readonly clientY: number }): Point => {
    const origin = layer.current?.getBoundingClientRect();
    return { x: event.clientX - (origin?.left ?? 0), y: event.clientY - (origin?.top ?? 0) };
  };

  /** 开始拖动。`key` 是正在拖的线，取景时给 null */
  const track = (
    event: PointerEvent<Element>,
    apply: (point: Point) => Readonly<Record<string, number>>,
    key: string | null,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    onDragging(true);
    setDragging(true);
    setHeld(key);
    // 拖的可能是 SVG 图元（Element 类型），事件收窄后才取得到指针坐标
    const move = (next: Event) => {
      if (!(next instanceof MouseEvent)) return;
      const point = toScene(next);
      const settled = write(apply(point));
      if (key === null) setReadout({ text: describe(settled), at: point });
    };
    const end = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', end);
      element.removeEventListener('pointercancel', end);
      element.removeEventListener('lostpointercapture', end);
      onDragging(false);
      setDragging(false);
      setHeld(null);
      setReadout(null);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    element.addEventListener('lostpointercapture', end);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const hit = hitTarget(targets, toScene(event));
    if (gesture && hit === gesture.target) {
      const start = toScene(event);
      const captured = gesture;
      track(event, (point) => captured.drag({ x: point.x - start.x, y: point.y - start.y }), null);
      return;
    }
    if (hit === null || hit === current?.target) return;
    const page = pages.find((candidate) => candidate.target === hit);
    if (page) openEditPage(store, page.id);
  };

  const onBlank = useBlankClick(!leaving);
  const onClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    // 线是这一层的子元素，点在线上不算空白
    if (event.target !== event.currentTarget) return;
    if (hitTarget(targets, toScene(event)) === null) onBlank(event);
  };

  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!gesture || event.deltaY === 0 || hitTarget(targets, toScene(event)) !== gesture.target)
      return;
    write(gesture.wheel(event.deltaY < 0 ? 1 : -1));
  };

  const eventsOf = (handle: EditHandle): GuideEvents => ({
    onPointerEnter: () => {
      setOver(true);
      pointEditOption(store, handle.key, true);
    },
    onPointerLeave: () => {
      setOver(false);
      pointEditOption(store, handle.key, false);
    },
    onPointerDown: (event) =>
      track(event, (point) => ({ [handle.key]: handle.value(point) }), handle.key),
    onDoubleClick: () => writePresetOptions(store, preset, withoutOptions(stored, [handle.key])),
  });

  const active = held ?? pointed;
  // 拖动时只画正在拖的那条线，取景时一条也不画
  const shown = dragging ? handles.filter((handle) => handle.key === held) : handles;
  const lit = shown.find((handle) => handle.key === active);
  const grip = lit?.guides[0] && gripOf(lit.guides[0]);
  const selected = current?.target ? targets[current.target] : undefined;
  const hovered = hover && hover !== current?.target && !over ? targets[hover] : undefined;
  const busy = quiet || dragging;
  return (
    <div
      ref={layer}
      className={styles.layer}
      aria-hidden
      data-edit-layer
      data-leaving={leaving || undefined}
      data-pan={(gesture && hover === gesture.target && !over) || undefined}
      onPointerMove={(event) => setHover(hitTarget(targets, toScene(event)))}
      onPointerLeave={() => setHover(null)}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onWheel={onWheel}
    >
      {!busy && selected && selected.rect.x > 0 && selected.rect.y > 0 && (
        <Outline target={selected} box={box} />
      )}
      {!busy && hovered && hover && (
        <Outline
          target={hovered}
          box={box}
          label={t(TARGET_LABELS[hover] ?? 'immersive.settings')}
        />
      )}
      {!quiet && (
        <svg className={styles.guides} width={box.width} height={box.height}>
          {shown.map((handle) => (
            <g
              key={handle.key}
              data-handle={handle.key}
              data-axis={handle.axis}
              data-active={active === handle.key || undefined}
            >
              {handle.guides.map((guide, index) => (
                <Guide
                  key={index}
                  id={`edit-${handle.key}-${index}`}
                  guide={guide}
                  events={eventsOf(handle)}
                />
              ))}
            </g>
          ))}
        </svg>
      )}
      {!quiet &&
        shown.flatMap((handle) =>
          handle.guides.map((guide, index) => {
            if (guide.kind === 'line' && guide.bare) return null;
            const at = gripOf(guide);
            return (
              <span
                key={`${handle.key}-${index}`}
                className={styles.grip}
                data-axis={handle.axis}
                data-active={active === handle.key || undefined}
                style={{ left: at.x, top: at.y }}
              />
            );
          }),
        )}
      {!quiet && lit && grip && (
        <span
          className={styles.tag}
          data-beside={
            lit.axis === 'y' ? 'above' : grip.x > box.width * TAG_FLIP ? 'before' : 'after'
          }
          style={{ left: grip.x, top: grip.y }}
        >
          {describe({ [lit.key]: values[lit.key] })}
        </span>
      )}
      {readout && (
        <span
          className={styles.tag}
          data-beside="pointer"
          style={{ left: readout.at.x, top: readout.at.y }}
        >
          {readout.text}
        </span>
      )}
    </div>
  );
}

/** 图纸的编辑层：没有能点的元素，点哪里都等于「完成」 */
export function BlankLayer({ leaving }: Pick<EditLayerProps, 'leaving'>) {
  const onBlank = useBlankClick(!leaving);
  return (
    <div
      className={styles.layer}
      aria-hidden
      data-edit-layer
      data-leaving={leaving || undefined}
      onClick={onBlank}
    />
  );
}
