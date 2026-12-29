import { expect, it } from 'vitest';
import {
  historyDayLabel,
  historyItems,
  searchHistory,
} from '../../../../../src/playback/queue/review/historyItems.ts';
import { onlineKey } from '../../../../../src/playback/onlineTracks.ts';
import { onlineAddress } from '../../../../../src/server/onlineAddress.ts';
import { musicTrack } from '../../../../fixtures/music.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';

const NOW = new Date(2026, 11, 25, 0, 30).getTime();
const row = (key: string, at: Date) => ({
  key,
  at: at.getTime(),
  track: makeTrack({ title: key }),
});

it('按本地的日子分段，每段前面一格标题，曲目的序号连着数', () => {
  const items = historyItems([
    row('甲', new Date(2026, 11, 25, 0, 10)),
    row('乙', new Date(2026, 11, 24, 23, 50)),
    row('丙', new Date(2026, 11, 24, 8, 0)),
  ]);
  expect(
    items.map((item) => (item.kind === 'day' ? '标题' : `${item.index}${item.row.key}`)),
  ).toEqual(['标题', '0甲', '标题', '1乙', '2丙']);
  expect(historyItems([])).toEqual([]);
});

it('标题写今天、昨天，更早写日期，不是今年的带年份；时钟往回拨过的算今天', () => {
  const label = (date: Date) => historyDayLabel(date.getTime(), NOW, 'zh-CN');
  expect(label(new Date(2026, 11, 25, 0, 1))).toBe('今天');
  expect(label(new Date(2026, 11, 26, 9, 0))).toBe('今天');
  expect(label(new Date(2026, 11, 24, 0, 0))).toBe('昨天');
  expect(label(new Date(2026, 11, 23, 23, 59))).toBe('12月23日');
  expect(label(new Date(2025, 11, 31, 12, 0))).toBe('2025年12月31日');
});

it('查找看曲名、艺人与专辑，几个词都要出现；不分大小写与全角半角，在线曲目按展示信息', () => {
  const ref = { platform: 'wy', id: '1' } as const;
  const at = NOW;
  const rows = [
    {
      key: '甲',
      at,
      track: makeTrack({ title: 'Feather', artist: 'Nujabes', album: 'Modal Soul' }),
    },
    { key: '乙', at, track: makeTrack({ title: 'ＬＵＶ', artist: 'Nujabes', album: 'Luv(sic)' }) },
    {
      key: '丙',
      at,
      track: makeTrack({ title: '', artist: '', path: 'file://E:/Music/夜晚.flac', album: '' }),
    },
    {
      key: '丁',
      at,
      track: makeTrack({ title: '地址', path: onlineAddress(1, ref, '320k') ?? '' }),
    },
  ];
  const online = new Map([[onlineKey(ref), musicTrack('1', { ref, title: '晴天', artists: [] })]]);
  const find = (query: string) => searchHistory(rows, query, online, 'zh-CN').map((row) => row.key);
  expect(find('nujabes')).toEqual(['甲', '乙']);
  expect(find('luv')).toEqual(['乙']);
  expect(find('modal  FEATHER')).toEqual(['甲']);
  expect(find('feather luv')).toEqual([]);
  expect(find('夜晚')).toEqual(['丙']);
  expect(find('晴天')).toEqual(['丁']);
  expect(find('地址')).toEqual([]);
  expect(searchHistory(rows, '  ', online, 'zh-CN')).toBe(rows);
});
