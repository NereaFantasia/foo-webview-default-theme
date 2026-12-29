import { describe, expect, it } from 'vitest';
import {
  buildGridItems,
  type GridItem,
} from '../../../../../src/library/album-wall/albumGridLayout.ts';
import type { Album } from '../../../../../src/host/libraryContract.ts';
import {
  pixelStep,
  type FoldFrame,
  type FoldRun,
} from '../../../../../src/library/album-wall/dropdown/foldClock.ts';
import {
  WallFold,
  type WallFoldHost,
} from '../../../../../src/library/album-wall/dropdown/wallFold.ts';
import { WALL_CLOSE, WALL_OPEN, WALL_RESIZE } from '../../../../../src/motion/foldMotion.ts';
import { albumRow } from '../../../../fixtures/libraryRows.ts';

// 十张专辑平铺、一行两块：五行，行高 200，节头不出。视口 600、上下内边距共 16。
// 替身宿主的面板高随首数变：首数 10 的 340，在条目流里占 352（加行间距 12）
const NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const ALBUMS = NAMES.map((name) => albumRow(name, 'X'));
const panelFor = (count: number) => 300 + 4 * count;
const PANEL = panelFor(10);
const GAP = 12;

function album(name: string): Album {
  const found = ALBUMS.find((candidate) => candidate.name === name);
  if (!found) throw new Error(name);
  return found;
}

const mix = (from: number, to: number, at: number) => from + (to - from) * at;

/** 播到第 `at` 帧（可为小数）的样子：相邻两帧之间线性补，与浏览器一样 */
function frameOf({ frames }: FoldRun, at: number): FoldFrame | undefined {
  const [low, high] = [frames[Math.floor(at)], frames[Math.ceil(at)]];
  if (!low || !high) return undefined;
  const part = at - Math.floor(at);
  return {
    slots: new Map(
      [...low.slots].map(([id, state]) => {
        const next = high.slots.get(id) ?? state;
        return [
          id,
          {
            visible: mix(state.visible, next.visible, part),
            open: mix(state.open, next.open, part),
            depth: mix(state.depth, next.depth, part),
            swap: mix(state.swap, next.swap, part),
          },
        ];
      }),
    ),
    shifts: low.shifts.map((shift, index) => mix(shift, high.shifts[index] ?? shift, part)),
    rest: mix(low.rest, high.rest, part),
  };
}

/** 替身宿主：时间与取曲目都由测试推进，正在播的一段按走过的时间取它的样子 */
function harness(
  options: {
    reduced?: boolean;
    perRow?: number;
    counts?: [string, number][];
    step?: number;
    /** 浏览器搭好图层才起播，比提交晚多少毫秒 */
    lag?: number;
  } = {},
) {
  let now = 1000;
  let scrollTop = 0;
  let run: FoldRun = { frames: [], duration: 0 };
  let began = 0;
  let timer: { readonly at: number; readonly callback: () => void } | null = null;
  const loads = new Map<string, (count: number | null) => void>();
  /** 曲目表里已有的首数，按专辑名；没有的按专辑行记的。 */
  const counts = new Map<string, number>(options.counts ?? []);
  let changes = 0;
  const items: GridItem[] = buildGridItems(
    [{ key: null, albums: ALBUMS }],
    new Set(),
    options.perRow ?? 2,
    { headers: false, repeats: false },
  );
  const host: WallFoldHost = {
    geometry: () => ({
      items,
      rowHeight: 200,
      headerHeight: 32,
      gap: GAP,
      scrollTop,
      viewport: 600,
      padding: 16,
    }),
    step: () => options.step ?? 1,
    scrollTop: () => scrollTop,
    scrollTo: (top) => {
      scrollTop = top;
    },
    play: (next) => {
      run = next;
      began = now + (options.lag ?? 0);
    },
    played: () => Math.min(run.duration, Math.max(0, now - began)),
    after: (ms, callback) => {
      const own = { at: now + ms, callback };
      timer = own;
      return () => {
        if (timer === own) timer = null;
      };
    },
    changed: () => {
      changes += 1;
    },
    load: (loaded) => new Promise((resolve) => loads.set(loaded.name, resolve)),
    panelOf: (shown) => panelFor(counts.get(shown.name) ?? shown.trackCount),
    reduced: () => options.reduced ?? false,
  };
  const fold = new WallFold(host);
  const last = () =>
    frameOf(run, run.duration > 0 ? (host.played() / run.duration) * (run.frames.length - 1) : 0);
  return {
    fold,
    /** 渲染层提交了：结构变了就按新结构起步。 */
    commit: () => fold.committed(),
    /** 走 `ms` 毫秒，途中到点的定时器照次序响，每次响完都提交 */
    advance(ms: number) {
      const end = now + ms;
      for (let due = timer; due && due.at <= end + 1e-6; due = timer) {
        now = Math.max(now, due.at);
        timer = null;
        due.callback();
        fold.committed();
      }
      now = end;
      fold.committed();
    },
    visible: (id: number) => last()?.slots.get(id)?.visible,
    depth: (id: number) => last()?.slots.get(id)?.depth,
    /** 展开到几成与换张换到几成 */
    progress: (id: number) => {
      const state = last()?.slots.get(id);
      return state && { open: state.open, swap: state.swap };
    },
    shifts: () => last()?.shifts ?? [],
    /** 正在播的一段的各帧 */
    frames: () => run.frames,
    ids: () => fold.snapshot().placements.map((placement) => placement.album.name),
    idOf: (name: string) =>
      fold.snapshot().views.find((view) => view.album.name === name)?.id ?? -1,
    /** 取曲目答复：取到时曲目表先记下首数，与真实的曲目表一样先于应答更新 */
    answer: async (name: string, count: number | null) => {
      if (count !== null) counts.set(name, count);
      loads.get(name)?.(count);
      await Promise.resolve();
      await Promise.resolve();
    },
    /** 看上去滚到了哪：真正的滚动位置减去整面墙往下挪的量 */
    scroll: () => scrollTop - (last()?.rest ?? 0),
    setScroll: (top: number) => {
      scrollTop = top;
    },
    changes: () => changes,
  };
}

describe('开合', () => {
  it('单击一张：插一条下拉，提交后从 0 露出，下面的元素从旧位置平移到位', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    expect(h.ids()).toEqual(['A']);
    expect(h.fold.snapshot().placements[0]?.panel).toBe(PANEL);
    h.commit();
    const id = h.idOf('A');
    // 下面的元素还在展开之前的位置：条目流里给下拉留的面板高与行间距，一起往回挪。
    expect(h.visible(id)).toBe(0);
    expect(h.shifts()).toEqual([-(PANEL + GAP)]);
    h.advance(WALL_OPEN.duration / 2);
    // 先快后慢，走到一半时间已露出过半
    expect(h.visible(id)).toBeGreaterThan(PANEL / 2);
    expect(h.visible(id)).toBeLessThan(PANEL);
    h.advance(WALL_OPEN.duration / 2);
    expect(h.visible(id)).toBe(PANEL);
    expect(h.shifts()).toEqual([0]);
  });

  it('再点同一张收起：收完才移出条目流', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    const id = h.idOf('A');
    h.advance(WALL_OPEN.duration);
    h.fold.toggle(album('A'), null);
    h.commit();
    expect(h.fold.snapshot().views[0]?.closing).toBe(true);
    // 终点那一帧，下面的元素已挪到移出之后的位置，移出条目流时不跳
    const end = h.frames().at(-1);
    expect(end?.slots.get(id)?.visible).toBe(0);
    expect(end?.shifts).toEqual([-(PANEL + GAP)]);
    h.advance(WALL_CLOSE.duration - 1);
    expect(h.ids()).toEqual(['A']);
    h.advance(1);
    expect(h.ids()).toEqual([]);
    expect(h.fold.current()).toBeNull();
  });

  it('展开到一半再点：从当前位置反向，剩下的时长按已走的比例缩短', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    const id = h.idOf('A');
    h.advance(40);
    const reached = h.visible(id) ?? 0;
    h.fold.toggle(album('A'), null);
    h.commit();
    // 两帧之间线性补，与曲线差不到十分之一像素
    expect(h.visible(id)).toBeCloseTo(reached, 0);
    const back = WALL_CLOSE.duration * (reached / PANEL);
    h.advance(back - 3);
    expect(h.ids()).toEqual(['A']);
    h.advance(4);
    expect(h.ids()).toEqual([]);
  });

  it('✕ 与 Esc 收起开着的那条；当场撤掉不播动画', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.fold.close();
    expect(h.fold.snapshot().views[0]?.closing).toBe(true);
    h.fold.dismiss();
    h.commit();
    expect(h.ids()).toEqual([]);
    expect(h.shifts()).toEqual([]);
  });

  it('起播比提交晚：反向从画面上的位置接着走，也不会没播完就收尾', () => {
    const h = harness({ lag: 60 });
    h.fold.toggle(album('A'), null);
    h.commit();
    const id = h.idOf('A');
    h.advance(100);
    const shown = h.visible(id) ?? 0;
    expect(shown).toBeGreaterThan(0);
    h.fold.toggle(album('A'), null);
    h.commit();
    expect(h.visible(id)).toBeCloseTo(shown, 0);
    const again = harness({ lag: 60 });
    again.fold.toggle(album('A'), null);
    again.commit();
    again.advance(WALL_OPEN.duration);
    expect(again.fold.snapshot().views[0]?.moving).toBe(true);
    again.advance(60);
    expect(again.fold.snapshot().views[0]?.moving).toBe(false);
  });

  it('减弱动效：提交后第一帧就到位', () => {
    const h = harness({ reduced: true });
    h.fold.toggle(album('A'), null);
    h.commit();
    expect(h.visible(h.idOf('A'))).toBe(PANEL);
  });
});

describe('换一张', () => {
  it('同一行换一张：不收起，等它的曲目到了才换内容；高不变也走一段换张的进度，换下去的那张留到走完', async () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    const id = h.idOf('A');
    h.fold.toggle(album('B'), null);
    expect(h.fold.snapshot().views).toMatchObject([{ id, album: album('A'), waiting: album('B') }]);
    await h.answer('B', 10);
    const [view] = h.fold.snapshot().views;
    expect(view).toMatchObject({
      id,
      album: album('B'),
      waiting: null,
      panel: PANEL,
      previous: { album: album('A'), column: 0, panel: PANEL },
    });
    h.commit();
    expect(h.progress(id)).toEqual({ open: 1, swap: 0 });
    h.advance(WALL_RESIZE.duration / 2);
    expect(h.visible(id)).toBe(PANEL);
    expect(h.progress(id)?.swap).toBeGreaterThan(0);
    expect(h.progress(id)?.swap).toBeLessThan(1);
    h.advance(WALL_RESIZE.duration / 2);
    expect(h.progress(id)).toEqual({ open: 1, swap: 1 });
    expect(h.fold.snapshot().views[0]).toMatchObject({ previous: null, moving: false });
  });

  it('同一行换一张时面板有一截在视口外：只换内容，不为露出它去滚视口', async () => {
    const h = harness();
    h.fold.toggle(album('E'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    h.setScroll(0);
    h.fold.toggle(album('F'), null);
    await h.answer('F', 10);
    h.commit();
    h.advance(WALL_RESIZE.duration);
    expect(h.fold.snapshot().views[0]?.album).toEqual(album('F'));
    expect(h.scroll()).toBe(0);
  });

  it('连点只认最后一次：先点的那张晚到的曲目不换上去', async () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.fold.toggle(album('B'), null);
    h.fold.toggle(album('A'), null);
    await h.answer('B', 20);
    expect(h.fold.snapshot().views[0]).toMatchObject({ album: album('A'), waiting: album('A') });
    await h.answer('A', 10);
    expect(h.fold.snapshot().views[0]).toMatchObject({ album: album('A'), waiting: null });
  });

  it('换到别的行：旧的与新的展开同起同止、同一条曲线收起，收完移出', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    h.fold.toggle(album('E'), null);
    expect(h.ids()).toEqual(['E', 'A']);
    const a = h.idOf('A');
    const e = h.idOf('E');
    expect(h.fold.snapshot().views.find((view) => view.id === a)).toMatchObject({
      closing: true,
    });
    h.commit();
    // 旧的照常收：展开的进度从 1 往回走，内容不跳
    expect(h.progress(a)?.open).toBe(1);
    expect(h.visible(a)).toBe(PANEL);
    expect(h.visible(e)).toBe(0);
    // 两条一样高：同一条时间线上，收掉的与撑开的始终相抵
    h.advance(WALL_OPEN.duration / 3);
    expect(h.visible(a)).toBeLessThan(PANEL);
    expect((h.visible(a) ?? 0) + (h.visible(e) ?? 0)).toBeCloseTo(PANEL, 6);
    h.advance(WALL_OPEN.duration);
    expect(h.ids()).toEqual(['E']);
    expect(h.visible(e)).toBe(PANEL);
  });

  it('展开着改高：高走到新值，展开的进度不变', async () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    await h.answer('A', 30);
    h.commit();
    const id = h.idOf('A');
    h.advance(WALL_RESIZE.duration / 2);
    expect(h.visible(id)).toBeGreaterThan(PANEL);
    expect(h.visible(id)).toBeLessThan(panelFor(30));
    expect(h.progress(id)).toEqual({ open: 1, swap: 1 });
  });

  it('底的高：展开与收起时不变，改高时从原来的高逐渐变过去', async () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    const id = h.idOf('A');
    expect(h.depth(id)).toBe(PANEL);
    h.advance(WALL_OPEN.duration / 2);
    expect(h.depth(id)).toBe(PANEL);
    h.advance(WALL_OPEN.duration);
    await h.answer('A', 30);
    h.commit();
    expect(h.depth(id)).toBe(PANEL);
    h.advance(WALL_RESIZE.duration / 2);
    const half = h.depth(id) ?? 0;
    expect(half).toBeGreaterThan(PANEL);
    expect(half).toBeLessThan(panelFor(30));
    h.fold.close();
    h.commit();
    expect(h.depth(id)).toBeCloseTo(half, 0);
    h.advance(WALL_CLOSE.duration / 4);
    expect(h.depth(id)).toBeCloseTo(half, 0);
  });

  it('展开到一半改高或收起：展开的进度接着走，不跳', async () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    const id = h.idOf('A');
    h.advance(50);
    const before = h.progress(id)?.open ?? 0;
    expect(before).toBeGreaterThan(0);
    await h.answer('A', 30);
    h.commit();
    expect(h.progress(id)?.open).toBeCloseTo(before, 3);
    h.fold.close();
    h.commit();
    expect(h.progress(id)?.open).toBeCloseTo(before, 3);
    h.advance(WALL_CLOSE.duration);
    expect(h.ids()).toEqual([]);
  });

  it('首数与专辑行记的不同：还在展开就改道接着展开到新高', async () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.advance(50);
    await h.answer('A', 30);
    expect(h.fold.snapshot().views[0]?.panel).toBe(panelFor(30));
    h.commit();
    h.advance(WALL_OPEN.duration);
    expect(h.visible(h.idOf('A'))).toBe(panelFor(30));
  });
});

describe('滚动', () => {
  it('放不下：视口与展开同步滚到下拉底边连同行间距贴视口底边', () => {
    const h = harness();
    h.fold.toggle(album('E'), null);
    h.commit();
    // E 在第三行（上沿 400），下拉 600 到 940，再加行间距贴 600 高的视口底边：352。
    h.advance(WALL_OPEN.duration / 2);
    expect(h.scroll()).toBeGreaterThan(0);
    expect(h.scroll()).toBeLessThan(352);
    h.advance(WALL_OPEN.duration / 2);
    expect(h.scroll()).toBe(352);
  });

  it('用户自己滚了：自动滚动就此停下', () => {
    const h = harness();
    h.fold.toggle(album('E'), null);
    h.commit();
    h.advance(50);
    const shown = h.scroll();
    expect(shown).toBeGreaterThan(0);
    h.fold.userScrolled();
    expect(h.scroll()).toBeCloseTo(shown, 0);
    h.setScroll(10);
    h.advance(WALL_OPEN.duration);
    expect(h.scroll()).toBe(10);
    expect(h.visible(h.idOf('E'))).toBe(PANEL);
  });

  it('收起时不滚回去；只在内容变短、视口被迫上移时跟着收起的时间线走', () => {
    const h = harness();
    h.fold.toggle(album('J'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    expect(h.scroll()).toBe(752);
    h.fold.toggle(album('J'), null);
    h.commit();
    h.advance(WALL_CLOSE.duration / 2);
    expect(h.scroll()).toBeLessThan(752);
    expect(h.scroll()).toBeGreaterThan(416);
    h.advance(WALL_CLOSE.duration / 2);
    // 收完总高 1000 加内边距 16，视口 600：最低处 416。
    expect(h.scroll()).toBe(416);
  });

  it('换行时旧的那条整个在视口上面：当场撤掉，视口同步上移，被点的那一行不跟着跑', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    h.setScroll(600);
    h.fold.toggle(album('G'), null);
    expect(h.ids()).toEqual(['G']);
    h.commit();
    expect(h.scroll()).toBe(600 - (PANEL + GAP));
  });

  it('换行时旧的那条在被点那一行上面、还露着一截：A 收起本身不挪被点那一行，视口只为露出新的一条多滚', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    // 视口 400 到 1000：A 的下拉露着下半截，E 那一行在它下面
    h.setScroll(400);
    h.fold.toggle(album('E'), null);
    h.commit();
    const a = h.idOf('A');
    // E 那一行在屏幕上的位置减去它在条目流里的上沿：它前面只有 A 的下拉，挪的是 shifts[0]
    const offset = () => (h.shifts()[0] ?? 0) - h.scroll();
    const start = offset();
    expect(h.scroll()).toBe(400);
    h.advance(WALL_OPEN.duration / 3);
    const progress = 1 - (h.visible(a) ?? 0) / PANEL;
    const middle = offset();
    h.advance(WALL_OPEN.duration);
    expect(h.ids()).toEqual(['E']);
    // 收完 A 移出条目流，E 那一行的上沿少了 A 占的高，下面不再挪
    const end = -(PANEL + GAP) - h.scroll();
    expect(end).toBeLessThan(start);
    // 途中 E 那一行只按露出新的一条要多滚的那段走，与展开同一条曲线
    expect(middle - start).toBeCloseTo((end - start) * progress, 6);
  });

  it('换行时旧的那条在被点那一行下面：视口不跳，旧的被新的一条往下推着收起', () => {
    const h = harness();
    h.fold.toggle(album('E'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    // 视口 150 到 750：C 那一行（200 到 400）整行露着，E 的下拉在它下面
    h.setScroll(150);
    h.fold.toggle(album('C'), null);
    h.commit();
    expect(h.scroll()).toBe(150);
    const c = h.idOf('C');
    const e = h.idOf('E');
    h.advance(WALL_OPEN.duration / 3);
    // 条目流里 C 的下拉在 E 的前面：E 的下拉往下挪 C 已撑开的高，它后面的行几乎不动
    expect(h.shifts()[0]).toBeCloseTo(-(PANEL - (h.visible(c) ?? 0)), 6);
    expect(h.shifts()[1]).toBeCloseTo(
      -(PANEL - (h.visible(c) ?? 0)) - (PANEL - (h.visible(e) ?? 0)),
      6,
    );
  });

  it('直接开到位：不播动画、不自动滚，曲目到了改高也不滚', async () => {
    const h = harness();
    h.fold.restore(album('J'), null);
    h.commit();
    expect(h.visible(h.idOf('J'))).toBe(PANEL);
    expect(h.scroll()).toBe(0);
    await h.answer('J', 30);
    h.commit();
    h.advance(WALL_RESIZE.duration);
    expect(h.visible(h.idOf('J'))).toBe(panelFor(30));
    expect(h.scroll()).toBe(0);
  });
});

describe('条目流', () => {
  it('开着的那条排在最前；动画中的面板高之和给虚拟滚动多画几行，停下后归零', () => {
    const h = harness();
    h.fold.toggle(album('A'), null);
    h.commit();
    h.advance(WALL_OPEN.duration);
    h.fold.toggle(album('E'), null);
    expect(h.fold.snapshot().placements.map((placement) => placement.album.name)).toEqual([
      'E',
      'A',
    ]);
    expect(h.fold.snapshot().reach).toBe(2 * PANEL);
    h.commit();
    h.advance(WALL_OPEN.duration);
    expect(h.fold.snapshot().reach).toBe(0);
  });

  it('结构不变时快照是同一个对象；变了就换一个并叫渲染层重画', () => {
    const h = harness();
    const before = h.changes();
    const empty = h.fold.snapshot();
    expect(h.fold.snapshot()).toBe(empty);
    h.fold.toggle(album('A'), null);
    expect(h.changes()).toBeGreaterThan(before);
    expect(h.fold.snapshot()).not.toBe(empty);
  });
});

describe('面板高', () => {
  it('插进去时就按宿主此刻给的面板高：曲目表里已有这张，不先按专辑行记的长再改高', () => {
    const h = harness({ counts: [['A', 2]] });
    h.fold.restore(album('A'), null);
    expect(h.fold.snapshot().placements[0]?.panel).toBe(panelFor(2));
    h.fold.toggle(album('E'), null);
    expect(h.fold.snapshot().placements[0]?.panel).toBe(PANEL);
  });
});

describe('对齐设备像素', () => {
  it('步子是正好落在整设备像素上的 CSS 像素数；找不到时按 1', () => {
    expect([1, 1.25, 1.5, 1.75, 2].map(pixelStep)).toEqual([1, 4, 2, 4, 1]);
    expect(pixelStep(1.234)).toBe(1);
  });

  it('面板高与滚动距离都是步子的倍数，只往多里取', () => {
    const step = 7;
    const h = harness({ step });
    h.fold.toggle(album('E'), null);
    h.commit();
    const panel = h.fold.snapshot().placements[0]?.panel ?? 0;
    expect(panel % step).toBe(0);
    expect(panel - PANEL).toBeGreaterThanOrEqual(0);
    expect(panel - PANEL).toBeLessThan(step);
    h.advance(WALL_OPEN.duration);
    // 露出整条要滚 352 加上面板多出来的高
    const needed = 352 + panel - PANEL;
    expect(h.scroll() % step).toBe(0);
    expect(h.scroll() - needed).toBeGreaterThanOrEqual(0);
    expect(h.scroll() - needed).toBeLessThan(step);
  });
});
