import { describe, expect, it } from 'vitest';
import {
  SUGGESTION_METRICS,
  reservedOnlineRows,
  searchSuggestions,
  type LocalSuggestions,
  type OnlineSuggestions,
} from '../../../../src/library/search/searchSuggestions.ts';
import { albumRow, trackRow } from '../../../fixtures/libraryRows.ts';
import { musicAlbum, musicArtist, musicTrack } from '../../../fixtures/music.ts';

const { row, sectionHead } = SUGGESTION_METRICS;

function local(albums: number, tracks: number, best = true, artists = 0): LocalSuggestions {
  const albumHits = Array.from({ length: albums }, (_, index) => ({
    kind: 'album' as const,
    album: albumRow(`Album ${index}`, 'Artist'),
  }));
  const trackHits = Array.from({ length: tracks }, (_, index) => ({
    kind: 'track' as const,
    track: trackRow('Album', `Track ${index}`),
  }));
  return {
    recent: ['旧词'],
    artists: Array.from({ length: artists }, (_, index) => ({
      kind: 'artist' as const,
      artist: { name: `Artist ${index}`, albumCount: 1, trackCount: 1, duration: 1, albums: [] },
    })),
    albums: albumHits,
    tracks: trackHits,
    best: best ? (albumHits[0] ?? null) : null,
  };
}

function online(artists: number, albums: number, tracks: number): OnlineSuggestions {
  return {
    kinds: ['artist', 'album', 'track'],
    result: {
      artists: Array.from({ length: artists }, (_, index) => musicArtist(`a${index}`)),
      albums: Array.from({ length: albums }, (_, index) => musicAlbum(`b${index}`)),
      tracks: Array.from({ length: tracks }, (_, index) => musicTrack(`t${index}`)),
    },
  };
}

const groups = (rows: ReturnType<typeof searchSuggestions>) => rows.map((item) => item.group);
const count = (rows: ReturnType<typeof searchSuggestions>, group: string) =>
  rows.filter((item) => item.group === group).length;

describe('搜索下拉的各行', () => {
  it('没有搜索词时是最近搜索', () => {
    expect(searchSuggestions(' ', local(3, 3), online(2, 2, 2), null)).toEqual([
      { key: 'recent:旧词', group: 'recent', text: '旧词' },
    ]);
  });

  it('媒体库在前、在线在后，各组到上限为止；最佳匹配那张不在专辑组里重复', () => {
    const rows = searchSuggestions('词', local(6, 9), online(5, 5, 9), null);
    expect(groups(rows)).toEqual([
      'best',
      ...Array<string>(3).fill('albums'),
      ...Array<string>(4).fill('tracks'),
      ...Array<string>(2).fill('onlineArtists'),
      ...Array<string>(3).fill('onlineAlbums'),
      ...Array<string>(4).fill('onlineTracks'),
    ]);
    expect(rows.filter((item) => item.group === 'albums').map((item) => item.key)).not.toContain(
      rows[0]?.key,
    );
  });

  it('在线结果未到时的占位行数就是到齐后在线各组的行数', () => {
    const source = local(6, 9);
    const found = online(5, 5, 9);
    for (const budget of [null, 600]) {
      const rows = searchSuggestions('词', source, found, budget);
      expect(reservedOnlineRows(source, { ...found, result: null }, budget)).toBe(
        rows.filter((item) => item.group.startsWith('online')).length,
      );
    }
  });

  it('媒体库的艺人排在最佳匹配之后，最多两位；当上最佳匹配的那位不重复', () => {
    const source = local(1, 1, true, 4);
    expect(groups(searchSuggestions('词', source, null, null))).toEqual([
      'best',
      'artists',
      'artists',
      'tracks',
    ]);
    const first = source.artists[0] ?? null;
    const rows = searchSuggestions('词', { ...source, best: first }, null, null);
    expect(rows.map((item) => item.key).slice(0, 3)).toEqual([
      'artist:Artist 0',
      'artist:Artist 1',
      'artist:Artist 2',
    ]);
  });

  it('不带在线一区时只有媒体库各组', () => {
    expect(groups(searchSuggestions('词', local(1, 2, false), null, null))).toEqual([
      'albums',
      'tracks',
      'tracks',
    ]);
  });
});

describe('按高度收条数', () => {
  it('放不下时每组先保 1 行，余下的按组的先后一轮一组加 1 行', () => {
    // 两个区标题、六组各 1 行之外，还能再放两行：落在最佳匹配之后的头两组（媒体库专辑、曲目）
    const budget = 2 * sectionHead + 6 * row + 2 * row;
    const rows = searchSuggestions('词', local(6, 9), online(5, 5, 9), budget);
    expect([
      count(rows, 'best'),
      count(rows, 'albums'),
      count(rows, 'tracks'),
      count(rows, 'onlineArtists'),
      count(rows, 'onlineAlbums'),
      count(rows, 'onlineTracks'),
    ]).toEqual([1, 2, 2, 1, 1, 1]);
  });

  it('每组 1 行也放不下时仍各列 1 行，由下拉滚动', () => {
    const rows = searchSuggestions('词', local(6, 9), online(5, 5, 9), 100);
    expect(groups(rows)).toEqual([
      'best',
      'albums',
      'tracks',
      'onlineArtists',
      'onlineAlbums',
      'onlineTracks',
    ]);
  });

  it('在线结果到了不改媒体库的条数，在线各组只分预留与余下的高度', () => {
    const budget = 2 * sectionHead + 6 * row + 4 * row;
    const waiting = searchSuggestions(
      '词',
      local(6, 9),
      { kinds: ['artist', 'album', 'track'], result: null },
      budget,
    );
    const arrived = searchSuggestions('词', local(6, 9), online(1, 0, 9), budget);
    const library = (rows: ReturnType<typeof searchSuggestions>) =>
      rows.filter((item) => !item.group.startsWith('online')).map((item) => item.key);
    expect(library(arrived)).toEqual(library(waiting));
    // 在线专辑没有结果，空出的高度留给在线曲目，不还给媒体库
    expect(count(arrived, 'onlineArtists')).toBe(1);
    expect(count(arrived, 'onlineTracks')).toBe(4);
  });

  it('只搜曲目的来源只为在线曲目预留高度', () => {
    const budget = 2 * sectionHead + 4 * row + 3 * row;
    const rows = searchSuggestions('词', local(6, 9), { kinds: ['track'], result: null }, budget);
    expect([count(rows, 'best'), count(rows, 'albums'), count(rows, 'tracks')]).toEqual([1, 2, 2]);
  });
});

describe('同歌去重', () => {
  const mine = trackRow('Modal Soul', 'Feather', {
    artist: 'Nujabes feat. Cise Starr',
    duration: 175,
  });
  const theirs = (patch: Parameters<typeof musicTrack>[1]) =>
    musicTrack('1', { title: 'feather', durationMs: 176_500, ...patch });

  it('下拉里与媒体库同一首的在线曲目不出，媒体库那首照常', () => {
    const library: LocalSuggestions = {
      recent: [],
      artists: [],
      albums: [],
      tracks: [{ kind: 'track', track: mine }],
      best: null,
    };
    const rows = searchSuggestions(
      'feather',
      library,
      {
        kinds: ['track'],
        result: { artists: [], albums: [], tracks: [theirs({}), musicTrack('2')] },
      },
      null,
    );
    expect(rows.map((item) => item.key)).toEqual([expect.stringContaining('Feather'), 'online:2']);
  });
});
