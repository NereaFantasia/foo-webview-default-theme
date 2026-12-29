import { describe, expect, it } from 'vitest';
import {
  findAppleTrackIds,
  type AppleSongLookup,
} from '../../../../src/lyrics/online/appleTrack.ts';
import type { LyricsQuery } from '../../../../src/lyrics/online/lyricsSource.ts';

const query: LyricsQuery = {
  title: 'Haruyokoi',
  artists: ['Ayumi Hamasaki'],
  album: '',
  albumArtists: [],
  durationMs: 290_000,
};

const song = (id: string, name: string, artist: string, more: object = {}) => ({
  id,
  name,
  artists: [{ id: '1', name: artist }],
  durationMs: 290_000,
  ...more,
});

function apple(answer: (input: AppleSongLookup) => unknown) {
  const asked: AppleSongLookup[] = [];
  return {
    asked,
    ask: (input: AppleSongLookup) => {
      asked.push(input);
      return Promise.resolve(answer(input));
    },
  };
}

describe('认出 Apple 曲目 ID', () => {
  it('国区的写法对不上时改查美区英文，并带上同一录音的其他发行', async () => {
    const { ask, asked } = apple(({ storefront, code }) => {
      if (code) return { items: [song('11', 'Haruyokoi', 'x'), song('12', 'Haruyokoi', 'x')] };
      return storefront === 'cn'
        ? { items: [song('11', '春よ、来い', '浜崎あゆみ')] }
        : { items: [song('11', 'Haruyokoi', 'Ayumi Hamasaki', { isrc: 'JPB600700001' })] };
    });
    expect(await findAppleTrackIds(ask, query)).toEqual(['11', '12']);
    expect(asked).toEqual([
      { kind: 'songs', storefront: 'cn', query: 'Haruyokoi Ayumi Hamasaki' },
      { kind: 'songs', storefront: 'us', language: 'en', query: 'Haruyokoi Ayumi Hamasaki' },
      { kind: 'songs', storefront: 'us', language: 'en', code: 'JPB600700001' },
    ]);
  });

  it.each([
    ['现场版', song('2', 'Haruyokoi (Live)', 'Ayumi Hamasaki', { durationMs: 341_000 })],
    ['同名的另一位艺人', song('3', 'Haruyokoi', 'Yumi Matsutoya', { durationMs: 270_000 })],
    ['缺少 ID', { name: 'Haruyokoi', artists: [{ name: 'Ayumi Hamasaki' }] }],
  ])('不把%s当成同一首', async (_name, item) => {
    const { ask } = apple(() => ({ items: [item] }));
    expect(await findAppleTrackIds(ask, query)).toEqual([]);
  });

  it('查询失败时拒绝，应答读不出时当作没有认出', async () => {
    await expect(findAppleTrackIds(() => Promise.reject(new Error('断网')), query)).rejects.toThrow(
      '断网',
    );
    expect(await findAppleTrackIds(apple(() => 'x').ask, query)).toEqual([]);
  });
});
