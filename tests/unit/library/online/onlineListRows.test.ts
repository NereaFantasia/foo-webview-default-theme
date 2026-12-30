import { describe, expect, it } from 'vitest';
import {
  allInstrumental,
  commonQuality,
  discCountOf,
  discGroups,
  discPositions,
  onlineListRows,
  onlineSort,
  onlineSortFields,
  totalSeconds,
} from '../../../../src/library/online/onlineListRows.ts';
import type { MusicQuality, MusicTrack } from '../../../../src/server/musicObjects.ts';
import { musicTrack } from '../../../fixtures/music.ts';

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function track(
  id: string,
  title: string,
  extra: {
    readonly artist?: string;
    readonly album?: string;
    readonly durationMs?: number | null;
    readonly qualities?: readonly MusicQuality[];
  } = {},
): MusicTrack {
  return musicTrack(id, {
    title,
    artists: [{ ref: null, name: extra.artist ?? 'Nujabes' }],
    album: extra.album ? { ref: null, title: extra.album } : null,
    durationMs: extra.durationMs === undefined ? 200_000 : extra.durationMs,
    qualities: extra.qualities ?? ['128k'],
  });
}

const ids = (tracks: readonly MusicTrack[]) => tracks.map((item) => item.ref.id);

describe('在线列表页的曲目行', () => {
  const tracks = [
    track('1', 'Feather', {
      album: 'Modal Soul',
      durationMs: 295_000,
      qualities: ['128k', 'flac'],
    }),
    track('2', 'aruarian dance', { album: 'Samurai Champloo', durationMs: null }),
    track('3', 'Battlecry', { artist: 'Shing02', album: 'Samurai Champloo', durationMs: 232_000 }),
    track('4', 'Feather', { album: 'Modal Soul', durationMs: 295_000, qualities: ['320k'] }),
  ];

  it('缺省是列表顺序，按 # 降序就倒过来', () => {
    expect(ids(onlineListRows(tracks, '', null, collator))).toEqual(['1', '2', '3', '4']);
    expect(ids(onlineListRows(tracks, '', onlineSort('number', true), collator))).toEqual([
      '4',
      '3',
      '2',
      '1',
    ]);
  });

  it('查找不分大小写，每个词都要出现在标题、别名、艺人或专辑里', () => {
    expect(ids(onlineListRows(tracks, 'SAMURAI shing', null, collator))).toEqual(['3']);
    expect(ids(onlineListRows(tracks, '  modal  ', null, collator))).toEqual(['1', '4']);
    expect(onlineListRows(tracks, 'nothing', null, collator)).toEqual([]);
    const translated = {
      ...track('5', '桜流し'),
      subtitle: '樱花纷飞',
      aliases: ['樱花纷飞', 'Sakura'],
    };
    expect(ids(onlineListRows([...tracks, translated], '樱花 sakura', null, collator))).toEqual([
      '5',
    ]);
  });

  it('按标题排时值相同的保持列表顺序，降序也不颠倒', () => {
    const ascending = onlineListRows(tracks, '', { column: 'title', descending: false }, collator);
    expect(ids(ascending)).toEqual(['2', '3', '1', '4']);
    const descending = onlineListRows(tracks, '', { column: 'title', descending: true }, collator);
    expect(ids(descending)).toEqual(['1', '4', '3', '2']);
  });

  it('按时长、音质排时，缺值的排在升序最前', () => {
    const byDuration = onlineListRows(tracks, '', onlineSort('duration', false), collator);
    expect(ids(byDuration)).toEqual(['2', '3', '1', '4']);
    const byQuality = onlineListRows(tracks, '', onlineSort('quality', true), collator);
    expect(ids(byQuality)).toEqual(['1', '4', '2', '3']);
  });

  it('只排给定的曲目，不改原数组', () => {
    const before = [...tracks];
    onlineListRows(tracks, '', onlineSort('artist', true), collator);
    expect(tracks).toEqual(before);
  });
});

describe('专辑各首共同的音质', () => {
  const lossless = track('1', 'A', { qualities: ['128k', 'flac'] });

  it('最高一档都相同时答它', () => {
    const other = track('2', 'B', { qualities: ['320k', 'flac'] });
    expect(commonQuality([lossless, other])).toBe('flac');
  });

  it('有一首不同、有一首没列音质，或还没有曲目时答 null', () => {
    expect(commonQuality([lossless, track('2', 'B', { qualities: ['320k'] })])).toBeNull();
    expect(commonQuality([lossless, track('2', 'B', { qualities: [] })])).toBeNull();
    expect(commonQuality([])).toBeNull();
  });
});

describe('整张是不是纯音乐', () => {
  it('每一首都标了才算；混着人声曲目或还没有曲目时不算', () => {
    const quiet = musicTrack('1', { instrumental: true });
    expect(allInstrumental([quiet, musicTrack('2', { instrumental: true })])).toBe(true);
    expect(allInstrumental([quiet, musicTrack('2')])).toBe(false);
    expect(allInstrumental([])).toBe(false);
  });
});

describe('专辑的总时长', () => {
  it('各首之和，有一首时长不明或还没有曲目时答 null', () => {
    const known = track('1', 'A', { durationMs: 200_000 });
    expect(totalSeconds([known, track('2', 'B', { durationMs: 100_500 })])).toBe(300.5);
    expect(totalSeconds([known, track('2', 'B', { durationMs: null })])).toBeNull();
    expect(totalSeconds([])).toBeNull();
  });
});

describe('在线列表页的排序', () => {
  it('字段跟着列走：专辑没有专辑列，都不含封面与 ⋯', () => {
    expect(onlineSortFields('album')).toEqual(['number', 'title', 'artist', 'quality', 'duration']);
    expect(onlineSortFields('list')).toEqual([
      'number',
      'title',
      'artist',
      'album',
      'quality',
      'duration',
    ]);
  });
});

describe('多碟专辑', () => {
  const tracks = [
    musicTrack('a', { disc: 1 }),
    musicTrack('b', { disc: 1 }),
    musicTrack('c', { disc: 2 }),
    musicTrack('d', { disc: 2 }),
  ];

  it('每张碟的序号从 1 起，筛掉几首后不变', () => {
    expect([...discPositions(tracks).values()]).toEqual([1, 2, 1, 2]);
    expect(discCountOf(tracks)).toBe(2);
  });

  it('按显示顺序分碟，倒序时后一张碟在前', () => {
    const groups = [...discGroups([...tracks].reverse())];
    expect(groups.map(([disc, group]) => [disc, ids(group)])).toEqual([
      [2, ['d', 'c']],
      [1, ['b', 'a']],
    ]);
  });

  it('不报碟号的平台算一张碟，序号就是列表里的位置', () => {
    const plain = [musicTrack('a'), musicTrack('b')];
    expect(discCountOf(plain)).toBe(1);
    expect([...discPositions(plain).values()]).toEqual([1, 2]);
  });
});
