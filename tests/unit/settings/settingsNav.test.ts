import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { PrefStorage } from '../../../src/kit/localPref.ts';
import { historyAtom, startNavHistory } from '../../../src/nav/navHistory.ts';
import {
  SETTINGS_SECTION_STORAGE_KEY,
  startSettingsNav,
} from '../../../src/settings/settingsNav.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const storage: PrefStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
  return { storage, items };
}

/** 从专辑页起步的真历史，设置导航接在它上面 */
function start(initial?: Record<string, string>) {
  const store = createStore();
  const { storage, items } = memoryStorage(initial);
  const history = startNavHistory(store, { id: 'albums' });
  const nav = startSettingsNav(store, { history, storage });
  const at = () => {
    const { place } = store.get(historyAtom);
    return { place, section: store.get(nav.section), subpage: store.get(nav.subpage) };
  };
  return { store, nav, items, history, at };
}

describe('设置页的分区', () => {
  it('没有存档或存档无法识别时停在「常规」', () => {
    const fresh = start();
    expect(fresh.store.get(fresh.nav.section)).toBe('general');
    const stale = start({ [SETTINGS_SECTION_STORAGE_KEY]: 'removed-section' });
    expect(stale.store.get(stale.nav.section)).toBe('general');
  });

  it('启动时读取上次所在的分区；从侧边栏进设置页停在那里，不在子页', () => {
    const { history, at } = start({ [SETTINGS_SECTION_STORAGE_KEY]: 'lyrics' });
    history.navigate({ id: 'settings' });
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'lyrics' },
      section: 'lyrics',
      subpage: null,
    });
  });

  it('页内换分区即时生效并写入存档，只改写当前这条记录，不新增', () => {
    const { nav, items, history, at } = start();
    history.navigate({ id: 'settings' });
    nav.select('appearance');
    expect(at().section).toBe('appearance');
    expect(items.get(SETTINGS_SECTION_STORAGE_KEY)).toBe('appearance');
    expect(at().place).toEqual({ id: 'settings', subject: 'appearance' });
    history.back();
    expect(at().place).toEqual({ id: 'albums' });
  });

  it('从别处进入设置并指定分区：记一条历史，等页面把焦点落到标题', () => {
    const { store, nav, history, at } = start();
    nav.open('online');
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'online' },
      section: 'online',
      subpage: null,
    });
    expect(store.get(nav.landing)).toBe(true);
    nav.landed();
    expect(store.get(nav.landing)).toBe(false);
    history.back();
    expect(at().place).toEqual({ id: 'albums' });
  });

  it('已在该分区时再次进入该分区，仍要求页面落一次焦点', () => {
    const { store, nav } = start({ [SETTINGS_SECTION_STORAGE_KEY]: 'lyrics' });
    nav.open('lyrics');
    nav.landed();
    nav.open('lyrics');
    expect(store.get(nav.landing)).toBe(true);
  });
});

describe('设置页的子页', () => {
  it('进子页记一条历史；后退回到分区页，前进再回到子页', () => {
    const { nav, history, at } = start();
    nav.open('lyrics');
    nav.enter('lyricsMain');
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'lyricsMain' },
      section: 'lyrics',
      subpage: 'lyricsMain',
    });
    history.back();
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'lyrics' },
      section: 'lyrics',
      subpage: null,
    });
    history.forward();
    expect(at().subpage).toBe('lyricsMain');
  });

  it('在子页里换分区：这条记录改记为新分区，之后后退回到歌词分区页', () => {
    const { nav, history, at } = start();
    nav.open('lyrics');
    nav.enter('desktopLyrics');
    nav.select('general');
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'general' },
      section: 'general',
      subpage: null,
    });
    history.back();
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'lyrics' },
      section: 'lyrics',
      subpage: null,
    });
  });

  it('点标题里的分区：上一条就是那个分区页时等于后退，否则记一条', () => {
    const { nav, history, at } = start();
    nav.open('lyrics');
    nav.enter('lyricsMain');
    nav.up();
    expect(at().place).toEqual({ id: 'settings', subject: 'lyrics' });
    expect(history.back()).toBe(true);
    expect(at().place).toEqual({ id: 'albums' });

    nav.open('lyricsImmersive');
    nav.up();
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'lyrics' },
      section: 'lyrics',
      subpage: null,
    });
    history.back();
    expect(at().subpage).toBe('lyricsImmersive');
  });

  it('深链直达子页，焦点要落到页标题；离开后从侧边栏再进，回到分区页', () => {
    const { store, nav, history, at } = start();
    nav.open('desktopLyrics');
    expect(at().subpage).toBe('desktopLyrics');
    expect(store.get(nav.landing)).toBe(true);
    history.navigate({ id: 'albums' });
    history.navigate({ id: 'settings' });
    expect(at()).toEqual({
      place: { id: 'settings', subject: 'lyrics' },
      section: 'lyrics',
      subpage: null,
    });
  });
});
