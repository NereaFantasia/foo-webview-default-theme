import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it } from 'vitest';
import { installPrefStorage } from '../../../../src/kit/localPref.ts';
import {
  HOME_SECTIONS,
  HOME_SECTIONS_KEY,
  homeHiddenSectionsAtom,
  homeLayoutAtom,
  isDefaultHomeLayout,
  loadHomeSections,
  placeHomeSection,
  resetHomeSections,
  setHomeLayout,
  showHomeSection,
} from '../../../../src/library/home/homeSections.ts';

function memoryStorage(initial?: string) {
  const saved = new Map<string, string>();
  if (initial !== undefined) saved.set(HOME_SECTIONS_KEY, initial);
  installPrefStorage({
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  });
  return saved;
}

const DEFAULT_ORDER = HOME_SECTIONS.map((section) => section.id);
const orderOf = (store: ReturnType<typeof createStore>) =>
  store.get(homeLayoutAtom).map(({ id }) => id);

afterEach(() => installPrefStorage(null));

describe('首页区块的显隐与次序', () => {
  it('没有存档时按缺省次序，全部开着', () => {
    memoryStorage();
    const store = createStore();
    loadHomeSections(store);
    expect(orderOf(store)).toEqual(DEFAULT_ORDER);
    expect(store.get(homeHiddenSectionsAtom)).toEqual([]);
  });

  it('存档里认不出与重复的名字丢掉，关掉的行留在存档里的位置', () => {
    memoryStorage('gems,-charts,banners,,gems,style');
    const store = createStore();
    loadHomeSections(store);
    expect(orderOf(store).filter((id) => ['gems', 'charts', 'style'].includes(id))).toEqual([
      'gems',
      'charts',
      'style',
    ]);
    expect(store.get(homeHiddenSectionsAtom)).toEqual(['charts']);
  });

  it('存档之后新加的行插在缺省次序里它前面那一行之后，存档里的次序不变', () => {
    memoryStorage(
      'quick,banners,added,new-tracks,charts,playlists,gems,-releases,most-played,overview',
    );
    const store = createStore();
    loadHomeSections(store);
    expect(orderOf(store)).toEqual([
      'quick',
      'recent-played',
      'for-you',
      'shelves',
      'album-picks',
      'style',
      'radar',
      'because',
      'added',
      'new-tracks',
      'charts',
      'gems',
      'daily-picks',
      'channels',
      'artist-new',
      'most-played',
      'on-this-day',
      'overview',
    ]);
    expect(store.get(homeHiddenSectionsAtom)).toEqual([]);
  });

  it('我的频道不能关闭：存档里写成关闭的照样开着，关闭它不生效', () => {
    const saved = memoryStorage('-channels,quick');
    const store = createStore();
    loadHomeSections(store);
    expect(store.get(homeHiddenSectionsAtom)).not.toContain('channels');
    const before = saved.get(HOME_SECTIONS_KEY);
    showHomeSection(store, 'channels', false);
    expect(store.get(homeHiddenSectionsAtom)).not.toContain('channels');
    expect(saved.get(HOME_SECTIONS_KEY)).toBe(before);
  });

  it('关掉与打开立即生效并落盘，次序不变，下次启动读回', () => {
    const saved = memoryStorage();
    const store = createStore();
    loadHomeSections(store);
    showHomeSection(store, 'quick', false);
    showHomeSection(store, 'style', false);
    expect(store.get(homeHiddenSectionsAtom)).toEqual(['quick', 'style']);
    showHomeSection(store, 'quick', true);
    expect(orderOf(store)).toEqual(DEFAULT_ORDER);
    expect(store.get(homeHiddenSectionsAtom)).toEqual(['style']);
    expect(saved.get(HOME_SECTIONS_KEY)?.split(',')).toContain('-style');
    const next = createStore();
    loadHomeSections(next);
    expect(orderOf(next)).toEqual(orderOf(store));
    expect(next.get(homeHiddenSectionsAtom)).toEqual(['style']);
  });

  it('挪动插在第 k 行之前，关掉的行也计入、同样能挪，换了次序下次启动读回', () => {
    memoryStorage();
    const store = createStore();
    loadHomeSections(store);
    showHomeSection(store, 'style', false);
    placeHomeSection(store, 'overview', 0);
    expect(orderOf(store).slice(0, 3)).toEqual(['overview', 'quick', 'recent-played']);
    placeHomeSection(store, 'overview', 3);
    expect(orderOf(store).slice(0, 3)).toEqual(['quick', 'recent-played', 'overview']);
    placeHomeSection(store, 'style', 0);
    expect(orderOf(store).slice(0, 2)).toEqual(['style', 'quick']);
    expect(store.get(homeHiddenSectionsAtom)).toEqual(['style']);
    const next = createStore();
    loadHomeSections(next);
    expect(orderOf(next)).toEqual(orderOf(store));
  });

  it('落在原位或越界时不动', () => {
    memoryStorage();
    const store = createStore();
    loadHomeSections(store);
    placeHomeSection(store, 'quick', 0);
    placeHomeSection(store, 'quick', 1);
    placeHomeSection(store, 'quick', 99);
    expect(orderOf(store)).toEqual(DEFAULT_ORDER);
  });

  it('恢复默认：缺省次序，全部打开；拿恢复前的摆法能换回去', () => {
    memoryStorage();
    const store = createStore();
    loadHomeSections(store);
    showHomeSection(store, 'gems', false);
    placeHomeSection(store, 'overview', 0);
    const before = store.get(homeLayoutAtom);
    expect(isDefaultHomeLayout(before)).toBe(false);
    resetHomeSections(store);
    expect(orderOf(store)).toEqual(DEFAULT_ORDER);
    expect(store.get(homeHiddenSectionsAtom)).toEqual([]);
    expect(isDefaultHomeLayout(store.get(homeLayoutAtom))).toBe(true);
    setHomeLayout(store, before);
    expect(orderOf(store)[0]).toBe('overview');
    expect(store.get(homeHiddenSectionsAtom)).toEqual(['gems']);
  });
});
