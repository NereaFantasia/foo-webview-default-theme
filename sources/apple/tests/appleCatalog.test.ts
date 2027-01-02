import { describe, expect, it } from 'vitest';
import { readMusicCategories, readMusicCategoryPage } from '../../../src/server/musicCategory.ts';
import { readMusicDiscover } from '../../../src/server/musicDiscover.ts';
import { MusicError } from '../../../src/server/musicError.ts';
import { mvTrackRef } from '../../../src/server/musicObjects.ts';
import { isPartial } from '../../../src/server/musicSource.ts';
import type { AppleAccount } from '../appleAccount.ts';
import type { AppleHost } from '../appleHost.ts';
import { createAppleCatalog } from '../appleCatalog.ts';

const signal = new AbortController().signal;

const ART = {
  url: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/{w}x{h}{c}.{f}',
  width: 1400,
  height: 1400,
};

const SONG_1 = {
  kind: 'songs',
  id: '535824738',
  name: '晴天',
  artistName: '周杰伦',
  artists: [{ id: '300117743', name: '周杰伦' }],
  albumName: '叶惠美',
  albumId: '535824731',
  genres: ['国语流行', '音乐', '国际流行'],
  releaseDate: '2003-07-31',
  durationMs: 269747,
  playable: true,
  image: ART,
};

const SONG_2 = {
  kind: 'songs',
  id: '535824736',
  name: '以父之名',
  artistName: '周杰伦',
  artists: [{ id: '300117743', name: '周杰伦' }],
  albumName: '叶惠美',
  albumId: '535824731',
  releaseDate: '2003-07-31',
  durationMs: 342000,
  playable: true,
  image: ART,
};

const ALBUM = {
  kind: 'albums',
  id: '535824731',
  name: '叶惠美',
  artistName: '周杰伦',
  artists: [{ id: '300117743', name: '周杰伦' }],
  releaseDate: '2003-07-31',
  trackCount: 11,
  image: ART,
};

const ARTIST = {
  kind: 'artists',
  id: '300117743',
  name: '周杰伦',
  image: ART,
};

const PLAYLIST = {
  kind: 'playlists',
  id: 'pl.d467987f72384448b2bebe52c0b212d6',
  name: '周杰伦代表作',
  curator: 'Apple Music 国语流行',
  modified: '2026-04-01T06:42:28Z',
  biography: { text: '代表作介绍', source: 'editorial' },
  image: ART,
};

function setup(
  onHost: (operation: string, input: Record<string, unknown>) => unknown,
  onAccount: (operation: string, input: Record<string, unknown>) => unknown = () => null,
) {
  const hostCalls: { operation: string; input: Record<string, unknown> }[] = [];
  const accountCalls: { operation: string; input: Record<string, unknown> }[] = [];
  const host: AppleHost = {
    call: (operation, input) => {
      const record = (input ?? {}) as Record<string, unknown>;
      hostCalls.push({ operation, input: record });
      return Promise.resolve(onHost(operation, record));
    },
    dispose: () => Promise.resolve(),
  };
  const signedOut = Promise.resolve({ state: 'signed-out' } as const);
  const account: AppleAccount = {
    call: (operation, input) => {
      const record = (input ?? {}) as Record<string, unknown>;
      accountCalls.push({ operation, input: record });
      return Promise.resolve(onAccount(operation, record));
    },
    ready: () => Promise.resolve(),
    sourceAccount: () => ({ nickname: '小明', vip: true }),
    account: () => Promise.resolve({ state: 'signed-in', profile: { storefront: 'cn' } }),
    loginStart: () => Promise.resolve({ status: 'invalid-credentials' } as const),
    login2FA: () => Promise.resolve({ status: 'session-expired' } as const),
    loginCancel: () => Promise.resolve({ cancelled: false }),
    logout: () => signedOut,
    deviceSlots: () => Promise.resolve({ total: 0, limit: 10, slots: [] }),
    removeDeviceSlot: () => Promise.resolve({ removed: true }),
  };
  return { catalog: createAppleCatalog(host, account), hostCalls, accountCalls };
}

describe('Apple 目录、列表与发现适配', () => {
  it('搜索专辑、艺人、歌单与 MV 并按 ID 去重', async () => {
    const { catalog, hostCalls } = setup((operation, input) => {
      if (operation !== 'search') return null;
      if (input.kind === 'albums') return { items: [ALBUM, ALBUM], nextOffset: null };
      if (input.kind === 'artists') return { items: [ARTIST], nextOffset: 20 };
      if (input.kind === 'playlists') return { items: [PLAYLIST], nextOffset: null };
      if (input.kind === 'music-videos')
        return {
          items: [{ kind: 'music-videos', id: '7', name: '以父之名', artistName: '周杰伦' }],
          nextOffset: null,
        };
      return { items: [], nextOffset: null };
    });

    const albums = await catalog.search(
      { platform: 'am', kind: 'album', query: '叶惠美', cursor: null },
      signal,
    );
    expect(albums.items).toEqual([
      {
        ref: { platform: 'am', id: '535824731' },
        title: '叶惠美',
        artists: [{ ref: { platform: 'am', id: '300117743' }, name: '周杰伦' }],
        artwork: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/600x600bb.jpg',
        releaseDate: '2003-07-31',
        trackCount: 11,
        kind: 'album',
      },
    ]);
    expect(albums.discardedCount).toBe(1);

    const artists = await catalog.search(
      { platform: 'am', kind: 'artist', query: '周杰伦', cursor: null },
      signal,
    );
    expect(artists).toMatchObject({
      nextCursor: '20',
      items: [{ ref: { platform: 'am', id: '300117743' }, name: '周杰伦' }],
    });

    const playlists = await catalog.search(
      { platform: 'am', kind: 'playlist', query: '周杰伦', cursor: null },
      signal,
    );
    expect(playlists.items[0]).toMatchObject({
      ref: { platform: 'am', id: PLAYLIST.id },
      title: '周杰伦代表作',
      kind: 'playlist',
      creator: { ref: null, name: 'Apple Music 国语流行' },
      description: '代表作介绍',
      revision: '2026-04-01T06:42:28Z',
    });
    const mvs = await catalog.search(
      { platform: 'am', kind: 'mv', query: '以父之名', cursor: null },
      signal,
    );
    expect(mvs.items).toMatchObject([
      { ref: mvTrackRef({ platform: 'am', id: '7' }), title: '以父之名' },
    ]);
    expect(hostCalls.map((call) => call.input.kind)).toEqual([
      'albums',
      'artists',
      'playlists',
      'music-videos',
    ]);
  });

  it('专辑与歌单带方形动态封面，两份里取与封面同画的；没有短片地址时省略', async () => {
    const poster = { ...ART, crop: 'cc' };
    const motions = {
      motionDetailTall: { video: 'https://mvod.itunes.apple.com/tall.m3u8', poster },
      motionDetailSquare: { video: 'https://mvod.itunes.apple.com/detail.m3u8', poster },
      motionSquareVideo1x1: { video: 'https://mvod.itunes.apple.com/square.m3u8', poster },
    };
    const shelves = { tracks: { items: [SONG_1], nextOffset: null } };
    const { catalog } = setup((operation, input) =>
      operation !== 'details'
        ? null
        : input.kind === 'albums'
          ? { ...ALBUM, motions, shelves }
          : { ...PLAYLIST, motions: { motionDetailSquare: { poster } }, shelves },
    );
    const album = await catalog.list(
      { kind: 'album', ref: { platform: 'am', id: ALBUM.id }, cursor: null },
      signal,
    );
    expect(album.owner).toMatchObject({
      motion: {
        video: 'https://mvod.itunes.apple.com/square.m3u8',
        frame: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/600x600cc.jpg',
      },
    });
    const playlist = await catalog.list(
      { kind: 'playlist', ref: { platform: 'am', id: PLAYLIST.id }, cursor: null },
      signal,
    );
    expect(playlist.owner).not.toHaveProperty('motion');
  });

  it('动态封面上沿有缺陷的，标出不播放的一截', async () => {
    const video =
      'https://mvod.itunes.apple.com/itunes-assets/HLSMusic221/v4/93/P1500249614_default.m3u8';
    const { catalog } = setup((operation) =>
      operation === 'details'
        ? {
            ...PLAYLIST,
            motions: { motionSquareVideo1x1: { video, poster: ART } },
            shelves: { tracks: { items: [SONG_1], nextOffset: null } },
          }
        : null,
    );
    const { owner } = await catalog.list(
      { kind: 'playlist', ref: { platform: 'am', id: PLAYLIST.id }, cursor: null },
      signal,
    );
    expect(owner).toMatchObject({ motion: { video, skipTop: 0.34 } });
  });

  it('专辑详情附带介绍、流派、版权行与相关专辑，去掉这张专辑自己与重复的；歌单带更新时间与海报，海报用动态图的首帧', async () => {
    const other = { ...ALBUM, id: '1', name: '叶惠美 (黑胶版)' };
    const shelf = (...items: unknown[]) => ({ items, nextOffset: null });
    const { catalog } = setup((operation, input) =>
      operation !== 'details'
        ? null
        : input.kind === 'albums'
          ? {
              ...ALBUM,
              genres: ['国语流行', '音乐'],
              copyright: '℗ 2003 JVR',
              label: '杰威尔音乐',
              traits: ['atmos', 'lossless'],
              master: true,
              popular: ['535824738'],
              biography: { text: '第一段\n\n第二段', summary: '一句话', source: 'editorial' },
              shelves: {
                tracks: shelf(SONG_1),
                'other-versions': shelf(ALBUM, other, other),
                'more-by-artist': shelf({ ...SONG_1 }, { ...ALBUM, id: '2' }),
                'appears-on': shelf(PLAYLIST, ALBUM),
                'related-videos': shelf(
                  { kind: 'music-videos', id: '7', name: '以父之名', artistName: '周杰伦' },
                  SONG_1,
                ),
              },
            }
          : {
              ...PLAYLIST,
              modified: '2026-12-25T08:20:37Z',
              poster: { ...ART, crop: 'sr' },
              motions: { motionTallVideo3x4: { video: 'https://a.test/tall.m3u8', poster: ART } },
              shelves: { tracks: shelf(SONG_1) },
            },
    );
    const album = await catalog.list(
      { kind: 'album', ref: { platform: 'am', id: ALBUM.id }, cursor: null },
      signal,
    );
    expect(album.about).toMatchObject({
      description: '第一段\n\n第二段',
      summary: '一句话',
      genre: '国语流行',
      copyright: '℗ 2003 JVR',
      label: '杰威尔音乐',
      editions: ['Dolby Atmos', 'Apple Digital Master'],
      popular: ['535824738'],
      similar: [],
    });
    expect(album.about?.versions.map((item) => item.ref.id)).toEqual(['1']);
    expect(album.about?.more.map((item) => item.ref.id)).toEqual(['2']);
    expect(album.about?.playlists.map((item) => item.ref.id)).toEqual([PLAYLIST.id]);
    expect(album.about?.videos).toMatchObject([
      { ref: mvTrackRef({ platform: 'am', id: '7' }), title: '以父之名' },
    ]);
    const playlist = await catalog.list(
      { kind: 'playlist', ref: { platform: 'am', id: PLAYLIST.id }, cursor: null },
      signal,
    );
    expect(playlist.owner).toMatchObject({
      updatedAt: Date.parse('2026-12-25T08:20:37Z'),
      poster: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/600x800bb.jpg',
      posterMotion: { video: 'https://a.test/tall.m3u8' },
    });
    expect(playlist.about).toBeUndefined();
  });

  it('专辑列表翻页取全曲目，并为缺专辑引用的曲目补齐专辑引用；首数不算排在专辑里的 MV', async () => {
    const { catalog } = setup((operation, input) => {
      if (operation === 'details' && input.kind === 'albums') {
        return {
          ...ALBUM,
          shelves: {
            tracks: {
              items: [
                { ...SONG_1, albumId: undefined, discNumber: 2 },
                { kind: 'music-videos', id: '7', name: '以父之名', artistName: '周杰伦' },
              ],
              nextOffset: 1,
            },
          },
        };
      }
      if (operation === 'shelf' && input.shelf === 'tracks') {
        return { items: [SONG_2], nextOffset: null };
      }
      return null;
    });
    const result = await catalog.list(
      { kind: 'album', ref: { platform: 'am', id: '535824731' }, cursor: null },
      signal,
    );
    expect(result.owner).toMatchObject({
      ref: { platform: 'am', id: '535824731' },
      title: '叶惠美',
      trackCount: 2,
    });
    expect(result.total).toBe(2);
    expect(result.items.map((item) => item.ref.id)).toEqual(['535824738', '535824736']);
    expect(result.items[0]?.disc).toBe(2);
    expect(result.items[0]?.album).toEqual({
      ref: { platform: 'am', id: '535824731' },
      title: '叶惠美',
    });
    expect(result.nextCursor).toBeNull();
  });

  it('目录歌单与媒体库自建歌单都支持按游标续页', async () => {
    const { catalog, hostCalls, accountCalls } = setup(
      (operation, input) => {
        if (operation === 'details' && input.kind === 'playlists') {
          return { ...PLAYLIST, shelves: { tracks: { items: [SONG_1], nextOffset: 1 } } };
        }
        if (operation === 'shelf' && input.kind === 'playlists') {
          return { items: [SONG_2], nextOffset: null };
        }
        return null;
      },
      (operation) => {
        if (operation === 'library-details') {
          return {
            kind: 'library-playlists',
            id: 'p.abc123',
            name: '自建歌单',
            editable: true,
            children: {
              items: [{ ...SONG_1, kind: 'library-songs', id: 'i.1', catalogId: '535824738' }],
              nextOffset: 1,
            },
          };
        }
        if (operation === 'library-shelf') {
          return {
            items: [{ ...SONG_2, kind: 'library-songs', id: 'i.2', catalogId: '535824736' }],
            nextOffset: null,
          };
        }
        return null;
      },
    );

    const p1 = await catalog.list(
      { kind: 'playlist', ref: { platform: 'am', id: PLAYLIST.id }, cursor: null },
      signal,
    );
    const p2 = await catalog.list(
      { kind: 'playlist', ref: { platform: 'am', id: PLAYLIST.id }, cursor: p1.nextCursor },
      signal,
    );
    expect(p1.items.map((t) => t.ref.id)).toEqual(['535824738']);
    expect(p2.items.map((t) => t.ref.id)).toEqual(['535824736']);
    // 续页直接复用第一页缓存的歌单元数据，不重复调用 details
    expect(hostCalls.map((c) => c.operation)).toEqual(['details', 'shelf']);

    const lib1 = await catalog.list(
      { kind: 'playlist', ref: { platform: 'am', id: 'p.abc123' }, cursor: null },
      signal,
    );
    const lib2 = await catalog.list(
      { kind: 'playlist', ref: { platform: 'am', id: 'p.abc123' }, cursor: lib1.nextCursor },
      signal,
    );
    expect(lib1.owner).toMatchObject({
      ref: { platform: 'am', id: 'p.abc123' },
      title: '自建歌单',
    });
    expect(lib1.items.map((t) => t.ref.id)).toEqual(['535824738']);
    expect(lib2.items.map((t) => t.ref.id)).toEqual(['535824736']);
    expect(accountCalls.map((c) => c.operation)).toEqual(['library-details', 'library-shelf']);
  });

  it('歌单封面沿用 Apple 指定的裁切方式与标题语言，不认识的写法按整图不裁', async () => {
    const image = (fields: object) => ({ ...ART, width: 4320, height: 1080, ...fields });
    const { catalog } = setup(() => ({
      items: [
        { ...PLAYLIST, id: 'pl.a', image: image({ crop: 'cc' }) },
        { ...PLAYLIST, id: 'pl.b', image: image({ crop: 'SC.DN02', cropLanguage: 'zh-Hans' }) },
        { ...PLAYLIST, id: 'pl.c', image: image({ crop: '../x', cropLanguage: 'a&b' }) },
      ],
      nextOffset: null,
    }));
    const found = await catalog.search(
      { platform: 'am', kind: 'playlist', query: '周杰伦', cursor: null },
      signal,
    );
    const base = 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg';
    expect(found.items.map((item) => item.cover)).toEqual([
      `${base}/600x600cc.jpg`,
      `${base}/600x600SC.DN02.jpg?l=zh-Hans`,
      `${base}/600x600bb.jpg`,
    ]);
  });

  it('多曲单曲与 EP 按标题末尾的标注归类，不按曲目数猜', async () => {
    const { catalog } = setup(() => ({
      items: [
        { ...ALBUM, id: '1', name: 'My Voice, My Life - Single', trackCount: 3, single: false },
        { ...ALBUM, id: '2', name: '是名王菲 - EP', trackCount: 8, single: false },
        { ...ALBUM, id: '3', name: '两首歌', trackCount: 2, single: false },
      ],
      nextOffset: null,
    }));
    const found = await catalog.search(
      { platform: 'am', kind: 'album', query: 'x', cursor: null },
      signal,
    );
    expect(found.items.map((item) => item.kind)).toEqual(['single', 'ep', null]);
  });

  it('艺人列表带头部宽幅图：有专用宽幅图用它，否则裁够大的艺人图，再小的不给', async () => {
    const art = (name: string, width: number) => ({
      url: `https://is1-ssl.mzstatic.com/image/thumb/${name}/{w}x{h}{c}.{f}`,
      width,
      height: width,
    });
    const hero = async (extra: object) => {
      const { catalog } = setup(() => ({ ...ARTIST, shelves: {}, ...extra }));
      const found = await catalog.list(
        { kind: 'artist', ref: { platform: 'am', id: '300117743' }, cursor: null },
        signal,
      );
      return found.owner && 'avatar' in found.owner ? found.owner.hero : null;
    };
    const banner = { centeredFullscreenBackground: art('wide', 4320) };
    expect(await hero({ image: art('face', 3000), artworks: banner })).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/wide/1600x900sr.jpg',
    );
    expect(await hero({ image: art('face', 2400), artworks: {} })).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/face/1600x900vf.jpg',
    );
    expect(await hero({ image: art('face', 963), artworks: {} })).toBeUndefined();
  });

  it('艺人热门曲目与艺人专辑按版块合并去重，并保留现场、合辑与单曲分类', async () => {
    const live = { ...ALBUM, id: '101', name: '无与伦比 Live', releaseDate: '2005-01-01' };
    const comp = { ...ALBUM, id: '102', name: '精选合辑', releaseDate: '2010-01-01' };
    const single = {
      ...ALBUM,
      id: '103',
      name: '说好不哭 - Single',
      trackCount: 1,
      single: true,
      releaseDate: '2019-09-16',
    };
    const { catalog } = setup((operation) => {
      if (operation === 'details') {
        return {
          ...ARTIST,
          shelves: {
            'top-songs': { items: [SONG_1], nextOffset: null },
            'live-albums': { items: [live], nextOffset: null },
            'compilation-albums': { items: [comp], nextOffset: null },
            'full-albums': { items: [live, ALBUM], nextOffset: null },
            singles: { items: [single], nextOffset: null },
          },
        };
      }
      return null;
    });

    const top = await catalog.list(
      { kind: 'artist', ref: { platform: 'am', id: '300117743' }, cursor: null },
      signal,
    );
    expect(top.owner).toMatchObject({ ref: { platform: 'am', id: '300117743' }, name: '周杰伦' });
    expect(top.items.map((t) => t.ref.id)).toEqual(['535824738']);

    const wall = await catalog.artistAlbums(
      { ref: { platform: 'am', id: '300117743' }, cursor: null },
      signal,
    );
    expect(wall.items.map((a) => [a.ref.id, a.kind, a.subType])).toEqual([
      ['103', 'single', undefined],
      ['102', 'compilation', undefined],
      ['101', 'album', 'live'],
      ['535824731', 'album', undefined],
    ]);
  });

  it('艺人专辑把每个版块翻到底再按发行日排；超过一页的用游标取下一页', async () => {
    const album = (at: number) => ({
      ...ALBUM,
      id: String(1000 + at),
      releaseDate: new Date(Date.UTC(2000, 0, 1 + at)).toISOString().slice(0, 10),
    });
    const singles = Array.from({ length: 205 }, (_, at) => album(at));
    const { catalog } = setup((operation, input) => {
      const from = operation === 'shelf' ? Number((input as { offset: number }).offset) : 0;
      const to = from + (operation === 'shelf' ? 100 : 10);
      const page = {
        items: singles.slice(from, to),
        nextOffset: to < singles.length ? to : null,
      };
      return operation === 'shelf' ? page : { ...ARTIST, shelves: { singles: page } };
    });
    const ref = { platform: 'am', id: '300117743' } as const;
    const first = await catalog.artistAlbums({ ref, cursor: null }, signal);
    expect(first).toMatchObject({ nextCursor: '200', total: 205 });
    const rest = await catalog.artistAlbums({ ref, cursor: first.nextCursor }, signal);
    expect(rest.nextCursor).toBeNull();
    expect([...first.items, ...rest.items].map(({ ref: { id } }) => id)).toEqual(
      singles.map(({ id }) => id).reverse(),
    );
  });

  it('公共推荐按各组的种类与先后认：新歌之后的两组专辑是新碟，其后的歌单是推荐歌单', async () => {
    const songs = (id: string) => ({ ...SONG_1, id });
    const album = (id: string) => ({ ...ALBUM, id });
    const { catalog, hostCalls } = setup((operation) =>
      operation === 'browse'
        ? {
            banners: [
              { label: '歌单已更新', image: { ...ART, crop: 'sr' }, item: PLAYLIST },
              { label: '新专辑', image: ART, item: ALBUM },
              { label: '缺图', image: null, item: album('9') },
            ],
            groups: [
              { title: '私房歌', kinds: ['albums'], items: [album('1')] },
              { title: '新歌精选', kinds: ['songs'], items: [songs('2'), songs('2'), {}] },
              { title: '本周新发行', kinds: ['albums'], items: [album('3')] },
              { title: '新近发布', kinds: ['albums'], items: [album('3'), album('4')] },
              { title: '歌单已更新', kinds: ['playlists'], items: [PLAYLIST] },
              { title: '节日', kinds: ['albums', 'playlists'], items: [album('5')] },
              { title: '正在流行', kinds: ['songs'], items: [songs('6')] },
              { title: '独家', kinds: ['albums'], items: [album('7')] },
              {
                title: '全新 MV',
                kinds: ['music-videos'],
                items: [{ ...SONG_1, kind: 'music-videos', id: '8' }],
              },
            ],
          }
        : null,
    );
    const area = 'all' as const;
    const [banners, tracks, albums, playlists, videos] = await Promise.all([
      catalog.discover('am', { kind: 'banners' }, signal),
      catalog.discover('am', { kind: 'new-tracks', area }, signal),
      catalog.discover('am', { kind: 'new-albums', area }, signal),
      catalog.discover('am', { kind: 'playlists' }, signal),
      catalog.discover('am', { kind: 'videos' }, signal),
    ]);
    expect(banners.map(({ label, target }) => [label, target.kind])).toEqual([
      ['歌单已更新', 'playlist'],
      ['新专辑', 'album'],
    ]);
    expect(banners[0]?.image).toMatch(/\/1080x608sr\.jpg$/);
    expect(tracks.map((track) => track.ref.id)).toEqual(['2']);
    expect(albums.map((item) => item.ref.id)).toEqual(['3', '4']);
    expect(playlists.map((item) => item.ref.id)).toEqual([PLAYLIST.id]);
    expect(videos.map((track) => track.ref.id)).toEqual(['mv_8']);
    expect(readMusicDiscover(banners, 'banners')).toEqual(banners);
    expect(hostCalls.filter((call) => call.operation === 'browse')).toHaveLength(1);
  });

  it('类别表按平台次序列出；类别页的歌曲组与混排组分开，只有 MV 或艺人的组与没有标题的组不出', async () => {
    const station = { kind: 'stations', id: 'ra.985484166', name: '国语流行电台', image: ART };
    const mv = { ...SONG_1, kind: 'music-videos', id: '8' };
    const { catalog, hostCalls } = setup((operation) =>
      operation === 'categories'
        ? [
            { id: '1019400042', name: '国语流行', image: { ...ART, crop: 'sr' } },
            { id: '1558256251', name: '减压', image: null },
            { id: 'pl.x', name: '不是类别', image: ART },
          ]
        : {
            banners: [
              { label: '新专辑', image: { ...ART, crop: 'sr' }, item: ALBUM },
              { label: '电台', image: ART, item: station },
            ],
            groups: [
              { title: '歌单', kinds: ['playlists'], items: [PLAYLIST, PLAYLIST, ALBUM, station] },
              { title: '视频', kinds: ['music-videos'], items: [mv] },
              { title: '', kinds: ['albums'], items: [ALBUM] },
              { title: '热门歌曲', kinds: ['songs'], items: [SONG_1, SONG_2] },
              { title: '我们喜欢的艺人', kinds: ['artists'], items: [ARTIST] },
            ],
          },
    );
    const list = await catalog.categories('am', signal);
    expect(list.map(({ ref, title }) => [ref.id, title])).toEqual([
      ['1019400042', '国语流行'],
      ['1558256251', '减压'],
    ]);
    expect(list[0]?.image).toMatch(/\/480x270sr\.jpg$/);
    expect(list[1]?.image).toBeNull();
    expect(readMusicCategories(list)).toEqual(list);

    const page = await catalog.category({ platform: 'am', id: '1019400042' }, signal);
    expect(hostCalls.at(-1)?.input).toEqual({ storefront: 'cn', id: '1019400042' });
    expect(page.banners.map((banner) => banner.target.kind)).toEqual(['album']);
    expect(
      page.groups.map((group) => [
        group.title,
        group.kind === 'tracks'
          ? group.tracks.map((track) => track.ref.id)
          : group.items.map((item) => item.kind),
      ]),
    ).toEqual([
      ['歌单', ['playlist', 'album', 'station']],
      ['热门歌曲', [SONG_1.id, SONG_2.id]],
    ]);
    expect(readMusicCategoryPage(page)).toEqual(page);
    await expect(
      catalog.category({ platform: 'am', id: '../songs/1' }, signal),
    ).rejects.toMatchObject({ code: 'invalid-request' });
  });

  it('榜单带前 3 名，部分榜单失败时标为 partial', async () => {
    const chartGlobal = { ...PLAYLIST, id: 'pl.global100', name: '每周热门 100 首：全球' };
    const chartFail = { ...PLAYLIST, id: 'pl.jp100', name: '每周热门 100 首：日本' };
    const { catalog } = setup((operation, input) => {
      if (operation === 'charts') {
        return [
          { id: 'daily-global-top', title: '每周热门 100 首', items: [chartGlobal, chartFail] },
        ];
      }
      if (operation === 'details' && input.id === 'pl.global100') {
        return {
          ...chartGlobal,
          shelves: { tracks: { items: [SONG_1, SONG_2], nextOffset: null } },
        };
      }
      if (operation === 'details' && input.id === 'pl.jp100') {
        throw new MusicError('upstream-unavailable');
      }
      return null;
    });

    const charts = await catalog.discover('am', { kind: 'charts' }, signal);
    expect(isPartial(charts)).toBe(true);
    expect(charts).toHaveLength(1);
    expect(charts[0]).toMatchObject({
      region: 'global',
      chart: { ref: { platform: 'am', id: 'pl.global100' }, kind: 'chart' },
      entries: [
        { track: { ref: { id: '535824738' } }, since: null },
        { track: { ref: { id: '535824736' } }, since: null },
      ],
    });
    expect(charts[0]?.updatedAt).toBe(Date.parse('2026-04-01T06:42:28Z'));
  });

  it('榜单先国家后城市，两组各有名额，国家榜再多也排得到城市榜', async () => {
    const lists = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...PLAYLIST,
        id: `pl.${prefix}${index}`,
        name: `${prefix}${index}`,
      }));
    const { catalog } = setup((operation) =>
      operation === 'charts'
        ? [
            { id: 'city-top', title: '城市排行榜', items: lists('city', 8) },
            { id: 'daily-global-top', title: '每周热门 100 首', items: lists('nation', 12) },
          ]
        : null,
    );

    const charts = await catalog.discover('am', { kind: 'charts' }, signal);
    expect(charts.map((chart) => chart.chart.ref.id)).toEqual(
      [...lists('nation', 9), ...lists('city', 5)].map((item) => item.id),
    );
    expect(readMusicDiscover(charts, 'charts')).toEqual(charts);
  });

  it('曲目带关联 mvId 时透传 mv 引用，tracks 同时解析普通歌曲与 mv_ 前缀 MV', async () => {
    const { catalog, hostCalls } = setup((operation, input) => {
      if (operation !== 'details') return null;
      if (input.kind === 'songs' && input.id === '535824738') {
        return { ...SONG_1, mvId: '155667788' };
      }
      if (input.kind === 'music-videos' && input.id === '155667788') {
        return {
          kind: 'music-videos',
          id: '155667788',
          name: '晴天 (MV)',
          artistName: '周杰伦',
          artists: [{ id: '300117743', name: '周杰伦' }],
          releaseDate: '2003-08-01',
          durationMs: 317000,
          playable: true,
          image: ART,
        };
      }
      return null;
    });

    const items = await catalog.tracks(
      { platform: 'am', ids: ['535824738', 'mv_155667788'] },
      signal,
    );
    expect(items).toEqual([
      expect.objectContaining({
        ref: { platform: 'am', id: '535824738' },
        mv: { platform: 'am', id: '155667788' },
      }),
      {
        ref: { platform: 'am', id: 'mv_155667788' },
        title: '晴天 (MV)',
        subtitle: null,
        artists: [{ ref: { platform: 'am', id: '300117743' }, name: '周杰伦' }],
        album: null,
        durationMs: 317000,
        artwork: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/960x540bb.jpg',
        qualities: ['320k'],
        playable: '320k',
        access: null,
        video: { qualities: [480, 720, 1080] },
        releaseDate: '2003-08-01',
      },
    ]);
    expect(hostCalls).toEqual([
      { operation: 'details', input: { kind: 'songs', id: '535824738', storefront: 'cn' } },
      { operation: 'details', input: { kind: 'music-videos', id: '155667788', storefront: 'cn' } },
    ]);
  });
});
