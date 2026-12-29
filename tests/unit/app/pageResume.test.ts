import { createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_PAGE_KEY, startPageResume } from '../../../src/app/pageResume.ts';
import type { ReloadRecord } from '../../../src/kit/sessionResume.ts';
import { createSnapshotSlot, mainHistoryAtom } from '../../../src/nav/navHistory.ts';
import { chooseStartPlace, START_PLACE_STORAGE_KEY } from '../../../src/nav/startPlace.ts';

/** `sessionStorage` 的替身：写进去的只能取一次 */
function memory(text: string | null = null): ReloadRecord & { peek(): string | null } {
  let saved = text;
  return {
    take() {
      const value = saved;
      saved = null;
      return value;
    },
    put(value) {
      saved = value;
    },
    peek: () => saved,
  };
}

const CARD = {
  index: 1,
  entries: [
    { place: { id: 'queue' }, arrivedBy: 'tab' },
    { place: { id: 'lyricsSearch', subject: 'song' }, arrivedBy: 'step' },
  ],
};

function reopen(text: string | null) {
  const resume = startPageResume(createStore(), memory(text), new EventTarget());
  const { index, entries } = resume.main.exportStack();
  return { resume, index, places: entries.map(({ place, arrivedBy }) => ({ place, arrivedBy })) };
}

describe('刷新记录', () => {
  it('页面卸载时写下主栈与右侧卡，重载时按记录重建；记录只用一次', () => {
    const record = memory();
    const target = new EventTarget();
    const before = startPageResume(createStore(), record, target);
    before.main.navigate({ id: 'album', subject: 'Blue\0Joni' });
    before.main.navigate({ id: 'playlist', subject: '{guid}' }, 'drill');
    before.main.back();
    before.trackRightCard({ exportStack: () => CARD });
    target.dispatchEvent(new Event('pagehide'));
    before.dispose();
    const after = startPageResume(createStore(), record, new EventTarget());
    expect(after.main.exportStack()).toMatchObject({
      index: 1,
      entries: [
        { place: { id: 'home' }, arrivedBy: 'refresh' },
        { place: { id: 'album', subject: 'Blue\0Joni' }, arrivedBy: 'drill' },
        { place: { id: 'playlist', subject: '{guid}' }, arrivedBy: 'drill' },
      ],
    });
    expect(after.rightCard).toEqual(CARD);
    expect(after.immersive).toBeUndefined();
    expect(record.peek()).toBeNull();
  });

  it('认不出的记录去掉；当前这条被去掉时停在它之前最近的一条', () => {
    const entries = [
      { place: { id: 'albums' }, arrivedBy: 'refresh' },
      { place: { id: 'songs', subject: 'x' }, arrivedBy: 'refresh' },
      { place: { id: 'retired' }, arrivedBy: 'refresh' },
      { place: { id: 'genres' }, arrivedBy: 'sideways' },
      { place: { id: 'settings' }, arrivedBy: 'refresh' },
    ];
    expect(reopen(JSON.stringify({ format: 1, main: { index: 3, entries } }))).toMatchObject({
      index: 0,
      places: [
        { place: { id: 'albums' }, arrivedBy: 'refresh' },
        { place: { id: 'settings' }, arrivedBy: 'refresh' },
      ],
    });
  });

  it('读不懂、格式不认识、当前之前一条都不剩时落在启动落点；全屏归属只在停在沉浸视图时交出', () => {
    const main = (id: string) => ({ index: 0, entries: [{ place: { id }, arrivedBy: 'drill' }] });
    const cold = [{ place: { id: 'home' }, arrivedBy: 'refresh' }];
    for (const text of [
      null,
      '{',
      JSON.stringify({ format: 2, main: main('albums') }),
      JSON.stringify({ format: 1, main: main('retired') }),
    ])
      expect(reopen(text).places).toEqual(cold);
    const immersive = { fullscreenOwned: true };
    expect(
      reopen(JSON.stringify({ format: 1, main: main('nowPlaying'), immersive })).resume.immersive,
    ).toEqual(immersive);
    expect(
      reopen(JSON.stringify({ format: 1, main: main('albums'), immersive })).resume.immersive,
    ).toBeUndefined();
  });

  it('记录太大时先只留当前页的快照，仍太大就只留地点', () => {
    const big = createSnapshotSlot<{ text: string }>({
      name: 'test.big',
      codec: {
        encode: (saved) => saved.text,
        decode: (value) => (typeof value === 'string' ? { text: value } : undefined),
      },
    });
    const write = (sizes: readonly number[]) => {
      const store = createStore();
      const record = memory();
      const target = new EventTarget();
      const resume = startPageResume(store, record, target);
      resume.trackRightCard({ exportStack: () => CARD });
      sizes.forEach((size, at) => {
        if (at > 0) resume.main.navigate({ id: at % 2 ? 'albums' : 'songs' });
        resume.main.registerSnapshot(store.get(mainHistoryAtom).entry, big, {
          capture: () => ({ text: 'x'.repeat(size) }),
          restore: () => {},
        });
      });
      target.dispatchEvent(new Event('pagehide'));
      resume.dispose();
      const sizesOf = startPageResume(createStore(), record, new EventTarget())
        .main.exportStack()
        .entries.map((entry) => String(entry.snapshots?.['test.big'] ?? '').length);
      return sizesOf;
    };
    expect(write([10, 20])).toEqual([10, 20]);
    expect(write([700_000, 700_000])).toEqual([0, 700_000]);
    expect(write([10, 1_100_000])).toEqual([0, 0]);
  });
});

describe('重启记录', () => {
  const slot = createSnapshotSlot<{ top: number }>({
    name: 'test.page',
    codec: {
      encode: (saved) => saved.top,
      decode: (value) => (typeof value === 'number' ? { top: value } : undefined),
    },
  });
  /** 重启后仍在的偏好存储 */
  function disk(choice: string | null = 'last') {
    const saved = new Map<string, string>(choice ? [[START_PLACE_STORAGE_KEY, choice]] : []);
    return {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      page: () => saved.get(LAST_PAGE_KEY) ?? '',
    };
  }
  /** 打开一次窗口；`sessionStorage` 每次都是空的，与重启 foobar2000 后一样 */
  function open(storage: ReturnType<typeof disk>) {
    const store = createStore();
    const target = new EventTarget();
    let quit = () => {};
    const resume = startPageResume(store, memory(), target, {
      storage,
      host: {
        on: (_: string, listener: () => void) => {
          quit = listener;
          return () => (quit = () => {});
        },
      },
    });
    const places = () => {
      const { index, entries } = resume.main.exportStack();
      return { index, places: entries.map(({ place }) => place) };
    };
    return { store, target, resume, places, quit: () => quit() };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('选了「上次的页面」时，重启后回到最后停留的页面与它的快照，不带后退记录', () => {
    const storage = disk();
    const before = open(storage);
    before.resume.main.navigate({ id: 'songs' });
    before.resume.main.navigate({ id: 'playlist', subject: '{guid}' });
    let top = 0;
    before.resume.main.registerSnapshot(before.store.get(mainHistoryAtom).entry, slot, {
      capture: () => ({ top }),
      restore: () => {},
    });
    vi.advanceTimersByTime(1000);
    top = 640;
    before.target.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(1000);
    before.resume.dispose();

    const after = open(storage);
    expect(after.places()).toEqual({
      index: 0,
      places: [{ id: 'playlist', subject: '{guid}' }],
    });
    let restored: unknown;
    after.resume.main.registerSnapshot(after.store.get(mainHistoryAtom).entry, slot, {
      capture: () => ({ top: 0 }),
      restore: (saved) => (restored = saved),
    });
    expect(restored).toEqual({ top: 640 });
  });

  it('停在沉浸视图时连同它盖住的页面一起恢复，不认全屏', () => {
    const storage = disk();
    const before = open(storage);
    before.resume.main.navigate({ id: 'albums' });
    before.resume.main.navigate({ id: 'nowPlaying' });
    before.quit();
    const after = open(storage);
    expect(after.places()).toEqual({ index: 1, places: [{ id: 'albums' }, { id: 'nowPlaying' }] });
    expect(after.resume.immersive).toEqual({ fullscreenOwned: false });
  });

  it('读出后立即清空，没有操作时满 10 秒才重新保存：打开就崩溃的页面下次不再打开', () => {
    const storage = disk();
    const before = open(storage);
    before.resume.main.navigate({ id: 'genres' });
    before.quit();
    expect(open(storage).places().places).toEqual([{ id: 'genres' }]);
    vi.advanceTimersByTime(9000);
    expect(storage.page()).toBe('');
    vi.advanceTimersByTime(1000);
    expect(storage.page()).toContain('genres');
  });

  it.each(['last', 'songs'])('启动落点是 %s 时界面渲染出错：重新加载或重启都打开首页', (choice) => {
    const storage = disk(choice);
    const before = open(storage);
    before.resume.main.navigate({ id: 'genres' });
    vi.advanceTimersByTime(1000);
    before.resume.abandon();
    before.target.dispatchEvent(new Event('scroll'));
    before.quit();
    vi.advanceTimersByTime(20_000);
    expect(storage.page()).not.toContain('genres');
    expect(open(storage).places()).toEqual({ index: 0, places: [{ id: 'home' }] });
  });

  it('选了别的地点时不保存；改选之后清掉已有的记录', () => {
    const storage = disk('songs');
    const opened = open(storage);
    opened.resume.main.navigate({ id: 'genres' });
    opened.quit();
    vi.advanceTimersByTime(20_000);
    expect(storage.page()).toBe('');
    chooseStartPlace(opened.store, 'last', storage);
    vi.advanceTimersByTime(1000);
    expect(storage.page()).toContain('genres');
    chooseStartPlace(opened.store, 'songs', storage);
    expect(storage.page()).toBe('');
    expect(open(storage).places().places).toEqual([{ id: 'songs' }]);
  });

  it('主题发起的重启恢复全部历史，不看启动落点；超过 10 分钟不再恢复', async () => {
    const leave = async (storage: ReturnType<typeof disk>) => {
      const before = open(storage);
      before.resume.main.navigate({ id: 'songs' });
      before.resume.main.navigate({ id: 'genres' });
      before.resume.main.back();
      before.resume.trackRightCard({ exportStack: () => CARD });
      const done = before.resume.leaving(() => Promise.resolve(true));
      await expect(done).resolves.toBe(true);
      before.quit();
    };
    const soon = disk(null);
    await leave(soon);
    const after = open(soon);
    expect(after.places()).toEqual({
      index: 1,
      places: [{ id: 'home' }, { id: 'songs' }, { id: 'genres' }],
    });
    expect(after.resume.rightCard).toEqual(CARD);

    const late = disk(null);
    await leave(late);
    vi.advanceTimersByTime(10 * 60_000);
    expect(open(late).places().places).toEqual([{ id: 'home' }]);
  });

  it('重启没有成功时收回记录', async () => {
    const storage = disk(null);
    const before = open(storage);
    before.resume.main.navigate({ id: 'songs' });
    let during = '';
    const quit = () => {
      during = storage.page();
      return Promise.resolve(false);
    };
    await expect(before.resume.leaving(quit)).resolves.toBe(false);
    expect(during).toContain('songs');
    expect(storage.page()).toBe('');
  });
});
