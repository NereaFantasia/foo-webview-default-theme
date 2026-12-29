import { followTween, tweenAt, tweenDone, type Tween } from '../../../motion/foldMotion.ts';

/** 补间的起点等渲染层提交了新结构再定：先填它，提交那一刻换成当时的时刻。 */
export const ARMED = Number.POSITIVE_INFINITY;

/** 一条下拉在时钟眼里的样子。 */
export interface ClockSlot {
  readonly id: number;
  /** 面板高，也就是条目流里给它留的高（不含行间距）。 */
  readonly panel: number;
  /** 静止时露出的高；有补间时按补间。 */
  rest: number;
  tween: Tween | null;
  /** 这段补间里展开到几成，从多少走到多少；静止时是 `openTo` */
  openFrom: number;
  openTo: number;
  /** 这段补间里底从多高变到多高；静止时是 `depthTo` */
  depthFrom: number;
  depthTo: number;
  /** 同一行正被换下去的那张；有它时这段补间也是换张的进度 */
  readonly previous: object | null;
  readonly closing: boolean;
}

/** 一条下拉这一刻的样子 */
export interface FoldState {
  /** 露出的高，CSS 像素 */
  readonly visible: number;
  /** 展开到几成；展开着改高时一直是 1 */
  readonly open: number;
  /** 底有多高，CSS 像素：展开与收起时就是面板高，改高时从原来的高逐渐变过去 */
  readonly depth: number;
  /** 同一行换一张换到几成；没在换时是 1 */
  readonly swap: number;
}

/** 一帧要画的 */
export interface FoldFrame {
  /** 每条下拉的样子 */
  readonly slots: ReadonlyMap<number, FoldState>;
  /** 条目流里排在前 n 条下拉之后的元素往上挪多少（`shifts[n - 1]`，≤ 0） */
  readonly shifts: readonly number[];
  /** 整面墙往下挪多少：滚动位置在起步时就到终值，靠它从原来的地方滑过去，到终点是 0 */
  readonly rest: number;
}

/** 算好的一段：时间上等距的各帧，最后一帧是终点。没有要动的时 `duration` 是 0 */
export interface FoldRun {
  readonly frames: readonly FoldFrame[];
  /** 毫秒 */
  readonly duration: number;
}

/** 步子至多找到这么多 CSS 像素 */
const MAX_STEP = 20;

/**
 * 几个 CSS 像素正好是整数个设备像素，125% 缩放下是 4。面板高、滚动距离都取它的倍数：图层里的文字在起步时画好，
 * 按那一刻的位置对齐像素；走过的路是整数个设备像素，停稳后重画才对得上，不会跳零点几像素
 */
export function pixelStep(ratio: number): number {
  for (let step = 1; step <= MAX_STEP; step += 1) {
    const pixels = step * ratio;
    if (Math.abs(pixels - Math.round(pixels)) < 0.01) return step;
  }
  return 1;
}

export interface FoldClockHost {
  /** 位移的步子，见 `pixelStep` */
  step(): number;
  scrollTop(): number;
  scrollTo(top: number): void;
  /** 播这一段，取代正在播的 */
  play(run: FoldRun): void;
  /** 这一段已经播了多久，毫秒 */
  played(): number;
  /** 过 `ms` 毫秒调 `callback`，答撤销的函数 */
  after(ms: number, callback: () => void): () => void;
}

/** 时钟向下拉的主人要的：结构、提交那一刻的顺序与滚动，以及收完、停下的通知。 */
export interface FoldClockModel {
  slots(): readonly ClockSlot[];
  /** 提交那一刻：真正插进条目流的下拉，从上到下。 */
  order(): number[];
  /** 提交那一刻的行间距：条目流里给一条下拉留的是面板高加它。 */
  gap(): number;
  /**
   * 提交那一刻：视口要跟着哪段补间从哪滚到哪；不滚答 null。给了 `anchor`，视口另外跟着这条下拉收掉的量
   * 往上移，它后面的元素在屏幕上不动
   */
  scroll(): {
    readonly lead: Tween;
    readonly from: number;
    readonly to: number;
    readonly anchor?: number;
  } | null;
  /** 这几条收完了：移出结构，叫渲染层重画。 */
  finished(slots: readonly ClockSlot[]): void;
  /** 全部停下：虚拟滚动不必再多画几行。 */
  idle(): void;
}

/** 相邻两帧隔多久，毫秒；中间由浏览器线性补 */
const FRAME_MS = 1000 / 120;
/** 离终点不到这么久就算走完，毫秒：两个时刻相减有舍入误差 */
const DONE_WITHIN = 0.5;

export function stateAt(slot: ClockSlot, now: number): FoldState {
  const { tween } = slot;
  if (!tween) return { visible: slot.rest, open: slot.openTo, depth: slot.depthTo, swap: 1 };
  return {
    visible: tweenAt(tween, now),
    open: tweenAt(followTween(tween, slot.openFrom, slot.openTo), now),
    depth: tweenAt(followTween(tween, slot.depthFrom, slot.depthTo), now),
    swap: slot.previous ? tweenAt(followTween(tween, 0, 1), now) : 1,
  };
}

/** 视口的一段滚动。`top` 是滚动位置的终值，起步时就设好 */
interface Glide {
  readonly tween: Tween;
  /** 视口钉住的那条收拢中的下拉 */
  readonly anchor: number | null;
  readonly top: number;
}

/**
 * 下拉动画的时钟。结构一变（`invalidate`）先等渲染层提交，提交了（`committed`）就让新补间起步，把每条下拉
 * 露出多高、下面的元素挪多少、视口滚到哪一次算到终点，交给浏览器播
 *
 * 不逐帧改样式：逐帧改位移时浏览器每帧都重画图层，文字对齐到整像素、封面不对齐，两者会相对抖动；主线程忙时
 * 还会停顿。滚动位置只收整数，同样不能逐帧改，所以起步时就设到终值，由 `rest` 从原来的地方滑过去
 */
export class FoldClock {
  private stale = false;
  private order: number[] = [];
  private gap = 0;
  private glide: Glide | null = null;
  /** 正在播的一段从这一刻起步 */
  private start = 0;
  private cancel: (() => void) | null = null;
  private animating = false;
  private readonly host: FoldClockHost;
  private readonly model: FoldClockModel;

  constructor(host: FoldClockHost, model: FoldClockModel) {
    this.host = host;
    this.model = model;
  }

  /** 补间用的时刻，毫秒。跟着浏览器实际播到的地方走，起步晚了几帧也不会与画面对不上 */
  now(): number {
    return this.start + this.host.played();
  }

  /** 视口看上去滚到了哪 */
  viewTop(): number {
    return this.host.scrollTop() - this.restAt(this.now());
  }

  /** 结构变了，渲染层还没提交。 */
  invalidate(): void {
    this.stale = true;
  }

  /** 视口直接到 `top`，不滑 */
  jumpTo(top: number): void {
    this.glide = null;
    this.host.scrollTo(top);
  }

  /** 用户自己滚了：自动滚动就此停在看上去的位置 */
  stopScroll(): void {
    if (!this.glide) return;
    this.jumpTo(this.viewTop());
    if (!this.stale) this.play(this.now());
  }

  /** 渲染层提交之后调（布局阶段）：挂着的补间从这一刻起步，按新结构接着播。 */
  committed(): void {
    if (this.stale) {
      this.stale = false;
      const now = this.now();
      for (const slot of this.model.slots()) {
        if (slot.tween?.start === ARMED) slot.tween = { ...slot.tween, start: now };
      }
      this.order = this.model.order();
      this.gap = this.model.gap();
      this.aim();
      this.play(now);
    } else if (!this.cancel) this.wake();
  }

  /**
   * 不再等这一段播完，状态留着：卸掉时调。开发时 StrictMode 卸掉又马上挂回，挂回后下一次提交接着走。
   */
  pause(): void {
    this.cancel?.();
    this.cancel = null;
  }

  /** 定这一段视口怎么滚。没有新的要滚时，上一段没滚完的接着滚 */
  private aim(): void {
    const plan = this.model.scroll();
    if (!plan) return;
    const anchor = plan.anchor ?? null;
    const pinned = this.model.slots().find((slot) => slot.id === anchor);
    const step = this.host.step();
    const move = plan.to - plan.from;
    const whole = Math.sign(move) * Math.ceil(Math.abs(move) / step) * step;
    const end = plan.from + whole - (pinned ? pinned.panel + this.gap : 0);
    this.host.scrollTo(Math.max(0, end));
    const top = this.host.scrollTop();
    // 浏览器可能取整或夹住：按它实际停下的地方收尾，终点才不差零头
    const tween = { ...plan.lead, from: plan.from, to: plan.from + whole + top - end };
    this.glide = { tween, anchor, top };
  }

  private restAt(now: number): number {
    if (!this.glide) return 0;
    const { tween, anchor, top } = this.glide;
    const pinned = this.model.slots().find((slot) => slot.id === anchor);
    return top - tweenAt(tween, now) + (pinned ? this.closedOf(pinned, stateAt(pinned, now)) : 0);
  }

  /**
   * 一条下拉在条目流里占面板高加一个行间距，这里答还没露出的那一截：面板没露出的高，加上行间距里还没露出的
   * 部分。行间距跟着面板最先露出、最后收走的那一截走（露出的高不到一个行间距时按露出的高算），所以收到 0 时
   * 下面的元素正好落在移出条目流之后的位置，展开的起点也正好在展开之前的位置，两头都不跳。
   */
  private closedOf(slot: ClockSlot, { visible }: FoldState): number {
    return slot.panel + this.gap - visible - Math.min(this.gap, visible);
  }

  private frameAt(now: number): FoldFrame {
    const slots = new Map<number, FoldState>();
    const shifts: number[] = [];
    let deficit = 0;
    for (const id of this.order) {
      const slot = this.model.slots().find((candidate) => candidate.id === id);
      if (!slot) continue;
      const state = stateAt(slot, now);
      slots.set(id, state);
      deficit += this.closedOf(slot, state);
      shifts.push(0 - deficit);
    }
    return { slots, shifts, rest: this.restAt(now) };
  }

  /** 各段补间还要走多久，毫秒 */
  private remaining(now: number): number[] {
    const tweens = this.model.slots().flatMap((slot) => slot.tween ?? []);
    if (this.glide) tweens.push(this.glide.tween);
    return tweens.map((tween) => Math.max(0, tween.start + tween.duration - now));
  }

  private play(now: number): void {
    const duration = Math.max(0, ...this.remaining(now));
    const count = Math.ceil(duration / FRAME_MS);
    const frames = Array.from({ length: count + 1 }, (_, index) =>
      this.frameAt(count === 0 ? now : now + (duration * index) / count),
    );
    this.start = now;
    this.host.play({ frames, duration });
    this.wake();
  }

  /** 最早的一段补间走完时醒来收尾 */
  private wake(): void {
    this.pause();
    const left = this.remaining(this.now());
    if (left.length === 0) return;
    this.animating = true;
    this.cancel = this.host.after(Math.min(...left), () => this.tick());
  }

  private tick(): void {
    this.cancel = null;
    if (this.stale) return;
    const now = this.now() + DONE_WITHIN;
    const finished: ClockSlot[] = [];
    for (const slot of this.model.slots()) {
      if (!slot.tween || !tweenDone(slot.tween, now)) continue;
      slot.rest = slot.tween.to;
      slot.tween = null;
      if (slot.closing) finished.push(slot);
    }
    if (this.glide && tweenDone(this.glide.tween, now)) this.glide = null;
    if (finished.length > 0) this.model.finished(finished);
    if (this.remaining(now).length > 0) {
      if (!this.stale) this.wake();
    } else if (this.animating) {
      this.animating = false;
      this.model.idle();
    }
  }
}
