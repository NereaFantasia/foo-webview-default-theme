import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SORT,
  albumText,
  artistText,
  keepRemoved,
  queryWords,
  recentlyAdded,
  trackRows,
  trackText,
  videoRows,
  wallRows,
  withKept,
} from '../../../../src/library/favorites/favoritesRows.ts';
import type { FavoriteEntry } from '../../../../src/server/musicFavorites.ts';
import { musicAlbum, musicArtist, musicTrack } from '../../../fixtures/music.ts';

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const entry = (id: string, addedAt: number, patch = {}): FavoriteEntry<'track'> => ({
  kind: 'track',
  item: musicTrack(id, patch),
  addedAt,
});
const ids = (rows: readonly FavoriteEntry<'track'>[]) => rows.map((row) => row.item.ref.id);

describe('收藏页的查找与排序', () => {
  const rows = [
    entry('1', 100, { title: 'Banana', durationMs: 200000 }),
    entry('2', 300, { title: 'apple', durationMs: null }),
    entry('3', 200, { title: 'Cherry', durationMs: 100000 }),
  ];

  it('缺省收藏时间新到旧，升序反过来；值相同的按收藏时间新到旧', () => {
    expect(ids(trackRows(rows, '', DEFAULT_SORT, collator))).toEqual(['2', '3', '1']);
    expect(ids(trackRows(rows, '', { field: 'added', descending: false }, collator))).toEqual([
      '1',
      '3',
      '2',
    ]);
    const same = [entry('a', 1, { title: '同名' }), entry('b', 5, { title: '同名' })];
    expect(ids(trackRows(same, '', { field: 'title', descending: false }, collator))).toEqual([
      'b',
      'a',
    ]);
  });

  it('按标题、时长排；没有时长的排在升序的最前', () => {
    expect(ids(trackRows(rows, '', { field: 'title', descending: false }, collator))).toEqual([
      '2',
      '1',
      '3',
    ]);
    expect(ids(trackRows(rows, '', { field: 'duration', descending: false }, collator))).toEqual([
      '2',
      '3',
      '1',
    ]);
    expect(ids(trackRows(rows, '', { field: 'duration', descending: true }, collator))).toEqual([
      '1',
      '3',
      '2',
    ]);
  });

  it('按平台排：同一平台的排在一起，平台内按收藏时间新到旧', () => {
    const mixed = [
      entry('1', 100),
      entry('2', 400, { ref: { platform: 'bl', id: '2' } }),
      entry('3', 300),
    ];
    expect(ids(trackRows(mixed, '', { field: 'platform', descending: false }, collator))).toEqual([
      '3',
      '1',
      '2',
    ]);
  });

  it('查找：不分大小写，每个词都要出现；标题、别名、署名及其别名、专辑名都算', () => {
    const named = [
      entry('1', 3, {
        title: '夜に駆ける',
        aliases: ['向夜晚奔去'],
        artists: [{ ref: null, name: 'YOASOBI', aliases: ['夜游', 'ヨアソビ'] }],
        album: { ref: null, title: 'THE BOOK' },
      }),
      entry('2', 2, {
        title: '十年',
        artists: [{ ref: null, name: '陈奕迅', aliases: ['Eason Chan'] }],
      }),
    ];
    const found = (query: string) => ids(trackRows(named, query, DEFAULT_SORT, collator));
    expect(found('向夜晚')).toEqual(['1']);
    expect(found('EASON chan')).toEqual(['2']);
    expect(found('yoasobi book')).toEqual(['1']);
    expect(found('yoasobi 十年')).toEqual([]);
    expect(found('  ')).toEqual(['1', '2']);
    expect(trackText(named[0]!.item)).toContain('ヨアソビ');
    expect(queryWords(' A  b ')).toEqual(['a', 'b']);
  });

  it('封面墙：按名称或收藏时间排，艺人的别名也能查到', () => {
    const artists = [
      { kind: 'artist' as const, item: musicArtist('1', { name: 'Zed' }), addedAt: 1 },
      {
        kind: 'artist' as const,
        item: musicArtist('2', { name: 'Alpha', aliases: ['阿尔法'] }),
        addedAt: 2,
      },
    ];
    const names = (list: readonly { item: { name: string } }[]) => list.map((row) => row.item.name);
    const byName = { field: 'name', descending: false } as const;
    expect(names(wallRows(artists, '', byName, collator, artistText, (a) => a.name))).toEqual([
      'Alpha',
      'Zed',
    ]);
    expect(names(wallRows(artists, '', DEFAULT_SORT, collator, artistText, (a) => a.name))).toEqual(
      ['Alpha', 'Zed'],
    );
    expect(
      names(wallRows(artists, '阿尔', DEFAULT_SORT, collator, artistText, (a) => a.name)),
    ).toEqual(['Alpha']);
    const album = musicAlbum('9', { aliases: ['不告诉任何人'] });
    expect(albumText(album)).toContain('Nujabes');
    expect(albumText(album)).toContain('不告诉任何人');
  });

  it('平台不给收藏时间时，按平台列出的次序当作新到旧，升序反过来', () => {
    const artists = ['C', 'A', 'B'].map((name, index) => ({
      kind: 'artist' as const,
      item: musicArtist(String(index), { name }),
      addedAt: null,
    }));
    const names = (list: readonly { item: { name: string } }[]) => list.map((row) => row.item.name);
    const wall = (descending: boolean) =>
      names(
        wallRows(artists, '', { field: 'added', descending }, collator, artistText, (a) => a.name),
      );
    expect(wall(true)).toEqual(['C', 'A', 'B']);
    expect(wall(false)).toEqual(['B', 'A', 'C']);
  });
});

describe('收藏夹视图里视频的查找与排序', () => {
  const videos = [
    musicTrack('1', { title: '第一个', playCount: 500, releaseDate: '2024-05-01' }),
    musicTrack('2', { title: '第二个', artists: [{ ref: null, name: '某 UP 主' }] }),
    musicTrack('3', { title: '第三个', playCount: 9000, releaseDate: '2025-01-20' }),
  ];
  const order = (field: 'order' | 'plays' | 'published', descending: boolean) =>
    videoRows(videos, '', { field, descending }, collator).map((track) => track.ref.id);

  it('按播放次数、发布时间排；缺这一项的排在升序的最前，本来的顺序是缺省', () => {
    expect(order('order', false)).toEqual(['1', '2', '3']);
    expect(order('plays', true)).toEqual(['3', '1', '2']);
    expect(order('plays', false)).toEqual(['2', '1', '3']);
    expect(order('published', true)).toEqual(['3', '1', '2']);
  });

  it('查找按标题与 UP 主，不分大小写', () => {
    const found = (query: string) =>
      videoRows(videos, query, { field: 'order', descending: false }, collator).map(
        (track) => track.ref.id,
      );
    expect(found('第三')).toEqual(['3']);
    expect(found('up 主')).toEqual(['2']);
  });
});

describe('本页取消过收藏的条目留在页里', () => {
  const a = entry('a', 300);
  const b = entry('b', 200);
  const c = entry('c', 100);
  const shown = (live: readonly FavoriteEntry<'track'>[], kept: ReadonlyMap<string, typeof a>) =>
    ids(trackRows(withKept(live, kept).rows, '', DEFAULT_SORT, collator));

  it('不见了的留下来、按原来的收藏时间排，页面据此知道哪几行已经不在收藏里', () => {
    const kept = keepRemoved([a, b, c], [a, c], new Map());
    expect([...kept.keys()]).toEqual(['b']);
    const { rows, removed } = withKept([a, c], kept);
    expect(shown([a, c], kept)).toEqual(['a', 'b', 'c']);
    expect(rows).toHaveLength(3);
    expect([...removed]).toEqual(['b']);
  });

  it('收回来的用留着的那份：收藏时间变新了行也不跳到最前，也不再算已取消', () => {
    const kept = keepRemoved([a, b, c], [a, c], new Map());
    const again = entry('b', 999);
    const { removed } = withKept([again, a, c], kept);
    expect(shown([again, a, c], kept)).toEqual(['a', 'b', 'c']);
    expect(removed.size).toBe(0);
    // 再取消一次：留的仍是第一次的那份，没有换成新的
    expect(keepRemoved([again, a, c], [a, c], kept)).toBe(kept);
  });

  it('没有取消过就原样交还此刻的条目', () => {
    const live = [a, b];
    expect(keepRemoved(live, live, new Map()).size).toBe(0);
    expect(withKept(live, new Map()).rows).toBe(live);
  });
});

it('几类条目按添加时间合成一列，没有时间的排在最后、保持原来的次序', () => {
  const row = (item: string, addedAt: number | null) => ({ item, addedAt });
  expect(
    recentlyAdded([row('a', 1), row('b', null), row('c', 5)], [row('d', 3), row('e', null)]),
  ).toEqual(['c', 'd', 'a', 'b', 'e']);
});
