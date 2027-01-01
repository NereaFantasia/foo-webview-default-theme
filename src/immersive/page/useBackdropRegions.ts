import { useEffect, useState, type RefObject } from 'react';
import { CURVE } from '../../motion/timing.ts';
import { currentLinePlace, LYRICS_EDGE, LYRICS_MAX_WIDTH } from '../lyrics-column/lyricsLayout.ts';
import type { BackdropBox, BackdropRegion, BackdropRole } from '../scene/backdropRegion.ts';
import { GLIDE_MS, TRANSITION_ATTRIBUTE } from '../scene/sceneTransition.ts';

/** 检查有哪些区域的间隔，毫秒。元素的出现、移除与换行没有一个事件能全部覆盖，因此定时检查；移动由 `live` 逐帧跟随 */
const READ_MS = 100;
/** 当前歌词行的高度，按栏高的比例 */
const LINE_SHARE = 0.12;
/** 歌词行单次移动超过这个距离时视为换了内容，CSS 像素 */
const LINE_JUMP = 400;

const ROLES: Readonly<Record<string, BackdropRole>> = {
  info: 'keys',
  progress: 'keys',
  transport: 'keys',
  volume: 'keys',
  shuffle: 'keys',
  repeat: 'keys',
  more: 'keys',
  favorite: 'keys',
  queue: 'list',
  history: 'list',
  lyrics: 'lyrics',
  'focus-lyrics': 'line',
};

/** 整栏歌词换掉后，新歌词滑入到位所需的时间，毫秒 */
const ENTER_MS = 1500;

/**
 * 歌词行的纵向位置由播放器写在行内样式中，直接读取不触发排版。各行先后移动，取栏内各行的平均。
 * 整栏歌词换掉时，新歌词从别处滑入，这段移动不是滚动，不计入
 */
function lineScroll(column: HTMLElement): () => number {
  const last = new WeakMap<Element, number>();
  let enteredAt = -Infinity;
  return () => {
    let sum = 0;
    let count = 0;
    let known = 0;
    let fresh = 0;
    const bottom = column.clientHeight;
    for (const line of column.querySelectorAll<HTMLElement>('[class*="lyricLineWrapper"]')) {
      const y = Number(/translateY\((-?[\d.]+)px/.exec(line.style.transform)?.[1] ?? NaN);
      if (Number.isNaN(y)) continue;
      const before = last.get(line);
      last.set(line, y);
      if (before === undefined) fresh += 1;
      else known += 1;
      // 栏外的行不逐帧移动。元素换给另一行歌词时位置突变，不计入
      if (before === undefined || Math.abs(before - y) > LINE_JUMP) continue;
      if (y < 0 || y > bottom) continue;
      sum += before - y;
      count += 1;
    }
    if (known === 0 && fresh > 0) enteredAt = performance.now();
    if (count === 0 || performance.now() - enteredAt < ENTER_MS) return 0;
    return sum / count;
  };
}

function listScroll(column: HTMLElement): () => number {
  const scroller = column.firstElementChild;
  let last = scroller?.scrollTop ?? 0;
  return () => {
    const now = scroller?.scrollTop ?? 0;
    const step = now - last;
    last = now;
    return step;
  };
}

/** 每个元素沿用同一个读取函数，重新读取位置时不丢失上一次的滚动位置 */
const readers = new WeakMap<HTMLElement, () => number>();
function scrollOf(element: HTMLElement, role: BackdropRole): (() => number) | undefined {
  if (role !== 'lyrics' && role !== 'list') return undefined;
  const reader =
    readers.get(element) ?? (role === 'lyrics' ? lineScroll(element) : listScroll(element));
  readers.set(element, reader);
  return reader;
}

/** 队列中正在拖动的行。它的副本跟随指针，挂在视图之外 */
const draggers = new WeakMap<HTMLElement, () => BackdropBox | null>();
function draggedIn(scene: HTMLElement): () => BackdropBox | null {
  const reader =
    draggers.get(scene) ??
    (() => {
      const row = document.querySelector('[data-queue-drag-preview]')?.getBoundingClientRect();
      if (!row) return null;
      const { left, top } = scene.getBoundingClientRect();
      return { x: row.left - left, y: row.top - top, width: row.width, height: row.height };
    });
  draggers.set(scene, reader);
  return reader;
}

/** 各元素合并后的外框，相对场景；有元素已从页面移除，或都没有尺寸时为 `null` */
function outline(scene: HTMLElement, elements: readonly HTMLElement[]): BackdropBox | null {
  if (!elements.every((one) => one.isConnected)) return null;
  const boxes = elements
    .map((one) => one.getBoundingClientRect())
    .filter(({ width, height }) => width > 0 && height > 0);
  if (boxes.length === 0) return null;
  const origin = scene.getBoundingClientRect();
  const x = Math.min(...boxes.map(({ left }) => left));
  const y = Math.min(...boxes.map(({ top }) => top));
  return {
    x: x - origin.left,
    y: y - origin.top,
    width: Math.max(...boxes.map(({ right }) => right)) - x,
    height: Math.max(...boxes.map(({ bottom }) => bottom)) - y,
  };
}

/** 一块区域上一次读到的位置，与正在进行的滑动 */
interface Glide {
  last: BackdropBox;
  /** 滑动的起点，没有滑动时为 `null` */
  from: BackdropBox | null;
  /** 带动快照的动画，尚未找到时为 `null` */
  carrier: Animation | null;
}
const glides = new WeakMap<HTMLElement, Map<BackdropRole, Glide>>();

/** 视图过渡中移动快照的动画。同一次过渡的各组同时开始，时长与曲线相同，取任意一个即可 */
const findCarrier = (): Animation | null =>
  document
    .getAnimations()
    .find(
      ({ effect }) =>
        effect &&
        'pseudoElement' in effect &&
        String(effect.pseudoElement).startsWith('::view-transition-group('),
    ) ?? null;

/**
 * 画面上此刻的位置。视图过渡期间画面显示的是快照：元素自身已在终点，快照由原位置滑过去，因此按那段动画的进度换算。
 * 动画要等快照就绪才开始，自行计时会有几十毫秒的误差
 */
function glided(scene: HTMLElement, role: BackdropRole, box: BackdropBox): BackdropBox {
  const known = glides.get(scene) ?? new Map<BackdropRole, Glide>();
  glides.set(scene, known);
  const glide = known.get(role) ?? { last: box, from: null, carrier: null };
  known.set(role, glide);
  const { last } = glide;
  glide.last = box;
  if (document.documentElement.dataset[TRANSITION_ATTRIBUTE] === undefined) glide.from = null;
  else if (Math.hypot(box.x - last.x, box.y - last.y) > 1) {
    glide.from = last;
    glide.carrier = null;
  }
  const { from } = glide;
  if (!from) return box;
  glide.carrier ??= findCarrier();
  // 动画结束或被取消后没有进度，元素已在终点
  const played = glide.carrier ? glide.carrier.currentTime : 0;
  if (played === null) return box;
  const share = CURVE.pointToPoint.ease(Number(played) / GLIDE_MS);
  const between = (key: keyof BackdropBox): number => from[key] + (box[key] - from[key]) * share;
  return { x: between('x'), y: between('y'), width: between('width'), height: between('height') };
}

/** 内容变长或变短时，区域过渡到新范围的时间常数，毫秒 */
const RESIZE_EASE = 100;
/** 没有歌词持续这么久后，区域才缩到提示文字，毫秒。换曲时只是短暂没有歌词，立即缩小会使遮罩一缩一胀 */
const EMPTY_MS = 600;

interface Extent {
  readonly key: string;
  readonly box: BackdropBox;
  /** 上次变化后尚未过渡完的差距 */
  readonly rest: BackdropBox;
  readonly at: number;
}
const extents = new WeakMap<HTMLElement, Extent>();

/** 内容的长短由 `key` 标识，变化时逐渐过渡到新范围；`key` 不变时的移动来自滚动，直接跟随 */
function resized(element: HTMLElement, key: string, box: BackdropBox): BackdropBox {
  const before = extents.get(element);
  const at = performance.now();
  const kept = before ? Math.exp((before.at - at) / RESIZE_EASE) : 0;
  const left = (side: keyof BackdropBox): number =>
    before ? before.rest[side] * kept + (before.key === key ? 0 : before.box[side] - box[side]) : 0;
  const rest = { x: left('x'), y: left('y'), width: left('width'), height: left('height') };
  extents.set(element, { key, box, rest, at });
  return {
    x: box.x + rest.x,
    y: box.y + rest.y,
    width: box.width + rest.width,
    height: box.height + rest.height,
  };
}

/** 队列与历史中行所占的部分：下沿到最后一行，超出这一列时到列底。没有内容时为 `null` */
function filled(scene: HTMLElement, column: HTMLElement): BackdropBox | null {
  const whole = outline(scene, [column]);
  const content = column.querySelector('[data-queue-cards]');
  if (!whole || !content) return whole;
  const parts = [...content.children].filter((one) => one instanceof HTMLElement);
  const inside = outline(scene, parts);
  if (!inside) return null;
  const bottom = Math.min(whole.y + whole.height, inside.y + inside.height);
  if (bottom <= whole.y) return null;
  // 播放到下一首时前面多一行、后面少一行，总高不变，因此以各段的高度标识。取布局高度，不受侧栏进场时的缩放影响
  const lists = [...content.querySelectorAll<HTMLElement>('[role="listbox"]')];
  const key = [...parts, ...lists].map(({ offsetHeight }) => offsetHeight).join();
  return resized(column, key, { ...whole, height: bottom - whole.y });
}

const emptied = new WeakMap<HTMLElement, number>();
/** 歌词栏中文字所占的部分：有歌词时为整栏，没有歌词时为提示文字，两者都没有时为 `null` */
function worded(scene: HTMLElement, column: HTMLElement): BackdropBox | null {
  const whole = outline(scene, [column]);
  if (!whole) return null;
  const text = textColumn(whole);
  if (column.dataset['lyricsStatus'] === 'ready') {
    emptied.delete(column);
    return resized(column, 'ready', text);
  }
  const since = emptied.get(column) ?? performance.now();
  emptied.set(column, since);
  if (performance.now() - since < EMPTY_MS) return resized(column, 'ready', text);
  const message = outline(scene, [
    ...column.querySelectorAll<HTMLElement>('[data-lyrics-empty] > *'),
  ]);
  return message && resized(column, 'empty', message);
}

/** 一次只显示一句的歌词：这一句的宽高写在 `data-focus-box` 上，位于正中；没有显示时为 `null` */
function focused(scene: HTMLElement, element: HTMLElement): BackdropBox | null {
  const whole = outline(scene, [element]);
  const text = element.querySelector<HTMLElement>('[data-focus-box]')?.dataset['focusBox'];
  if (!whole || !text) return null;
  const [width = 0, height = 0] = text.split(' ').map(Number);
  const x = whole.x + (whole.width - width) / 2;
  const y = whole.y + (whole.height - height) / 2;
  return resized(element, text, { x, y, width, height });
}

/** 歌词栏中可以排文字的宽度范围 */
const textColumn = ({ x, y, width, height }: BackdropBox): BackdropBox => ({
  x: x + LYRICS_EDGE.start,
  y,
  width: Math.min(LYRICS_MAX_WIDTH, width - LYRICS_EDGE.start - LYRICS_EDGE.end),
  height,
});
/** 当前歌词行所在的位置 */
function anchorLine(box: BackdropBox): BackdropBox {
  const height = box.height * LINE_SHARE;
  const y = box.y + box.height * currentLinePlace(box.height).alignPosition - height / 2;
  return { ...textColumn(box), y, height };
}

/** 满幅封面写在属性上的取景位置，见 `BleedCover` 的 `data-bleed` */
function imageBox(text: string): BackdropBox {
  const [x = 0, y = 0, width = 1, height = 1] = text.split(' ').map(Number);
  return { x, y, width, height };
}

/** 读取场景中各元素的位置。Coverflow 舞台中只有侧栏没有底色，需要背景让位 */
export function readBackdropRegions(scene: HTMLElement): readonly BackdropRegion[] {
  const parts = new Map<BackdropRole, HTMLElement[]>();
  for (const element of scene.querySelectorAll<HTMLElement>('[data-scene-element]')) {
    if (element.closest('[data-stage]') && !element.closest('[data-jewel-side]')) continue;
    if (!element.checkVisibility()) continue;
    const name = element.dataset['sceneElement'] ?? '';
    // 只有带投影的封面悬在背景上方；满幅封面羽化时与背景相融，关闭羽化时背景不作处理
    const { shadow, bleed } = element.dataset;
    const role = name === 'cover' ? (shadow ? 'cover' : bleed ? 'bleed' : undefined) : ROLES[name];
    if (role) parts.set(role, [...(parts.get(role) ?? []), element]);
  }
  const found: BackdropRegion[] = [];
  const add = (role: BackdropRole, live: () => BackdropBox | null, more = {}): void => {
    const box = live();
    if (box) found.push({ role, ...box, live, ...more });
  };
  for (const [role, elements] of parts) {
    const [element] = elements;
    if (!element) continue;
    const whole = (): BackdropBox | null => outline(scene, elements);
    if (role === 'cover' || role === 'bleed' || role === 'keys') {
      const image = role === 'bleed' ? imageBox(element.dataset['bleed'] ?? '') : undefined;
      const live = (): BackdropBox | null => {
        const box = whole();
        return box && glided(scene, role, box);
      };
      // 退场中的 `leave` 已在恢复原来的亮度
      const { veil, feather } = element.dataset;
      const veiled = veil !== undefined && veil !== 'leave';
      add(role, live, image && { image, veiled, both: feather === 'both' });
      continue;
    }
    if (role === 'line') {
      add(role, () => focused(scene, element));
      continue;
    }
    // 侧栏不进入视图过渡的快照，读到的就是画面上的位置
    const moved = scrollOf(element, role);
    if (role === 'list') {
      const dragged = element.dataset['sceneElement'] === 'queue' ? draggedIn(scene) : undefined;
      add(role, () => filled(scene, element), { moved, dragged });
      continue;
    }
    add('lyrics', () => worded(scene, element), { moved });
    if (element.dataset['lyricsStatus'] === 'ready')
      add('line', () => {
        const box = whole();
        return box && anchorLine(box);
      });
  }
  return found;
}

const near = (a: BackdropBox, b: BackdropBox, least: number): boolean =>
  Math.abs(a.x - b.x) < least &&
  Math.abs(a.y - b.y) < least &&
  Math.abs(a.width - b.width) < least &&
  Math.abs(a.height - b.height) < least;

const same = (a: readonly BackdropRegion[], b: readonly BackdropRegion[]): boolean =>
  a.length === b.length &&
  a.every((one, index) => {
    const other = b[index];
    return (
      other?.role === one.role &&
      // 元素已换成新的一份时，即使位置相同也要更新
      one.live?.() !== null &&
      other.moved === one.moved &&
      other.dragged === one.dragged &&
      other.veiled === one.veiled &&
      other.both === one.both &&
      near(other, one, 0.5) &&
      (one.image && other.image ? near(other.image, one.image, 1e-3) : one.image === other.image)
    );
  });

const NONE: readonly BackdropRegion[] = [];

/** 场景中各元素的当前位置，位置变化时更新。`active` 为假时不读取 */
export function useBackdropRegions(
  scene: RefObject<HTMLElement | null>,
  active: boolean,
): readonly BackdropRegion[] {
  const [regions, setRegions] = useState(NONE);
  useEffect(() => {
    if (!active) return;
    const read = (): void => {
      const element = scene.current;
      if (!element) return;
      const next = readBackdropRegions(element);
      setRegions((last) => (same(last, next) ? last : next));
    };
    read();
    const timer = setInterval(read, READ_MS);
    return () => clearInterval(timer);
  }, [scene, active]);
  return active ? regions : NONE;
}
