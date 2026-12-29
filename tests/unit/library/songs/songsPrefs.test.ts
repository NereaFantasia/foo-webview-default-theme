import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SONGS_PREFS,
  parseSongsPrefs,
  SONGS_STORAGE_KEY,
  SONGS_PANE,
  songsPrefsAtom,
  startSongsPrefs,
} from '../../../../src/library/songs/songsPrefs.ts';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';

function memory(initial?: string): PrefStorage & { saved: Map<string, string> } {
  const saved = new Map<string, string>();
  if (initial !== undefined) saved.set(SONGS_STORAGE_KEY, initial);
  return {
    saved,
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  };
}

describe('读回偏好', () => {
  it('没有存档、坏了都用缺省；坏了哪一项补哪一项', () => {
    expect(parseSongsPrefs(null)).toEqual(DEFAULT_SONGS_PREFS);
    expect(parseSongsPrefs('{oops')).toEqual(DEFAULT_SONGS_PREFS);
    expect(
      parseSongsPrefs(
        JSON.stringify({ sort: { column: 'cover', descending: true }, scope: 'lyrics' }),
      ),
    ).toEqual({ ...DEFAULT_SONGS_PREFS, sort: { column: 'artist', descending: true } });
    expect(
      parseSongsPrefs(
        JSON.stringify({ sort: { column: 'year' }, scope: 'genre', facetsOpen: true }),
      ),
    ).toEqual({
      sort: { column: 'year', descending: false },
      scope: 'genre',
      facetsOpen: true,
      density: 'standard',
      pattern: '',
    });
  });

  it('「自定义字符串」一档要有排序串，没有时按缺省列排', () => {
    const custom = (pattern: unknown) =>
      parseSongsPrefs(JSON.stringify({ sort: { column: 'custom', descending: true }, pattern }));
    expect(custom('%date%')).toMatchObject({
      sort: { column: 'custom', descending: true },
      pattern: '%date%',
    });
    expect(custom(' ').sort).toEqual({ column: 'artist', descending: true });
    expect(custom(3)).toMatchObject({ sort: { column: 'artist' }, pattern: '' });
  });

  it('疏密只认三档，别的值回标准档', () => {
    expect(parseSongsPrefs(JSON.stringify({ density: 'comfortable' })).density).toBe('comfortable');
    expect(parseSongsPrefs(JSON.stringify({ density: 'roomy' })).density).toBe('standard');
    expect(parseSongsPrefs(JSON.stringify({ density: 32 })).density).toBe('standard');
  });
});

describe('改偏好', () => {
  it('同一列再点换方向，换一列按它的缺省方向起；改了就落盘', () => {
    const store = createStore();
    const storage = memory();
    const prefs = startSongsPrefs(store, storage);
    prefs.sortBy('artist');
    expect(store.get(songsPrefsAtom).sort).toEqual({ column: 'artist', descending: true });
    prefs.sortBy('year');
    expect(store.get(songsPrefsAtom).sort).toEqual({ column: 'year', descending: true });
    prefs.sortBy('title');
    expect(store.get(songsPrefsAtom).sort).toEqual({ column: 'title', descending: false });
    prefs.sortBy('year');
    prefs.setFacetsOpen(true);
    expect(JSON.parse(storage.saved.get(SONGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      sort: { column: 'year', descending: true },
      facetsOpen: true,
    });
    prefs.resetSort();
    expect(store.get(songsPrefsAtom).sort).toEqual(DEFAULT_SONGS_PREFS.sort);
  });

  it('保存排序串就按它排、方向不变；改回某一列后排序串仍保留', () => {
    const store = createStore();
    const storage = memory();
    const prefs = startSongsPrefs(store, storage);
    prefs.sortBy('artist');
    prefs.setPattern('%date%');
    expect(store.get(songsPrefsAtom)).toMatchObject({
      sort: { column: 'custom', descending: true },
      pattern: '%date%',
    });
    prefs.sortBy('title');
    expect(store.get(songsPrefsAtom).sort).toEqual({ column: 'title', descending: false });
    const again = createStore();
    startSongsPrefs(again, storage);
    expect(again.get(songsPrefsAtom).pattern).toBe('%date%');
  });

  it('换疏密落盘，下次启动读回；同一档不重写', () => {
    const store = createStore();
    const storage = memory();
    const prefs = startSongsPrefs(store, storage);
    prefs.setDensity('compact');
    expect(store.get(songsPrefsAtom).density).toBe('compact');
    const saved = storage.saved.get(SONGS_STORAGE_KEY);
    prefs.setDensity('compact');
    expect(storage.saved.get(SONGS_STORAGE_KEY)).toBe(saved);
    const again = createStore();
    startSongsPrefs(again, storage);
    expect(again.get(songsPrefsAtom).density).toBe('compact');
  });

  it('存储写不进去时照常生效', () => {
    const store = createStore();
    const full: PrefStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('满了');
      },
    };
    startSongsPrefs(store, full).setScope('title');
    expect(store.get(songsPrefsAtom).scope).toBe('title');
  });
});

describe('筛选栏的四节', () => {
  it('折叠、展开都落盘，下次启动读回，歌曲偏好的旧格式不动；认不出的节丢掉', () => {
    const store = createStore();
    const storage = memory(JSON.stringify({ facetsOpen: true }));
    const prefs = startSongsPrefs(store, storage);
    const before = storage.saved.get(SONGS_STORAGE_KEY);
    prefs.toggleFolded('genre');
    prefs.toggleFolded('album');
    prefs.toggleFolded('genre');
    expect(storage.saved.get(SONGS_STORAGE_KEY)).toBe(before);
    const again = createStore();
    startSongsPrefs(again, storage);
    expect([...again.get(SONGS_PANE.folded)]).toEqual(['album']);
    storage.saved.set('default-theme.songs-filter-folded.v1', 'sideways,decade');
    const broken = createStore();
    startSongsPrefs(broken, storage);
    expect([...broken.get(SONGS_PANE.folded)]).toEqual(['decade']);
  });

  it('四节的次序落盘读回；存档缺了几节时接在后面，认不出的丢掉', () => {
    const storage = memory();
    startSongsPrefs(createStore(), storage).setFacetOrder(['artist', 'genre', 'decade', 'album']);
    const again = createStore();
    startSongsPrefs(again, storage);
    expect(again.get(SONGS_PANE.order)).toEqual(['artist', 'genre', 'decade', 'album']);
    storage.saved.set('default-theme.songs-filter-order.v1', 'album,sideways,genre');
    const broken = createStore();
    startSongsPrefs(broken, storage);
    expect(broken.get(SONGS_PANE.order)).toEqual(['album', 'genre', 'decade', 'artist']);
  });
});
