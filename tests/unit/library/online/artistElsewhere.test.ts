import { describe, expect, it } from 'vitest';
import { extraAlbums, findArtist } from '../../../../src/library/online/artistElsewhere.ts';
import type { MusicAlbum } from '../../../../src/server/musicObjects.ts';
import { pageOf, searchClient } from '../../../fixtures/elsewhere.ts';
import { musicAlbum, musicArtist, musicTrack } from '../../../fixtures/music.ts';

const ME = { platform: 'am', id: 'me' } as const;
const THEM = { platform: 'wy', id: 'them' } as const;
const signal = new AbortController().signal;

const own = (title: string, releaseDate: string, patch: Partial<MusicAlbum> = {}) =>
  musicAlbum(title, {
    title,
    releaseDate,
    ref: { platform: 'am', id: title },
    artists: [{ ref: ME, name: 'RD-Sounds' }],
    ...patch,
  });
const theirs = (title: string, releaseDate: string, patch: Partial<MusicAlbum> = {}) =>
  own(title, releaseDate, {
    ref: { platform: 'wy', id: title },
    artists: [{ ref: THEM, name: '凋叶棕' }],
    ...patch,
  });

/** `albums` 是那个平台上的专辑，`songs` 按专辑标题给两边的曲名；没给的那张取不到曲目 */
function clientOf(albums: readonly MusicAlbum[], songs: Readonly<Record<string, string[]>> = {}) {
  return searchClient(() => [], {
    '/music/artist-albums': () => pageOf(albums),
    '/music/list': ({ kind, ref }) =>
      kind === 'artist'
        ? { ...pageOf([]), owner: musicArtist('them', { ref: THEM }) }
        : songs[ref.id] && {
            ...pageOf(
              songs[ref.id]!.map((title) =>
                musicTrack(title, { title, ref: { platform: ref.platform, id: title } }),
              ),
            ),
            owner: musicAlbum(ref.id, { ref }),
          },
  }).client;
}

/** 那个平台上叫 RD-Sounds 的是凋叶棕 */
const artists = async (name: string) =>
  name === 'RD-Sounds' ? [musicArtist('them', { ref: THEM, name: '凋叶棕' })] : [];

describe('在别的平台上认同一位艺人', () => {
  const known = {
    name: 'RD-Sounds',
    tracks: [],
    albums: [own('On Seeking U - Single', '2026-02-28'), own('のぼり', '2022-08-21')],
  };

  it('名字与别名相同、有两张专辑对得上才认；专辑两边的署名写法不同也能认', async () => {
    const albums = [theirs('On Seeking U', '2026-02-28'), theirs('のぼり', '2022-08-21')];
    const found = await findArtist(clientOf(albums), artists, 'wy', known, signal);
    expect(found?.artist.ref).toEqual(THEM);
    await expect(
      findArtist(clientOf(albums.slice(0, 1)), artists, 'wy', known, signal),
    ).resolves.toBeNull();
  });

  it('本名查不到时用别名查，都查不到的不认', async () => {
    const other = { ...known, name: '别的名字' };
    const client = clientOf([theirs('On Seeking U', '2026-02-28'), theirs('のぼり', '2022-08-21')]);
    await expect(findArtist(client, artists, 'wy', other, signal)).resolves.toBeNull();
    const aliased = { ...other, aliases: ['RD-Sounds'] };
    await expect(findArtist(client, artists, 'wy', aliased, signal)).resolves.not.toBeNull();
  });
});

describe('别的平台多出的专辑', () => {
  const extra = async (
    mine: readonly MusicAlbum[],
    others: readonly MusicAlbum[],
    songs?: Readonly<Record<string, string[]>>,
  ) => {
    const artist = musicArtist('them', { ref: THEM, name: '凋叶棕' });
    const albums = await extraAlbums(clientOf(others, songs), mine, artist, signal);
    return albums.map((album) => album.title);
  };

  it('标题、别名对得上的不补；参与的专辑与黑胶版不补', async () => {
    const guest = [{ ref: { platform: 'wy', id: 'x' } as const, name: '东方LostWord' }];
    await expect(
      extra(
        [own('Susume', '2013-12-30'), own('Delta (Cover) - Single', '2020-10-10')],
        [
          theirs('薦', '2013-12-30', { aliases: ['Susume'] }),
          theirs('delta (Cover)', '2020-10-10'),
          theirs('sine nomine', '2026-04-28', { artists: guest }),
          theirs('化', '2026-08-16'),
          theirs('徒（黑胶版）', '2016-10-21'),
        ],
      ),
    ).resolves.toEqual(['化']);
  });

  it('标题不同、发行日相近的比曲目：一半以上相同是同一张的另一种写法，否则是另一张', async () => {
    const mine = [own('十一月的萧邦', '2005-11-01'), own('ファンタジア', '2019-08-12')];
    const others = [theirs('November', '2005-11-03'), theirs('眇', '2019-08-12')];
    await expect(
      extra(mine, others, {
        十一月的萧邦: ['夜曲', '蓝色风暴', '发如雪'],
        November: ['夜曲', '蓝色风暴', '黑色毛衣'],
        ファンタジア: ['一', '二'],
        眇: ['三', '四'],
      }),
    ).resolves.toEqual(['眇']);
  });

  it('曲目取不到就拿不准，不补；发行日差得远的不用比', async () => {
    const mine = [own('ファンタジア', '2019-08-12')];
    const others = [theirs('眇', '2019-08-12'), theirs('奏', '2019-05-05')];
    await expect(extra(mine, others)).resolves.toEqual(['奏']);
  });
});
