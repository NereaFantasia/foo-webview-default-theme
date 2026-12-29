import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import {
  createSnapshotSlot,
  readSnapshot,
  startHistory,
  type HistoryEntry,
  type HistoryStack,
  type HistoryState,
} from '../../../src/nav/historyStack.ts';

interface Location {
  readonly id: 'root' | 'details';
  readonly subject?: string;
  readonly candidate?: string;
}

function setup(
  store = createStore(),
  first?: HistoryEntry,
  initial?: HistoryStack<Location, 'tab' | 'step'>,
) {
  const state = atom<HistoryState<Location, 'tab' | 'step'>>({
    entry: { key: 0 },
    place: { id: 'root' },
    previous: null,
    next: null,
    arrival: null,
  });
  const history = startHistory(
    store,
    state,
    { id: 'root' },
    {
      same: (left, right) =>
        left.id === right.id &&
        left.subject === right.subject &&
        left.candidate === right.candidate,
      transition: (place) => (place.id === 'root' ? 'tab' : 'step'),
      first,
      initial,
    },
  );
  return { store, state: () => store.get(state), history };
}

describe('独立导航历史', () => {
  it('同一个 store 中的两份历史与快照互不覆盖', () => {
    const store = createStore();
    const main = setup(store);
    const card = setup(store);
    const slot = createSnapshotSlot<{ scroll: number }>();
    let mainScroll = 20;
    let cardScroll = 70;
    main.history.registerSnapshot(main.state().entry, slot, {
      capture: () => ({ scroll: mainScroll }),
      restore: (value) => {
        mainScroll = value.scroll;
      },
    });
    card.history.registerSnapshot(card.state().entry, slot, {
      capture: () => ({ scroll: cardScroll }),
      restore: (value) => {
        cardScroll = value.scroll;
      },
    });
    main.history.navigate({ id: 'details', subject: 'album' });
    card.history.navigate({ id: 'details', subject: 'track', candidate: 'lyrics' });
    mainScroll = 0;
    cardScroll = 0;
    expect(card.history.back()).toBe(true);
    expect(cardScroll).toBe(70);
    expect(mainScroll).toBe(0);
    expect(main.state().place).toEqual({ id: 'details', subject: 'album' });
    expect(main.history.back()).toBe(true);
    expect(mainScroll).toBe(20);
    expect(card.state().next).toEqual({ id: 'details', subject: 'track', candidate: 'lyrics' });
  });

  it('更换主体保留页面自身的候选身份，后退跳过失效对象', () => {
    const env = setup();
    let current = 'a';
    const existing = new Set(['a', 'b']);
    env.history.registerSubject('details', {
      current: () => current,
      exists: (subject) => existing.has(subject),
      enter: (subject) => {
        current = subject;
      },
    });
    env.history.navigate({ id: 'details', candidate: 'first' });
    expect(env.state().place).toEqual({ id: 'details', subject: 'a', candidate: 'first' });
    current = 'b';
    env.history.subjectsChanged();
    expect(env.state().place).toEqual({ id: 'details', subject: 'b', candidate: 'first' });
    env.history.navigate({ id: 'details', subject: 'a', candidate: 'second' });
    existing.delete('b');
    expect(env.history.back()).toBe(true);
    expect(env.state().place).toEqual({ id: 'root' });
  });

  it('当前对象失效时替换本条，不增加历史，也不重复执行进入动作', () => {
    const env = setup();
    env.history.navigate({ id: 'details', subject: 'old', candidate: 'old-version' });
    const oldEntry = env.state().entry;
    env.history.replace({ id: 'root' });
    expect(env.state().entry).not.toBe(oldEntry);
    expect(env.state().arrival).toBeNull();
    expect(env.state().next).toBeNull();
    expect(env.history.back()).toBe(false);
  });
});

describe('两个栈之间交接记录', () => {
  function scrollPage(initial: number) {
    const slot = createSnapshotSlot<{ scroll: number }>();
    const page = { scroll: initial };
    const hooks = {
      capture: () => ({ scroll: page.scroll }),
      restore: (value: { scroll: number }) => {
        page.scroll = value.scroll;
      },
    };
    return { slot, page, hooks };
  }

  it('起步记录沿用另一个栈那条的身份，页面快照随之跟过来', () => {
    const store = createStore();
    const main = setup(store);
    const { slot, page, hooks } = scrollPage(30);
    const root = main.state().entry;
    const off = main.history.registerSnapshot(root, slot, hooks);
    main.history.navigate({ id: 'details', subject: 'now' });
    off();

    const side = setup(store, root);
    expect(side.state().entry).toBe(root);
    page.scroll = 0;
    side.history.registerSnapshot(side.state().entry, slot, hooks);
    expect(page.scroll).toBe(30);
  });

  it('沿用身份的两个栈，各自新建的记录键不重复，后退回到的仍是共用的那条', () => {
    const store = createStore();
    const main = setup(store);
    const root = main.state().entry;
    const side = setup(store, root);
    main.history.navigate({ id: 'details', subject: 'a' });
    side.history.navigate({ id: 'details', subject: 'a' });
    expect(side.state().entry).not.toBe(main.state().entry);
    expect(side.state().entry.key).not.toBe(main.state().entry.key);
    side.history.back();
    expect(side.state().entry).toBe(root);
  });

  it('replace 可以沿用别处的身份，并按离开原记录播过渡；缺省不播', () => {
    const env = setup();
    const other = setup();
    other.history.navigate({ id: 'details', subject: 'a' });
    const carried = other.state().entry;
    env.history.navigate({ id: 'details', subject: 'now' });

    env.history.replace({ id: 'details', subject: 'a' }, { entry: carried, leave: true });
    expect(env.state().entry).toBe(carried);
    expect(env.state().arrival).toEqual({ kind: 'step', direction: 'back' });

    env.history.replace({ id: 'details', subject: 'b' });
    expect(env.state().arrival).toBeNull();
  });

  it('peek 报后退与前进会去的那一条，跳过主体不在的记录，不动历史', () => {
    const env = setup();
    const present = new Set(['a', 'b']);
    env.history.registerSubject('details', { exists: (subject) => present.has(subject) });
    const root = env.state().entry;
    env.history.navigate({ id: 'details', subject: 'a' });
    env.history.navigate({ id: 'details', subject: 'b' });

    expect(env.history.peek('back')?.place).toEqual({ id: 'details', subject: 'a' });
    expect(env.history.peek('forward')).toBeNull();
    present.delete('a');
    expect(env.history.peek('back')).toEqual({ entry: root, place: { id: 'root' } });
    expect(env.state().place).toEqual({ id: 'details', subject: 'b' });
  });

  it('captureCurrent 取一次当前记录的快照而不离开它', () => {
    const env = setup();
    const { slot, page, hooks } = scrollPage(1);
    env.history.registerSnapshot(env.state().entry, slot, hooks);
    page.scroll = 9;
    env.history.captureCurrent();
    expect(env.state().place).toEqual({ id: 'root' });
    expect(slot.values.get(env.state().entry)).toEqual({ scroll: 9 });
  });

  it('reenter 对当前记录的主体再调一次 enter；没有主体的记录不调', () => {
    const env = setup();
    const enter = vi.fn<(subject: string) => void>();
    env.history.registerSubject('details', { exists: () => true, enter });
    env.history.reenter();
    expect(enter).not.toHaveBeenCalled();

    env.history.navigate({ id: 'details', subject: 'a' });
    expect(enter).not.toHaveBeenCalled();
    env.history.reenter();
    expect(enter).toHaveBeenCalledTimes(1);
    expect(enter).toHaveBeenCalledWith('a');
  });
});

describe('刷新后按导出的栈重建', () => {
  const details = (subject: string) => ({
    place: { id: 'details' as const, subject },
    arrivedBy: 'step' as const,
  });
  const ROOT = { place: { id: 'root' as const }, arrivedBy: 'tab' as const };

  it('停在原来的那条，不播过渡；记录换了新身份，后退、前进照旧', () => {
    const before = setup();
    before.history.navigate({ id: 'details', subject: 'a' });
    before.history.navigate({ id: 'details', subject: 'b' });
    before.history.back();
    const saved = before.history.exportStack();
    const after = setup(createStore(), undefined, saved);
    expect(after.state()).toMatchObject({ place: { id: 'details', subject: 'a' }, arrival: null });
    expect(saved.entries.some((item) => item.entry === after.state().entry)).toBe(false);
    expect(after.history.back()).toBe(true);
    expect(after.state().place).toEqual({ id: 'root' });
    after.history.forward();
    after.history.forward();
    expect(after.state().place).toEqual({ id: 'details', subject: 'b' });
  });

  it('当前记录的主体等清单读回才核对：不在就退到还在的那条，不播过渡，之后不再核对', () => {
    const { history, state } = setup(createStore(), undefined, {
      index: 2,
      entries: [ROOT, details('a'), details('gone')],
    });
    let settled = false;
    const known = new Set(['a']);
    const enter = vi.fn();
    history.registerSubject('details', {
      exists: (subject) => known.has(subject),
      settled: () => settled,
      enter,
    });
    history.subjectsChanged();
    expect(state().place).toEqual({ id: 'details', subject: 'gone' });
    settled = true;
    history.subjectsChanged();
    expect(state()).toMatchObject({ place: { id: 'details', subject: 'a' }, arrival: null });
    expect(enter.mock.calls).toEqual([['a']]);
    known.delete('a');
    history.subjectsChanged();
    expect(state().place).toEqual({ id: 'details', subject: 'a' });
  });

  it('主体还在时进入一次；没有可退的记录时落在起点；没给 settled 的主体不核对', () => {
    const kept = setup(createStore(), undefined, { index: 0, entries: [details('a')] });
    const enter = vi.fn();
    kept.history.registerSubject('details', { exists: () => true, settled: () => true, enter });
    expect(kept.state().place).toEqual({ id: 'details', subject: 'a' });
    expect(enter.mock.calls).toEqual([['a']]);

    const lost = setup(createStore(), undefined, { index: 0, entries: [details('gone')] });
    lost.history.registerSubject('details', { exists: () => false, settled: () => true });
    expect(lost.state().place).toEqual({ id: 'root' });
    expect(lost.history.back()).toBe(false);

    const unknown = setup(createStore(), undefined, { index: 0, entries: [details('gone')] });
    unknown.history.registerSubject('details', { exists: () => false });
    expect(unknown.state().place).toEqual({ id: 'details', subject: 'gone' });
  });
});

describe('具名快照随刷新带走', () => {
  const scroll = (name: string) =>
    createSnapshotSlot<{ top: number }>({
      name,
      codec: {
        encode: (saved) => ({ top: saved.top }),
        decode(value) {
          const top =
            typeof value === 'object' && value !== null && 'top' in value ? value.top : null;
          return typeof top === 'number' ? { top } : undefined;
        },
      },
    });

  it('导出时先取当前页的快照，重建后由槽解码交还；匿名槽不带走', () => {
    const named = scroll('test.scroll');
    const plain = createSnapshotSlot<{ top: number }>();
    const before = setup();
    before.history.registerSnapshot(before.state().entry, named, {
      capture: () => ({ top: 120 }),
      restore: () => {},
    });
    before.history.registerSnapshot(before.state().entry, plain, {
      capture: () => ({ top: 5 }),
      restore: () => {},
    });
    const saved = before.history.exportStack();
    expect(saved.entries[0]?.snapshots).toEqual({ 'test.scroll': { top: 120 } });
    const after = setup(createStore(), undefined, saved);
    const restored = vi.fn();
    after.history.registerSnapshot(after.state().entry, named, {
      capture: () => ({ top: 0 }),
      restore: restored,
    });
    expect(restored.mock.calls).toEqual([[{ top: 120 }]]);
  });

  it('没打开过的那页原样带到下一次刷新；认不出的快照当没有', () => {
    const first = setup(createStore(), undefined, {
      index: 1,
      entries: [
        { place: { id: 'root' }, arrivedBy: 'tab', snapshots: { 'test.later': { top: 7 } } },
        {
          place: { id: 'details', subject: 'a' },
          arrivedBy: 'step',
          snapshots: { 'test.broken': { top: 'x' } },
        },
      ],
    });
    const again = setup(createStore(), undefined, first.history.exportStack());
    const later = scroll('test.later');
    expect(again.history.back()).toBe(true);
    expect(readSnapshot(later, again.state().entry)).toEqual({ top: 7 });
    expect(readSnapshot(scroll('test.broken'), first.state().entry)).toBeUndefined();
  });
});
