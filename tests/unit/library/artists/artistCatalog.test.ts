import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { AlbumsState } from '../../../../src/library/albums.ts';
import { createArtistCatalog } from '../../../../src/library/artists/artistCatalog.ts';
import type { CreditedArtistsState } from '../../../../src/library/artists/artistIndex.ts';
import { startArtistPrefs } from '../../../../src/library/artists/artistPrefs.ts';
import { NUJABES_CREDITS, readyAlbums } from '../../../fixtures/artistsLibrary.ts';

/** 只署名、没有自己专辑的一位 */
const GUEST = 'Cise Starr';
const CREDITS: CreditedArtistsState = {
  status: 'ready',
  rows: [NUJABES_CREDITS, { ...NUJABES_CREDITS, name: GUEST }],
  truncated: false,
};
const PENDING: CreditedArtistsState = { status: 'loading', rows: null, truncated: false };

function setup(first: CreditedArtistsState = CREDITS) {
  const store = createStore();
  const prefs = startArtistPrefs(store, null);
  const albums = atom<AlbumsState>(readyAlbums());
  const credited = atom<CreditedArtistsState>(first);
  const catalog = createArtistCatalog({
    albums,
    credited,
    prefs: prefs.state,
    compilations: atom<ReadonlySet<string>>(new Set<string>()),
    ignored: atom<ReadonlySet<string>>(new Set<string>()),
  });
  return { store, prefs, albums, credited, catalog };
}

describe('艺人清单', () => {
  it('改名与查询的标签字段：有自己专辑的照偏好，只客串的恒为曲目艺术家', () => {
    const { store, prefs, catalog } = setup();
    const basisOf = (names: readonly string[]) => store.get(catalog.basisOf)(names);
    expect(basisOf(['Nujabes'])).toBe('albumArtist');
    expect(basisOf([GUEST])).toBe('credited');
    expect(basisOf(['Nujabes', GUEST])).toBe('credited');
    prefs.update({ basis: 'credited' });
    expect(basisOf(['Nujabes'])).toBe('credited');
  });

  it('按专辑艺术家列出时，墙上不含只客串的艺人，但仍查得到', () => {
    const { store, catalog } = setup();
    const names = (rows: readonly { readonly name: string }[]) => rows.map((row) => row.name);
    expect(names(store.get(catalog.state).rows)).not.toContain(GUEST);
    expect(names(store.get(catalog.all))).toContain(GUEST);
  });

  it('两份清单都读到才判断艺人在不在，任一份读取失败报失败', () => {
    const { store, albums, credited, catalog } = setup(PENDING);
    expect(store.get(catalog.lookup)).toBe('loading');
    store.set(credited, { ...PENDING, status: 'failed' });
    expect(store.get(catalog.lookup)).toBe('failed');
    store.set(credited, CREDITS);
    expect(store.get(catalog.lookup)).toBe('ready');
    store.set(albums, { ...readyAlbums([]), status: 'loading' });
    expect(store.get(catalog.lookup)).toBe('loading');
  });
});
