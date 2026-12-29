import { followTween, foldTween, resizeTween, type Tween } from '../../../motion/foldMotion.ts';
import {
  dropdownSpan,
  flowWith,
  foldScrollTarget,
  rowHolding,
  type DropdownPlacement,
  type FoldGeometry,
} from '../albumDropdown.ts';
import { albumKeyOf, type Album } from '../../../host/libraryContract.ts';
import {
  ARMED,
  FoldClock,
  stateAt,
  type ClockSlot,
  type FoldClockHost,
  type FoldState,
} from './foldClock.ts';

export interface WallFoldHost extends FoldClockHost {
  geometry(): FoldGeometry;
  /** 下拉的结构变了（开、收完移出、换专辑、改高、动画停了）：渲染层该重画，提交后调 `committed` */
  changed(): void;
  /** 取这张的曲目，答首数；失败答 null */
  load(album: Album): Promise<number | null>;
  /** 这张此刻的面板高：曲目到了按实际排栏，没到按专辑行记的首数与碟数估 */
  panelOf(album: Album): number;
  reduced(): boolean;
}

/** 渲染层画一条下拉要的 */
export interface FoldSlotView {
  readonly id: number;
  readonly album: Album;
  readonly sectionKey: string | null;
  readonly panel: number;
  readonly closing: boolean;
  /** 还在开合或改高：曲目没到时，动完了才画骨架行 */
  readonly moving: boolean;
  /** 同一行正被换下去的那张、它在行里的列与它的面板高：内容按原来的高淡出，往它那一侧让开 */
  readonly previous: {
    readonly album: Album;
    readonly column: number;
    readonly panel: number;
  } | null;
  /** 同一行点了另一张、正等它的曲目：旧内容先留着，等久了压暗 */
  readonly waiting: Album | null;
}

export interface FoldSnapshot {
  readonly placements: readonly DropdownPlacement[];
  readonly views: readonly FoldSlotView[];
  /** 动画中的下拉面板高之和：虚拟滚动据此多画几行，平移中的元素才不露白 */
  readonly reach: number;
}

interface Slot extends ClockSlot {
  album: Album;
  sectionKey: string | null;
  panel: number;
  closing: boolean;
  previous: FoldSlotView['previous'];
  waiting: { readonly album: Album; readonly sectionKey: string | null } | null;
}

/**
 * 封面墙下拉的开合：一次只开一条，照 Win11 折叠卡——条目流里的高在第 0 帧就到终值，面板用裁剪露出，
 * 下面的元素从旧位置平移到新位置；视口要滚时与展开共用时长和曲线（怎么播见 `FoldClock`）。
 *
 * 单击同一张收起；同一行的另一张等曲目到了原地换内容，连点只认最后一次；别的行的一张是旧的
 * 与新的展开同起同止、同一条曲线收起。被点的那一行在屏幕上不动：旧的在它上面时视口跟着旧的收掉的量
 * 上移，在它下面时视口不必动；新的一条放不下时视口只为露出它多滚，也走这条时间线。旧的那条整个在视口
 * 上面时当场撤掉、视口同步上移。收起时不把展开时自动滚过的距离滚回去，只在内容变短、视口被迫上移时
 * 跟着收起的时间线走
 */
export class WallFold {
  private slots: Slot[] = [];
  private sequence = 0;
  /**
   * 提交时要滚的：展开或改高的那条露出来，或收起后内容变短。`anchor` 是换行时让出来、在被点那一行上面的
   * 那条：视口跟着它收掉的量上移，被点那一行在屏幕上不动
   */
  private plan: { readonly reveal: Slot | null; readonly anchor?: Slot } | null = null;
  /** 旧的那条当场撤掉后，提交时把视口挪到哪 */
  private jump: number | null = null;
  private cached: FoldSnapshot | null = null;
  private readonly host: WallFoldHost;
  private readonly clock: FoldClock;

  constructor(host: WallFoldHost) {
    this.host = host;
    this.clock = new FoldClock(host, {
      slots: () => this.slots,
      order: () => this.flowOrder(),
      gap: () => this.host.geometry().gap,
      scroll: () => this.scrollPlan(),
      finished: (done) => {
        this.slots = this.slots.filter((slot) => !done.includes(slot));
        this.change();
      },
      idle: () => this.change(),
    });
  }

  /** 插进条目流的下拉，开着的那条排在最前：同一行只挂一条时它优先 */
  placements(): DropdownPlacement[] {
    return [...this.slots]
      .sort((a, b) => Number(a.closing) - Number(b.closing) || b.id - a.id)
      .map(({ id, album, sectionKey, panel }) => ({ id, album, sectionKey, panel }));
  }

  /**
   * 渲染层要的一份：插进条目流的下拉、各条的样子与动画中的面板高之和。结构不变就是同一个对象，
   * 条目流据此记忆，不必每次渲染都重排
   */
  snapshot(): FoldSnapshot {
    this.cached ??= {
      placements: this.placements(),
      views: this.slots.map((slot) => ({
        id: slot.id,
        album: slot.album,
        sectionKey: slot.sectionKey,
        panel: slot.panel,
        closing: slot.closing,
        moving: slot.tween !== null,
        previous: slot.tween && slot.previous,
        waiting: slot.waiting?.album ?? null,
      })),
      reach: this.slots.reduce((sum, slot) => sum + (slot.tween ? slot.panel : 0), 0),
    };
    return this.cached;
  }

  /** 开着（没在收）的那条展示的专辑与所在的节；快照记它 */
  current(): { readonly album: Album; readonly sectionKey: string | null } | null {
    const live = this.live();
    return live ? { album: live.album, sectionKey: live.sectionKey } : null;
  }

  /** 此刻的样子；渲染层画一条下拉时用它起头 */
  stateOf(id: number): FoldState {
    const slot = this.slots.find((candidate) => candidate.id === id);
    return slot ? stateAt(slot, this.clock.now()) : { visible: 0, open: 0, depth: 0, swap: 1 };
  }

  /** 单击封面或空格：同一张收起，同一行的另一张换内容，别的行换一条 */
  toggle(album: Album, sectionKey: string | null): void {
    const live = this.live();
    if (live) {
      const shown = live.waiting?.album ?? live.album;
      if (albumKeyOf(shown) === albumKeyOf(album)) return this.collapse(live);
      if (this.sameRow(live, album, sectionKey)) return this.swap(live, album, sectionKey);
    }
    const leaving = live && this.leave(live);
    const parked = this.slots.find((slot) => this.sameRow(slot, album, sectionKey));
    const slot = parked ?? this.slot(album, sectionKey, 0);
    if (!parked) this.slots.push(slot);
    this.expand(slot, album, sectionKey);
    if (!leaving || !slot.tween) return;
    leaving.tween = followTween(slot.tween, this.now(leaving).visible, 0);
    if (this.rowIndex(leaving.album, leaving.sectionKey) < this.rowIndex(album, sectionKey))
      this.plan = { reveal: slot, anchor: leaving };
  }

  /** ✕ 与 Esc：收起开着的那条 */
  close(): void {
    const live = this.live();
    if (live) this.collapse(live);
  }

  /** 当场撤掉全部下拉，不播动画：这张被过滤或折叠掉、换了排序或分节依据 */
  dismiss(): void {
    if (this.slots.length === 0) return;
    this.slots = [];
    this.plan = null;
    this.clock.stopScroll();
    this.change();
  }

  /** 直接开到位，不播动画、不自动滚：回到历史记录、切形态回来 */
  restore(album: Album, sectionKey: string | null): void {
    const slot = this.slot(album, sectionKey, this.panelOf(album));
    this.slots = [slot];
    this.plan = null;
    this.clock.stopScroll();
    this.change();
    this.fetch(slot, false);
  }

  /** 用户自己滚了（转滚轮、按下指针、按键）：自动滚动就此停下 */
  userScrolled(): void {
    this.clock.stopScroll();
  }

  /** 渲染层提交之后调（布局阶段） */
  committed(): void {
    if (this.jump !== null) this.clock.jumpTo(Math.max(0, this.jump));
    this.jump = null;
    this.clock.committed();
  }

  /** 卸掉时调：不再等动画播完，状态留着，StrictMode 卸掉又挂回时接着用 */
  pause(): void {
    this.clock.pause();
  }

  private slot(album: Album, sectionKey: string | null, rest: number): Slot {
    const panel = this.panelOf(album);
    const id = ++this.sequence;
    return {
      id,
      album,
      sectionKey,
      panel,
      rest,
      tween: null,
      openFrom: 0,
      openTo: rest > 0 ? 1 : 0,
      depthFrom: panel,
      depthTo: panel,
      closing: false,
      previous: null,
      waiting: null,
    };
  }

  private show(slot: Slot, album: Album, sectionKey: string | null): void {
    slot.album = album;
    slot.sectionKey = sectionKey;
    slot.waiting = null;
  }

  private panelOf(album: Album): number {
    const step = this.host.step();
    return Math.ceil(this.host.panelOf(album) / step) * step;
  }

  private live(): Slot | undefined {
    return this.slots.find((slot) => !slot.closing);
  }

  /** 这张在第几个条目；不在条目流里答 -1 */
  private rowIndex(album: Album, sectionKey: string | null): number {
    return rowHolding(this.host.geometry().items, albumKeyOf(album), sectionKey)?.index ?? -1;
  }

  private sameRow(slot: Slot, album: Album, sectionKey: string | null): boolean {
    const { items } = this.host.geometry();
    const here = rowHolding(items, albumKeyOf(slot.album), slot.sectionKey);
    const there = rowHolding(items, albumKeyOf(album), sectionKey);
    return here !== undefined && here.index === there?.index;
  }

  /** 视口位置取看上去的，不取滑动途中已设到终值的那个 */
  private geometry(): FoldGeometry {
    return { ...this.host.geometry(), scrollTop: this.clock.viewTop() };
  }

  private now(slot: Slot): FoldState {
    return stateAt(slot, this.clock.now());
  }

  /** 从此刻的样子走到 `target` 高、展开到 `open`；展开着改高给 `resize` */
  private move(slot: Slot, target: number, open: 0 | 1, resize = false): void {
    const from = this.now(slot);
    const reduced = this.host.reduced();
    slot.tween = resize
      ? resizeTween(from.visible, target, ARMED, reduced)
      : foldTween(from.visible, target, target || slot.panel, ARMED, reduced);
    slot.openFrom = from.open;
    slot.openTo = open;
    slot.depthFrom = from.depth;
    slot.depthTo = open ? target : from.depth;
  }

  /** 正展示的这张被换下去：内容留到换完 */
  private retire(slot: Slot, next: Album): void {
    const key = albumKeyOf(slot.album);
    const hit = rowHolding(this.host.geometry().items, key, slot.sectionKey);
    const swaps = hit && key !== albumKeyOf(next);
    slot.previous = swaps ? { album: slot.album, column: hit.column, panel: slot.panel } : null;
  }

  /** 展开这一条（新建的，或收着又被点回来的），换成 `album` */
  private expand(slot: Slot, album: Album, sectionKey: string | null): void {
    this.retire(slot, album);
    this.show(slot, album, sectionKey);
    slot.closing = false;
    slot.panel = this.panelOf(album);
    this.move(slot, slot.panel, 1);
    this.plan = { reveal: slot };
    this.change();
    this.fetch(slot, true);
  }

  /**
   * 换到别的行时旧的那条：整个在视口上面时当场撤掉、视口同步上移，答 null；否则留在条目流里收起，
   * 答这一条，收起的补间由调用方跟着新的一条定
   */
  private leave(slot: Slot): Slot | null {
    const geometry = this.geometry();
    const { flow, tops } = flowWith(geometry.items, this.placements(), geometry);
    const span = dropdownSpan(flow, tops, slot.id);
    if (span && span.next <= geometry.scrollTop) {
      this.slots = this.slots.filter((candidate) => candidate !== slot);
      this.jump = geometry.scrollTop - (span.next - span.top);
      return null;
    }
    const now = this.now(slot);
    slot.openFrom = now.open;
    slot.openTo = 0;
    slot.depthFrom = now.depth;
    slot.depthTo = now.depth;
    slot.closing = true;
    slot.previous = null;
    slot.waiting = null;
    return slot;
  }

  private fold(slot: Slot): void {
    this.move(slot, 0, 0);
    slot.closing = true;
    slot.previous = null;
    slot.waiting = null;
  }

  private collapse(slot: Slot): void {
    this.fold(slot);
    this.plan = { reveal: null };
    this.change();
  }

  /** 同一行换一张：等它的曲目到了才换，连点只认最后一次 */
  private swap(slot: Slot, album: Album, sectionKey: string | null): void {
    const waiting = { album, sectionKey };
    slot.waiting = waiting;
    this.change();
    void this.host.load(album).then(() => {
      if (slot.waiting !== waiting || !this.slots.includes(slot)) return;
      this.retire(slot, album);
      this.show(slot, album, sectionKey);
      const panel = this.panelOf(album);
      // 高不变也起补间：新旧内容按它交替；只是不为露出它去滚视口
      this.resize(slot, panel, panel !== slot.panel);
    });
  }

  /** 取曲目；按实际排栏的高与估的不同就改高。`reveal` 为假时改高也不滚（直接到位的那一条） */
  private fetch(slot: Slot, reveal: boolean): void {
    const album = slot.album;
    void this.host.load(album).then((count) => {
      if (count === null || slot.album !== album || slot.closing) return;
      const panel = this.panelOf(album);
      if (!this.slots.includes(slot) || panel === slot.panel) return;
      slot.previous = null;
      this.resize(slot, panel, reveal);
    });
  }

  /** 改高：还在展开就改道接着展开，展开着就按点到点曲线走到新高 */
  private resize(slot: Slot, panel: number, reveal: boolean): void {
    const opening = this.now(slot).open < 1;
    this.move(slot, panel, 1, !opening);
    slot.panel = panel;
    slot.rest = panel;
    if (reveal) this.plan = { reveal: slot };
    this.change();
  }

  private change(): void {
    this.cached = null;
    this.clock.invalidate();
    this.host.changed();
  }

  /** 条目流里真正插进去的下拉，从上到下；没插进去的收着的那条就此撤掉 */
  private flowOrder(): number[] {
    const { items, gap } = this.host.geometry();
    const order = flowWith(items, this.placements(), {
      rowHeight: 0,
      headerHeight: 0,
      gap,
    }).flow.flatMap((item) => (item.kind === 'dropdown' ? [item.id] : []));
    const lost = this.slots.filter((slot) => slot.closing && !order.includes(slot.id));
    if (lost.length === 0) return order;
    this.slots = this.slots.filter((slot) => !lost.includes(slot));
    this.change();
    return order;
  }

  /** 按动画结束后的条目流定滚动：展开的放不下才滚；收起的只在内容变短、视口被迫上移时跟着走 */
  private scrollPlan(): { lead: Tween; from: number; to: number; anchor?: number } | null {
    const plan = this.plan;
    this.plan = null;
    if (!plan) return null;
    const geometry = this.geometry();
    const live = this.placements().filter((placement) => placement.id === this.live()?.id);
    const reveal = plan.reveal;
    const anchor = plan.anchor && this.slots.includes(plan.anchor) ? plan.anchor : undefined;
    // 钉住的那条收完、移出条目流后，视口在哪才让被点那一行不动；从那里算还要为露出新的一条多滚多少
    const pinned = geometry.scrollTop - (anchor ? anchor.panel + geometry.gap : 0);
    const to = foldScrollTarget(
      { ...geometry, scrollTop: pinned },
      live,
      reveal && { id: reveal.id, panel: reveal.panel },
    );
    const lead = reveal
      ? reveal.tween
      : [...this.slots].reverse().find((slot) => slot.closing)?.tween;
    if (to === undefined || !lead) return null;
    const extra = to - pinned;
    if (!anchor && Math.abs(extra) < 1) return null;
    const from = geometry.scrollTop;
    return { lead, from, to: from + extra, ...(anchor && { anchor: anchor.id }) };
  }
}
