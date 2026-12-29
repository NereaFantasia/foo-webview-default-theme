import { describe, expect, it } from 'vitest';
import {
  createAppleSource,
  type AppleLyricsAccess,
} from '../../../../src/lyrics/online/appleLyrics.ts';
import type { AppleSongLookup } from '../../../../src/lyrics/online/appleTrack.ts';
import { createLyricsSources } from '../../../../src/lyrics/online/lyricsOnline.ts';
import type { LyricsQuery } from '../../../../src/lyrics/online/lyricsSource.ts';
import { installLyricsHttp } from '../../../fixtures/lyricsHttp.ts';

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
  lyrics: 'synced',
  ...more,
});

function apple(
  songs: (input: AppleSongLookup) => unknown,
  more: Partial<AppleLyricsAccess> = {},
): { access: AppleLyricsAccess; asked: AppleSongLookup[] } {
  const asked: AppleSongLookup[] = [];
  return {
    asked,
    access: {
      allowed: () => true,
      storefront: () => 'cn',
      songs: async (input) => {
        asked.push(input);
        return songs(input);
      },
      lyrics: () => Promise.resolve(null),
      ...more,
    },
  };
}

describe('Apple Music 歌词来源', () => {
  it('在账号的地区里找，原名对不上再按英文查；没有歌词的不列', async () => {
    const { access, asked } = apple(({ language }) => ({
      items: language
        ? [song('11', 'Haruyokoi', 'Ayumi Hamasaki')]
        : [song('11', '春よ、来い', '浜崎あゆみ'), song('12', '春', '別人', { lyrics: 'none' })],
    }));
    const found = await createAppleSource(access).search(query);
    expect(found === 'failed' ? found : found.map(({ ref, title }) => [ref, title])).toEqual([
      ['11', '春よ、来い'],
      ['11', 'Haruyokoi'],
    ]);
    expect(asked).toEqual([
      { kind: 'songs', storefront: 'cn', query: 'Haruyokoi Ayumi Hamasaki' },
      { kind: 'songs', storefront: 'cn', language: 'en', query: 'Haruyokoi Ayumi Hamasaki' },
    ]);
  });

  it('手动搜索用原始关键词，有结果就不再查英文', async () => {
    const { access, asked } = apple(() => ({ items: [song('1', '别的歌', '别人')] }));
    const found = await createAppleSource(access).search({ ...query, keywords: '春' });
    expect(found).toHaveLength(1);
    expect(asked).toEqual([{ kind: 'songs', storefront: 'cn', query: '春' }]);
  });

  it('没有可用的账号时不发请求；查询失败答失败', async () => {
    const signedOut = apple(() => ({ items: [] }), { storefront: () => null });
    expect(await createAppleSource(signedOut.access).search(query)).toEqual([]);
    expect(signedOut.asked).toEqual([]);
    const offline = apple(() => Promise.reject(new Error('断网')));
    expect(await createAppleSource(offline.access).search(query)).toBe('failed');
  });

  it('区分没有歌词、取词失败与读不出', async () => {
    const candidate = { source: 'apple', ref: '11', title: '', artists: [], album: '' } as const;
    const fetched = (lyrics: AppleLyricsAccess['lyrics']) =>
      createAppleSource(apple(() => null, { lyrics }).access).fetch({
        ...candidate,
        durationMs: 0,
      });
    expect(await fetched(() => Promise.resolve(null))).toBe('missing');
    expect(await fetched(() => Promise.reject(new Error('断网')))).toBe('failed');
    expect(await fetched(() => Promise.resolve(' '))).toBe('failed');
    expect(await fetched(() => Promise.resolve('[00:01.00]春よ'))).toMatchObject({
      kind: 'synced',
    });
  });

  it('没有选这个来源时，AMLL 按名字找不到也不向 Apple 查', async () => {
    const http = installLyricsHttp({
      'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/metadata/raw-lyrics-index.jsonl':
        {
          body: JSON.stringify({
            metadata: [
              ['musicName', ['春よ、来い']],
              ['artists', ['浜崎あゆみ']],
              ['appleMusicId', ['11']],
            ],
            rawLyricFile: '1.ttml',
          }),
        },
    });
    const songs = () => ({ items: [song('11', 'Haruyokoi', 'Ayumi Hamasaki')] });
    const search = async (allowed: boolean) => {
      const { access, asked } = apple(songs, { allowed: () => allowed });
      const source = createLyricsSources(http.host, access).find(({ id }) => id === 'ttmlDb');
      return { found: await source?.search(query), asked: asked.length };
    };
    expect(await search(false)).toEqual({ found: [], asked: 0 });
    expect(await search(true)).toMatchObject({ found: [{ ref: '1.ttml' }], asked: 1 });
    expect(createLyricsSources(http.host).map(({ id }) => id)).not.toContain('apple');
  });
});
