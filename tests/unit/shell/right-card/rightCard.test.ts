import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';
import {
  DEFAULT_RIGHT_CARD_PREFS,
  parseRightCardPrefs,
  readRightCardLocation,
  RIGHT_CARD_STORAGE_KEY,
  shownPageOf,
  startRightCard,
} from '../../../../src/shell/right-card/rightCard.ts';
import { historyAtom, startNavHistory } from '../../../../src/nav/navHistory.ts';

function memoryStorage(initial?: string): PrefStorage & { value(): string | null } {
  let stored = initial ?? null;
  return {
    getItem: (key) => (key === RIGHT_CARD_STORAGE_KEY ? stored : null),
    setItem: (key, value) => {
      if (key === RIGHT_CARD_STORAGE_KEY) stored = value;
    },
    value: () => stored,
  };
}

describe('parseRightCardPrefs', () => {
  it('坏存档用缺省；宽度夹进范围；恢复歌词页', () => {
    expect(parseRightCardPrefs('not json')).toEqual(DEFAULT_RIGHT_CARD_PREFS);
    expect(parseRightCardPrefs(JSON.stringify({ width: 900, page: 'lyrics', open: true }))).toEqual(
      {
        open: true,
        page: 'lyrics',
        width: 480,
      },
    );
    expect(parseRightCardPrefs(JSON.stringify({ width: 'x' }))).toMatchObject({ width: 320 });
  });
});

describe('startRightCard', () => {
  it('宽窗悬停以浮层预览，关闭不改停靠偏好，点击同页恢复停靠', () => {
    const store = createStore();
    const storage = memoryStorage();
    const card = startRightCard(store, { wide: atom(true) }, storage);
    card.peek('queue');
    expect(store.get(card.view)).toMatchObject({
      form: 'overlay',
      peeking: true,
      prefs: { open: false },
    });
    card.peek('lyrics');
    expect(store.get(card.view).prefs.page).toBe('lyrics');
    card.close();
    expect(store.get(card.view)).toMatchObject({
      form: 'none',
      peeking: false,
      prefs: { open: false },
    });
    card.peek('lyrics');
    card.toggle('lyrics');
    expect(store.get(card.view)).toMatchObject({ form: 'docked', peeking: false });
    card.peek('queue');
    expect(store.get(card.view)).toMatchObject({ form: 'docked', prefs: { page: 'lyrics' } });
    card.close();
    expect(store.get(card.view).form).toBe('none');
    card.dispose();
  });

  it('悬停跨档后关闭；窄窗点击确认浮层不修改宽窗的停靠偏好', () => {
    const store = createStore();
    const wide = atom(true);
    const storage = memoryStorage();
    const card = startRightCard(store, { wide }, storage);
    card.peek('queue');
    store.set(wide, false);
    expect(store.get(card.view).form).toBe('none');
    card.peek('queue');
    card.toggle('queue');
    expect(store.get(card.view)).toMatchObject({
      form: 'overlay',
      peeking: false,
      prefs: { open: false },
    });
    card.peek('lyrics');
    expect(store.get(card.view).prefs.page).toBe('queue');
    store.set(wide, true);
    expect(store.get(card.view).form).toBe('none');
    card.dispose();
  });

  it('借出位置时宽窗停靠、窄窗盖住，不算停在哪一页，也不改存档；还回后恢复原来的开合', () => {
    const store = createStore();
    const wide = atom(true);
    const storage = memoryStorage();
    const card = startRightCard(store, { wide }, storage);
    const before = storage.value();
    card.lend(true);
    expect(store.get(card.view)).toMatchObject({ form: 'docked', lent: true });
    expect(shownPageOf(store.get(card.view))).toBeNull();
    store.set(wide, false);
    expect(store.get(card.view)).toMatchObject({ form: 'overlay', peeking: false, lent: true });
    card.close();
    expect(store.get(card.view)).toMatchObject({ form: 'none', lent: false });
    expect(storage.value()).toBe(before);
    store.set(wide, true);
    card.toggle('queue');
    card.lend(true);
    card.close();
    expect(shownPageOf(store.get(card.view))).toBe('queue');
    card.dispose();
  });

  it('借出期间点四页的键：还回位置并开到那一页，点的是原来那一页也不收起', () => {
    const store = createStore();
    const card = startRightCard(store, { wide: atom(true) }, memoryStorage());
    card.toggle('queue');
    card.lend(true);
    card.toggle('queue');
    expect(store.get(card.view).lent).toBe(false);
    expect(shownPageOf(store.get(card.view))).toBe('queue');
    card.lend(true);
    card.toggle('info');
    expect(shownPageOf(store.get(card.view))).toBe('info');
    card.dispose();
  });

  it('四个页签与歌词子页使用独立历史，后退不改变主视图', () => {
    const store = createStore();
    const main = startNavHistory(store);
    const card = startRightCard(store, { wide: atom(true) }, memoryStorage());
    main.navigate({ id: 'albums' });
    card.toggle('lyrics');
    card.history.navigate({ id: 'lyricsSearch', subject: 'song-a' });
    card.history.navigate({ id: 'lyricsCandidate', subject: 'song-a', candidate: 'source:1' });
    expect(store.get(card.view).prefs.page).toBe('lyrics');
    expect(card.history.back()).toBe(true);
    expect(store.get(card.navigation).place.id).toBe('lyricsSearch');
    card.history.navigate({ id: 'bio' });
    expect(store.get(card.navigation).next).toBeNull();
    expect(store.get(card.view).prefs.page).toBe('bio');
    card.history.back();
    expect(store.get(card.view).prefs.page).toBe('lyrics');
    expect(store.get(historyAtom).place).toEqual({ id: 'albums' });
    card.close();
    card.toggle('lyrics');
    expect(store.get(card.navigation).place.id).toBe('lyricsSearch');
    card.dispose();
  });

  it('播放历史是队列页的下一级：按队列键收起，后退回到队列', () => {
    const store = createStore();
    const card = startRightCard(store, { wide: atom(true) }, memoryStorage());
    card.toggle('queue');
    card.history.navigate({ id: 'queueHistory' });
    expect(store.get(card.view).prefs.page).toBe('queue');
    card.toggle('queue');
    expect(store.get(card.view).form).toBe('none');
    expect(card.history.back()).toBe(true);
    expect(store.get(card.navigation).place.id).toBe('queue');
    card.dispose();
  });

  it('刷新后按导出的换页历史重建，停在原来的子页', () => {
    const store = createStore();
    const before = startRightCard(store, { wide: atom(true) }, memoryStorage());
    before.toggle('lyrics');
    before.history.navigate({ id: 'lyricsSearch', subject: 'song-a' });
    const initial = before.history.exportStack();
    before.dispose();
    const after = startRightCard(createStore(), { wide: atom(true), initial }, memoryStorage());
    expect(after.history.exportStack().entries.map((item) => item.place)).toEqual([
      { id: 'queue' },
      { id: 'lyrics' },
      { id: 'lyricsSearch', subject: 'song-a' },
    ]);
    expect(after.history.back()).toBe(true);
    expect(after.history.exportStack().index).toBe(1);
    after.dispose();
  });

  it('刷新记录里的位置逐项校验：认不出的页、不是字符串的主体都不要', () => {
    expect(readRightCardLocation({ id: 'lyricsCandidate', subject: 's', candidate: 'c' })).toEqual({
      id: 'lyricsCandidate',
      subject: 's',
      candidate: 'c',
    });
    expect(readRightCardLocation({ id: 'queue' })).toEqual({ id: 'queue' });
    expect(readRightCardLocation({ id: 'video' })).toBeNull();
    expect(readRightCardLocation({ id: 'info', subject: 3 })).toBeNull();
    expect(readRightCardLocation(null)).toBeNull();
  });

  it('换曲后跳过旧曲目的候选，替换当前子页不新增记录', () => {
    const store = createStore();
    const card = startRightCard(store, { wide: atom(true) }, memoryStorage());
    let track = 'song-a';
    for (const id of ['lyricsSearch', 'lyricsCandidate'] as const)
      card.history.registerSubject(id, { exists: (subject) => subject === track });
    card.history.navigate({ id: 'lyrics' });
    card.history.navigate({ id: 'lyricsSearch', subject: track });
    card.history.navigate({ id: 'lyricsCandidate', subject: track, candidate: 'source:1' });
    track = 'song-b';
    card.history.replace({ id: 'lyrics' });
    expect(store.get(card.navigation).place.id).toBe('lyrics');
    card.history.back();
    expect(store.get(card.view).prefs.page).toBe('queue');
    card.dispose();
  });

  it('简介与歌词页可以切换、收起与恢复', () => {
    const store = createStore();
    const storage = memoryStorage(JSON.stringify({ page: 'bio', open: true }));
    const card = startRightCard(store, { wide: atom(true) }, storage);
    expect(store.get(card.view)).toMatchObject({ form: 'docked', prefs: { page: 'bio' } });
    card.history.navigate({ id: 'lyrics' });
    expect(store.get(card.view).prefs.page).toBe('lyrics');
    card.history.navigate({ id: 'queue' });
    card.history.navigate({ id: 'bio' });
    expect(JSON.parse(storage.value() ?? '{}')).toMatchObject({ page: 'bio', open: true });
    card.toggle('bio');
    expect(store.get(card.view).form).toBe('none');
    card.dispose();
  });

  it('宽窗：键开到这一页，卡开着又停在这一页时再按收起，都落盘', () => {
    const store = createStore();
    const wide = atom(true);
    const storage = memoryStorage();
    const card = startRightCard(store, { wide }, storage);
    card.toggle('queue');
    expect(store.get(card.view).form).toBe('docked');
    expect(JSON.parse(storage.value() ?? '{}')).toMatchObject({ open: true, page: 'queue' });
    card.toggle('queue');
    expect(store.get(card.view).form).toBe('none');
    card.toggle('lyrics');
    expect(store.get(card.view)).toMatchObject({ form: 'docked', prefs: { page: 'lyrics' } });
    card.toggle('lyrics');
    expect(store.get(card.view).form).toBe('none');
  });

  it('窄窗：开成浮层、不改存档；跨回宽档时浮层关掉，照存的摆', () => {
    const store = createStore();
    const wide = atom(false);
    const storage = memoryStorage(JSON.stringify({ open: false }));
    const card = startRightCard(store, { wide }, storage);
    card.toggle('queue');
    expect(store.get(card.view).form).toBe('overlay');
    expect(JSON.parse(storage.value() ?? '{}')).toMatchObject({ open: false });
    store.set(wide, true);
    expect(store.get(card.view).form).toBe('none');
    store.set(wide, false);
    expect(store.get(card.view).form).toBe('none');
    card.toggle('queue');
    card.close();
    expect(store.get(card.view).form).toBe('none');
    card.dispose();
  });

  it('拖宽按整像素落盘，夹进 280–480', () => {
    const store = createStore();
    const storage = memoryStorage();
    const card = startRightCard(store, { wide: atom(true) }, storage);
    card.setWidth(612.4);
    expect(store.get(card.view).prefs.width).toBe(480);
    card.setWidth(333.6);
    expect(store.get(card.view).prefs.width).toBe(334);
    expect(JSON.parse(storage.value() ?? '{}')).toMatchObject({ width: 334 });
  });
});
