import { describe, expect, it } from 'vitest';
import { extraAlbums, findArtist } from '../../../../src/library/online/artistElsewhere.ts';
import type { MusicAlbum, MusicTrack } from '../../../../src/server/musicObjects.ts';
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

/** 按专辑标题给两边的曲名，可以带时长，毫秒；没带时不同的歌不一样长 */
type Songs = Readonly<Record<string, readonly (string | readonly [title: string, ms: number])[]>>;

/** `albums` 是那个平台上的专辑；`songs` 里没给的那张取不到曲目 */
function clientOf(albums: readonly MusicAlbum[], songs: Songs = {}) {
  const lengths = new Map<string, number>();
  const lengthOf = (title: string) => {
    const length = lengths.get(title) ?? 100_000 + lengths.size * 10_000;
    lengths.set(title, length);
    return length;
  };
  return searchClient(() => [], {
    '/music/artist-albums': () => pageOf(albums),
    '/music/list': ({ kind, ref }) =>
      kind === 'artist'
        ? { ...pageOf([]), owner: musicArtist('them', { ref: THEM }) }
        : songs[ref.id] && {
            ...pageOf(
              songs[ref.id]!.map((song) => {
                const [title, durationMs] =
                  typeof song === 'string' ? [song, lengthOf(song)] : song;
                return musicTrack(title, {
                  title,
                  durationMs,
                  ref: { platform: ref.platform, id: title },
                });
              }),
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
    songs?: Songs,
    tracks: readonly MusicTrack[] = [],
  ) => {
    const artist = musicArtist('them', { ref: THEM, name: '凋叶棕' });
    const known = { name: 'RD-Sounds', tracks };
    const albums = await extraAlbums(clientOf(others, songs), mine, known, artist, signal);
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

  it.each([
    [
      '双语标题',
      '原神-闪耀的群星6 The Stellar Moments Vol. 6',
      '原神 - 闪耀的群星6 (游戏原声音乐)',
    ],
    ['原声的几种叫法', '沙中之火OST', '沙中之火 (Original Soundtrack)'],
    ['标题带艺人名', '2000台北万人演唱会', 'RD-Sounds 2000台北万人演唱会'],
    ['主题曲说明', '为爱追寻', '为爱追寻 (《梦幻西游》3D版手游追梦主题曲) - Single'],
    ['收在几首主打歌的单曲里', 'I beg you', 'I beg you / 花びらたちのマーチ / Sailing - EP'],
  ])('写法不同的同一张不补：%s', async (_, title, mine) => {
    const other = theirs(title, '2026-01-16', { trackCount: 1 });
    await expect(extra([own(mine, '2023-05-01')], [other])).resolves.toEqual([]);
  });

  it('只差分卷、上下篇的是另一张', async () => {
    const mine = [own('行于命途Vol.5', '2025-01-03'), own('神说要有笑(上篇)', '2025-03-20')];
    const others = ['行于命途6 Experience the Paths Vol.6', '神说要有笑（下篇）'];
    await expect(
      extra(
        mine,
        others.map((title) => theirs(title, '2026-08-09')),
      ),
    ).resolves.toEqual(others);
  });

  it('一个标题包含另一个的，曲数相同、发行日相近才算同一张', async () => {
    const mine = [own('映忆流歌', '2026-11-17', { trackCount: 9 })];
    const other = (trackCount: number) => theirs('崩坏3-映忆流歌', '2026-10-14', { trackCount });
    const songs = { 映忆流歌: ['一', '二'], '崩坏3-映忆流歌': ['三', '四'] };
    await expect(extra(mine, [other(9)], songs)).resolves.toEqual([]);
    await expect(extra(mine, [other(3)], songs)).resolves.toEqual(['崩坏3-映忆流歌']);
  });

  it('专辑名单里没有、热门歌曲里有的算已有：那首歌所在的专辑，以及它的单曲', async () => {
    const hot = musicTrack('1', { title: '宜', album: { ref: null, title: '春 - EP' } });
    const others = ['春', '宜', '心魔'].map((title) =>
      theirs(title, '2026-04-17', { kind: 'single', trackCount: null }),
    );
    await expect(extra([], others, {}, [hot])).resolves.toEqual(['心魔']);
  });

  it('署名没有 ID 时按名字认参与的；四人以上的合辑不补', async () => {
    const by = (...names: string[]) => names.map((name) => ({ ref: null, name }));
    const others = [
      theirs('宜', '2026-04-17', { artists: by('铁痕电台', '凋叶棕') }),
      theirs('改', '2026-04-17', { artists: by('凋叶棕', 'めらみぽっぷ') }),
      theirs('群星原声带', '2026-04-17', { artists: by('凋叶棕', '甲', '乙', '丙') }),
    ];
    await expect(extra([], others)).resolves.toEqual(['改']);
  });

  it('曲名写法不同时比时长：曲数相同、每首一样长是同一张', async () => {
    const mine = [own('REVIVER', '2025-03-02')];
    const others = [theirs('リヴァイバー', '2025-03-02')];
    const songs: Songs = {
      REVIVER: [['Reviver', 200_000]],
      リヴァイバー: [['リヴァイバー', 200_900]],
    };
    await expect(extra(mine, others, songs)).resolves.toEqual([]);
  });

  it('标题是译名的比曲目：那边把同一张列了两遍、不知道曲数时也比', async () => {
    const mine = [own('Like a Star - Single', '2014-07-11', { trackCount: 1 })];
    const others = ['Like A Star', '별처럼', '두근두근'].map((title) =>
      theirs(title, '2014-07-11', { kind: 'single', trackCount: null }),
    );
    const songs: Songs = {
      'Like a Star - Single': [['Like a Star', 254_000]],
      별처럼: [['별처럼', 254_400]],
      두근두근: [['두근두근', 194_000]],
    };
    await expect(extra(mine, others, songs)).resolves.toEqual(['두근두근']);
  });

  it('曲名全是译名时按次序比时长，差一两首的仍是同一张；发行日可以差一周', async () => {
    const mine = [own('A Flower Bookmark', '2014-05-16', { trackCount: 3 })];
    const other = theirs('꽃갈피', '2014-05-23', { trackCount: 4 });
    const titled = (title: string, ...lengths: number[]) =>
      lengths.map((seconds, at) => [`${title} ${at}`, seconds * 1000] as const);
    const songs = (...lengths: number[]): Songs => ({
      'A Flower Bookmark': titled('Flower', 214, 180, 234),
      꽃갈피: titled('꽃', ...lengths),
    });
    await expect(extra(mine, [other], songs(215, 181, 235, 200))).resolves.toEqual([]);
    await expect(extra(mine, [other], songs(235, 181, 215, 200))).resolves.toEqual(['꽃갈피']);
  });

  it('标题是译名、曲数相同又有四首以上的，不用比曲目；伴奏版是另一张', async () => {
    const mine = [own('Encore', '2016-12-28', { trackCount: 32 })];
    const others = ['アンコール', 'アンコール (Instrumental)'].map((title) =>
      theirs(title, '2016-12-28', { trackCount: 32 }),
    );
    const songs: Songs = { Encore: ['a', 'b'], 'アンコール (Instrumental)': ['c', 'd'] };
    await expect(extra(mine, others, songs)).resolves.toEqual(['アンコール (Instrumental)']);
  });

  it('日文标题可能是中文标题的原名，要比曲目；同一天的两首中文歌不用比', async () => {
    const mine = [own('铃芽之旅', '2022-11-11'), own('小棋童', '2016-04-16')];
    const others = [theirs('すずめの戸締まり', '2022-11-11'), theirs('小幸运', '2016-04-16')];
    const list = [['一', 100_000] as const, ['二', 130_000] as const, ['三', 160_000] as const];
    const songs: Songs = { 铃芽之旅: list, すずめの戸締まり: list };
    await expect(extra(mine, others, songs)).resolves.toEqual(['小幸运']);
  });

  it('曲目取不到就拿不准，不补；发行日差得远的不用比', async () => {
    const mine = [own('ファンタジア', '2019-08-12')];
    const others = [theirs('眇', '2019-08-12'), theirs('奏', '2019-05-05')];
    await expect(extra(mine, others)).resolves.toEqual(['奏']);
  });
});
