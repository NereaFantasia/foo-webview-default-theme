import { describe, expect, it } from 'vitest';
import { albumKeyOf, type Album } from '../../../../src/host/libraryContract.ts';
import {
  DAILY_PICK_MIN,
  HOME_DAILY_PICKS_KEY,
  takeDailyPicks,
} from '../../../../src/library/home/homeDailyPicks.ts';
import type { HomePickPool } from '../../../../src/library/home/homeModel.ts';
import { albumRow } from '../../../fixtures/libraryRows.ts';

function memoryStorage() {
  const saved = new Map<string, string>();
  return {
    saved,
    storage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    },
  };
}

const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
const names = (picks: readonly { readonly album: Album }[]) => picks.map(({ album }) => album.name);

function library(artistAlbums: number, otherAlbums: number) {
  const artists = Array.from({ length: artistAlbums }, (_, i) => albumRow(`A${i}`, `Artist${i}`));
  const stale = Array.from({ length: otherAlbums }, (_, i) => albumRow(`S${i}`, 'Old'));
  const pool: HomePickPool = { artists: artists.map((album) => [album]), stale, unplayed: [] };
  return { pool, albums: [...artists, ...stale] };
}

describe('今日精选', () => {
  it('同一天取回同一批并记下；之后 30 天内挑过的专辑不再出，第 30 天起可以再出', () => {
    const { storage, saved } = memoryStorage();
    const { pool, albums } = library(10, 30);
    const first = takeDailyPicks(pool, albums, at('2026-12-13'), storage);
    expect(first).toHaveLength(12);
    expect(saved.get(HOME_DAILY_PICKS_KEY)).toBeDefined();
    expect(names(takeDailyPicks(pool, albums, at('2026-12-13'), storage))).toEqual(names(first));
    const next = takeDailyPicks(pool, albums, at('2026-12-14'), storage);
    expect(names(next).filter((name) => names(first).includes(name))).toEqual([]);
    const later = memoryStorage();
    later.storage.setItem(
      HOME_DAILY_PICKS_KEY,
      JSON.stringify(
        albums.map((album) => ({ key: albumKeyOf(album), day: '2026-11-13', reason: 'stale' })),
      ),
    );
    expect(takeDailyPicks(pool, albums, at('2026-12-12'), later.storage)).toEqual([]);
    expect(takeDailyPicks(pool, albums, at('2026-12-13'), later.storage)).toHaveLength(12);
  });

  it('常听艺人的专辑与久没听的专辑交替排，一组不够时由另一组补，来由跟着组走', () => {
    const { storage } = memoryStorage();
    const { pool, albums } = library(2, 20);
    const picks = takeDailyPicks(pool, albums, at('2026-12-13'), storage);
    expect(picks.map(({ reason }) => reason)).toEqual([
      'artist',
      'stale',
      'artist',
      ...Array.from({ length: 9 }, () => 'stale'),
    ]);
  });

  it(`挑出的少于 ${DAILY_PICK_MIN} 张时不记，统计补全后当天还能重挑`, () => {
    const { storage, saved } = memoryStorage();
    const small = library(1, 1);
    expect(takeDailyPicks(small.pool, small.albums, at('2026-12-13'), storage)).toHaveLength(2);
    expect(saved.has(HOME_DAILY_PICKS_KEY)).toBe(false);
    const full = library(10, 10);
    expect(takeDailyPicks(full.pool, full.albums, at('2026-12-13'), storage)).toHaveLength(12);
  });

  it('当天记下的专辑已不在媒体库里时略去', () => {
    const { storage } = memoryStorage();
    const { pool, albums } = library(10, 10);
    const picks = takeDailyPicks(pool, albums, at('2026-12-13'), storage);
    const gone = picks[0]?.album;
    const rest = albums.filter((album) => album !== gone);
    expect(names(takeDailyPicks(pool, rest, at('2026-12-13'), storage))).toEqual(
      names(picks.slice(1)),
    );
  });
});
