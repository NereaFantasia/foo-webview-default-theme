import type { Object3D } from 'three';
import { CASE_HEIGHT } from './formation.ts';
import { follow, smooth, type SpringState } from './springs.ts';

/**
 * 更换条目时各只盒子的动作参数，时长均为毫秒，距离均为盒高的倍数
 *
 * - `goFly`：离开的时长
 * - `comeFly`、`comeBounce`：进场的时长与回弹
 * - `far`、`near`：抽出时沿垂直于队形的方向移开的距离，以及朝镜头前移的距离
 * - `wait`、`lag`：让位开始后到第一只盒子落入的间隔，以及相邻两只的间隔。`wait` 应使空位在盒子显出之前基本让出，
 *   否则落入的盒子会盖住旁边的盒子
 * - `fade`：只淡入的盒子的进场间隔
 * - `print`：到达进场时刻后等待封面印好的最长时间。超时后先以素色纸进场
 */
const MOVE = {
  goFly: 420,
  comeFly: 520,
  comeBounce: 0.12,
  far: 0.8,
  near: 0.35,
  wait: 340,
  lag: 60,
  fade: 120,
  print: 250,
};
/** 离开的程度达到 `HIDDEN` 时完全透明，不超过 `SOLID` 时完全不透明 */
const SOLID = 0.15;
const HIDDEN = 0.85;
/** 连续增减不超过此只数时才抽出或落入，更多时只淡入淡出 */
const PULL_MAX = 3;

/** 更换条目后一只盒子的动作状态，随盒子保留 */
export interface BoxMove {
  /** 画面位置与自身序号所在的位置相差的级数，逐渐归零 */
  readonly slip: SpringState;
  /** 离开队列的程度：0 为在队列中，1 为已完全离开 */
  readonly away: SpringState;
  /** 进场时从队列外落入、离开时抽出。为 false 时只淡入淡出 */
  pulled: boolean;
  /** `coming` 为等待进场，`moving` 为先离开原位置、再在新位置进场，`gone` 为正在离开、已不在条目表中 */
  state: 'in' | 'coming' | 'moving' | 'gone';
  /** 最早的进场时刻（毫秒），以编排的时钟计 */
  due: number;
  /** 封面是否已印好。只在 `coming` 时使用 */
  printed: boolean;
}

export const newBoxMove = (): BoxMove => ({
  slip: { x: 0, v: 0 },
  away: { x: 0, v: 0 },
  pulled: false,
  state: 'in',
  due: 0,
  printed: false,
});

const dueAt = (time: number, order: number, pulled: boolean) =>
  time + (pulled ? MOVE.wait + order * MOVE.lag : MOVE.fade);

/** 使新建的盒子在让位之后进场。`order` 是它在这一批盒子中的次序 */
export function comeIn(move: BoxMove, time: number, order: number, pulled: boolean) {
  Object.assign(move.away, { x: 1, v: 0 });
  Object.assign(move, { state: 'coming', due: dueAt(time, order, pulled), pulled });
}

/**
 * 使盒子先离开原位置，完全透明后再从新位置进场，不经过其他盒子。用于先后次序改变的盒子。
 * `slip` 应已设为原位置与新位置的级数差
 */
export function relocate(move: BoxMove, time: number, order: number, pulled: boolean) {
  Object.assign(move, { state: 'moving', due: dueAt(time, order, pulled), pulled });
}

/** 直接到达最终状态，不播放动画 */
export function settleMove(move: BoxMove) {
  Object.assign(move.slip, { x: 0, v: 0 });
  Object.assign(move.away, { x: move.state === 'gone' ? 1 : 0, v: 0 });
  if (move.state !== 'gone') move.state = 'in';
}

/** 推进 `dt` 秒，返回之后是否仍在运动。`omega` 是整串滚动的固有角频率，滑动采用同一数值，与滚动叠加时仍是一个动作 */
export function stepMove(move: BoxMove, time: number, omega: number, dt: number): boolean {
  if (move.state === 'coming' && time >= move.due) {
    if (move.printed || time >= move.due + MOVE.print) move.state = 'in';
  }
  let moving = move.state === 'coming' || move.state === 'moving';
  const run = (spring: SpringState, to: number, duration: number, bounce: number) => {
    if (spring.x === to && spring.v === 0) return;
    if (follow(spring, to, duration, bounce, dt)) moving = true;
    else Object.assign(spring, { x: to, v: 0 });
  };
  if (move.state !== 'moving') run(move.slip, 0, (2 * Math.PI * 1000) / omega, 0);
  if (move.state === 'in') run(move.away, 0, MOVE.comeFly, MOVE.comeBounce);
  else if (move.state !== 'coming') run(move.away, 1, MOVE.goFly, 0);
  if (move.state === 'moving' && move.away.x >= HIDDEN) {
    Object.assign(move.slip, { x: 0, v: 0 });
    move.state = 'coming';
  }
  return moving;
}

/** 在队列中的程度对应的不透明度 */
export const opacityOf = (move: BoxMove): number => 1 - smooth(SOLID, HIDDEN, move.away.x);

/** 将已按队形摆好的盒子移到抽出的位置。`axis` 是队形的方向（单位向量，y 轴向上），盒子朝与它垂直的上方移开 */
export function moveBox(group: Object3D, move: BoxMove, axis: readonly [number, number]) {
  if (!move.pulled || move.away.x === 0) return;
  const size = CASE_HEIGHT * group.scale.x * move.away.x;
  const out = size * MOVE.far;
  const [ax, ay] = axis;
  group.position.x += (ax < 0 ? ay : -ay) * out;
  group.position.y += Math.abs(ax) * out;
  group.position.z += size * MOVE.near;
}

interface BuiltBox {
  readonly index: number;
  readonly key: string;
  readonly id: string;
}

/** 新的条目表中按键与身份查找序号的方式 */
export interface BoxLookup {
  readonly count: number;
  at(key: string): number | undefined;
  atId(id: string): number | undefined;
}

export interface MovePlan {
  /** 继续使用的盒子。`slip` 是保持画面位置不变所需的级数差 */
  readonly moves: readonly {
    readonly from: number;
    readonly to: number;
    readonly slip: number;
  }[];
  /** `moves` 中先后次序改变的盒子的新序号，以及是否抽出再落入。按序号从小到大排列 */
  readonly crossings: ReadonlyMap<number, boolean>;
  /** 离开的盒子的旧序号，以及是否抽出 */
  readonly leaves: ReadonlyMap<number, boolean>;
  /** 画面内没有盒子对应的新序号，以及是否落入。按序号从小到大排列 */
  readonly arrivals: ReadonlyMap<number, boolean>;
}

/** 递增的最长子序列所含的下标。`fixed` 必定在内 */
function longestRun(values: readonly number[], fixed: number): Set<number> {
  const weight = (at: number) => (at === fixed ? values.length : 1);
  const length: number[] = [];
  const previous: number[] = [];
  let last = -1;
  values.forEach((value, at) => {
    length[at] = weight(at);
    previous[at] = -1;
    for (let before = 0; before < at; before++) {
      const longer = (length[before] ?? 0) + weight(at);
      if ((values[before] ?? 0) < value && longer > (length[at] ?? 0)) {
        length[at] = longer;
        previous[at] = before;
      }
    }
    if (last < 0 || (length[at] ?? 0) > (length[last] ?? 0)) last = at;
  });
  const kept = new Set<number>();
  for (let at = last; at >= 0; at = previous[at] ?? -1) kept.add(at);
  return kept;
}

/**
 * `index` 所在的连续增减是否有明确的插入点：不超过 `PULL_MAX` 只，左侧有留下的盒子，右侧有留下的盒子或已到表尾。
 * 换排序、筛选或补读之前的曲目都不满足
 */
function hasSlot(
  index: number,
  changed: (index: number) => boolean,
  kept: (index: number) => boolean,
  count: number,
): boolean {
  let first = index;
  let last = index;
  while (changed(first - 1) && last - first < PULL_MAX) first--;
  while (changed(last + 1) && last - first < PULL_MAX) last++;
  return last - first < PULL_MAX && kept(first - 1) && (kept(last + 1) || last + 1 >= count);
}

/**
 * 更换条目时逐只对位：已创建的盒子先按键、再按身份找到新序号
 *
 * @param built 更换前已创建的盒子
 * @param count 更换前的条目数
 * @param shift 整串盒子平移的只数，见 `caseShift`
 * @param rest 更换前选中的序号。它与其他盒子的次序改变时，由其他盒子让开
 * @param keep 新表中保留盒子的序号范围，移到范围外的盒子按离开处理
 * @param view 新表中位于画面内的序号范围
 */
export function planMoves(
  built: readonly BuiltBox[],
  count: number,
  next: BoxLookup,
  shift: number,
  rest: number,
  keep: { readonly first: number; readonly last: number },
  view: { readonly first: number; readonly last: number },
): MovePlan {
  const targets = new Map<number, number>();
  const taken = new Set<number>();
  const claim = (box: BuiltBox, to: number | undefined) => {
    if (to === undefined || taken.has(to) || targets.has(box.index)) return;
    if (to < keep.first || to > keep.last) return;
    targets.set(box.index, to);
    taken.add(to);
  };
  const boxes = [...built].sort((a, b) => a.index - b.index);
  for (const box of boxes) claim(box, next.at(box.key));
  for (const box of boxes) claim(box, next.atId(box.id));

  const stay = boxes.flatMap(({ index }) => {
    const to = targets.get(index);
    return to === undefined ? [] : [{ from: index, to }];
  });
  const moves = stay.map(({ from, to }) => ({ from, to, slip: from + shift - to }));
  const ordered = longestRun(
    stay.map(({ to }) => to),
    stay.findIndex(({ from }) => from === rest),
  );
  const crossed = stay.flatMap(({ to }, at) => (ordered.has(at) ? [] : [to]));
  const crossings = new Map(
    crossed.sort((a, b) => a - b).map((to) => [to, crossed.length <= PULL_MAX]),
  );

  const left = new Set(boxes.flatMap(({ index }) => (targets.has(index) ? [] : [index])));
  const leaves = new Map(
    [...left].map((index) => [
      index,
      hasSlot(
        index,
        (at) => left.has(at),
        (at) => targets.has(at),
        count,
      ),
    ]),
  );
  const fresh = (at: number) => at >= 0 && at < next.count && !taken.has(at);
  const arrivals = new Map<number, boolean>();
  for (let index = Math.max(0, view.first); index <= Math.min(next.count - 1, view.last); index++) {
    if (fresh(index)) {
      const pulled = hasSlot(index, fresh, (at) => taken.has(at), next.count);
      arrivals.set(index, pulled);
    }
  }
  return { moves, crossings, leaves, arrivals };
}
