import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  areaOfLocale,
  freshTracks,
  HOME_NEW_TRACK_COUNT,
  orderCharts,
  startHomeOnline,
} from '../../../../src/library/home/homeOnline.ts';
import {
  mergeAlbumPicks,
  mergeAlbums,
  mergeArtistNew,
  mergeRecentPlayed,
  mergeSimilar,
  mergeStyle,
  mergeTracks,
} from '../../../../src/library/home/homeOnlineMerge.ts';
import {
  MUSIC_PERSONAL_KINDS,
  shelfRef,
  type MusicPersonalKind,
} from '../../../../src/server/musicPersonal.ts';
import { resetHomeSections, showHomeSection } from '../../../../src/library/home/homeSections.ts';
import type { MusicClient } from '../../../../src/playback/musicClient.ts';
import {
  MUSIC_SOURCES_KEY,
  startMusicStatus,
  type MusicStatusRead,
} from '../../../../src/playback/musicStatus.ts';
import {
  MUSIC_DISCOVER_AREAS,
  type MusicBanner,
  type MusicChart,
  type MusicDiscoverRequest,
} from '../../../../src/server/musicDiscover.ts';
import { PREFERRED_PLATFORM } from '../../../../src/playback/preferredPlatform.ts';
import { onlineSeed, type StationSeed } from '../../../../src/playback/radioSeed.ts';
import type { MusicPlatform } from '../../../../src/server/musicObjects.ts';
import type { MusicStatus, MusicTracksRequest } from '../../../../src/server/musicProtocol.ts';
import type { ListenEntry } from '../../../../src/server/listenHistoryProtocol.ts';
import { onlineListSubject } from '../../../../src/nav/places.ts';
import {
  musicAlbum,
  musicPlaylist,
  musicStatusSources,
  musicTrack,
} from '../../../fixtures/music.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';
import { startLocale } from '../../../../src/i18n/locale.ts';

const STATUS: MusicStatus = {
  platforms: ['wy'],
  sources: musicStatusSources(['wy']),
  ncm: 'loaded',
  lx: 'unconfigured',
  lxServer: null,
  lxHosted: false,
  unblock: false,
};

/** 网易云之外还有 QQ 音乐的榜单、歌单、新歌与新碟 */
const TWO_PLATFORMS: MusicStatus = {
  ...STATUS,
  platforms: ['wy', 'tx'],
  sources: musicStatusSources(['wy', 'tx']).map((source) =>
    source.platform === 'tx'
      ? {
          ...source,
          module: 'qq',
          capabilities: {
            ...source.capabilities,
            discover: ['charts', 'playlists', 'new-tracks', 'new-albums'],
            discoverAreas: MUSIC_DISCOVER_AREAS,
          },
        }
      : source,
  ),
};

/** 第一名到第三名依次是 `ids` 里的曲目 */
const chart = (id: string, ...ids: string[]): MusicChart => ({
  chart: musicPlaylist(id, { kind: 'chart' }),
  region: null,
  updatedAt: 5000,
  entries: ids.map((track, index) => ({
    track: musicTrack(track),
    previous: index + 1,
    since: 1000,
  })),
});

const banner = (id: string): MusicBanner => ({
  label: '新歌首发',
  image: 'https://p1.music.126.net/a.jpg',
  target: { kind: 'track', track: musicTrack(id) },
});

describe('首页在线行的去重', () => {
  it('第一名已在前面的榜里当过第一的榜，排到第一屏之后', () => {
    const charts = [
      chart('hot', 'a', 'b'),
      chart('soar', 'a', 'c'),
      chart('new', 'd'),
      chart('original', 'e'),
      chart('us', 'f'),
    ];
    expect(orderCharts(charts, 3).map((item) => item.chart.ref.id)).toEqual([
      'hot',
      'new',
      'original',
      'soar',
      'us',
    ]);
  });

  it('全是 Apple Music 的榜画成封面图块，第一名重复也保持原次序', () => {
    const apple = (id: string, lead: string): MusicChart => ({
      ...chart(id, lead),
      chart: musicPlaylist(id, { ref: { platform: 'am', id }, kind: 'chart' }),
    });
    const charts = [apple('global', 'a'), apple('us', 'a'), apple('cn', 'b'), apple('city', 'b')];
    expect(orderCharts(charts, 3).map((item) => item.chart.ref.id)).toEqual([
      'global',
      'us',
      'cn',
      'city',
    ]);
  });

  it('新歌去掉横幅指向的歌与第一屏榜单露出的几首，最多留一行的数目', () => {
    const tracks = Array.from({ length: 20 }, (_, index) => musicTrack(`t${index}`));
    const fresh = freshTracks(tracks, [banner('t0')], [chart('hot', 't1', 't2')]);
    expect(fresh.map((track) => track.ref.id).slice(0, 2)).toEqual(['t3', 't4']);
    expect(fresh).toHaveLength(HOME_NEW_TRACK_COUNT);
  });

  it('缺省地区按界面语言：中文看华语，日语看日本，韩语看韩国，其余看欧美', () => {
    expect([
      areaOfLocale('zh-CN'),
      areaOfLocale('ja'),
      areaOfLocale('ko'),
      areaOfLocale('en'),
    ]).toEqual(['zh', 'jp', 'kr', 'ea']);
  });
});

/** `listens` 是收听记录里最近的在线播放 */
function setup(
  read: MusicStatusRead = { status: 'ready', music: STATUS },
  listens: readonly ListenEntry[] = [],
  seed: StationSeed | null = null,
) {
  const store = createStore();
  const clock = { now: 0 };
  const status = { state: atom(read), refresh: vi.fn() };
  type Input = MusicDiscoverRequest & { readonly platform?: MusicPlatform };
  const pending: {
    readonly input: Input;
    resolve(value: unknown): void;
    reject(reason: unknown): void;
  }[] = [];
  const discover = vi.fn(
    (input: Input) =>
      new Promise<unknown>((resolve, reject) => pending.push({ input, resolve, reject })),
  );
  const personal = vi.fn(
    async (input: {
      readonly platform: MusicPlatform;
      readonly kind: MusicPersonalKind;
    }): Promise<unknown> => (input.kind === 'style' ? { title: null, tracks: [] } : []),
  );
  const tracks = vi.fn(async (input: MusicTracksRequest) => input.ids.map((id) => musicTrack(id)));
  const search = vi.fn<(query: string) => Promise<unknown>>(async () => []);
  const client: Pick<MusicClient, 'discover' | 'personal' | 'search' | 'tracks'> = {
    discover: (input) => discover(input) as never,
    personal: (input) => personal(input) as never,
    search: async ({ query }) => ({ items: await search(query) }) as never,
    tracks: (input) => tracks(input),
  };
  const online = startHomeOnline(store, {
    client,
    status,
    listens: async () => listens,
    lastListened: async () => seed,
    now: () => clock.now,
  });
  onTestFinished(() => online.dispose());
  const kinds = () => discover.mock.calls.map(([input]) => JSON.stringify(input));
  /** 答复所有还没答的请求：新歌按地区给一首以地区命名的曲目，其余各类答空；等答复落进状态再返回 */
  const answerAll = async () => {
    for (const { input, resolve } of pending.splice(0))
      resolve(input.kind === 'new-tracks' ? [musicTrack(input.area)] : []);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  /** 答复 `platform` 那一家还没答的 `kind` 请求；`items` 为 null 时按取不到答 */
  const answer = async (
    platform: MusicPlatform,
    kind: MusicDiscoverRequest['kind'],
    items: readonly unknown[] | null,
  ) => {
    const at = pending.findIndex(
      ({ input }) => input.kind === kind && (input.platform ?? 'wy') === platform,
    );
    const [request] = pending.splice(at, 1);
    if (items) request?.resolve(items);
    else request?.reject(new Error('failed'));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    store,
    status,
    online,
    clock,
    discover,
    personal,
    search,
    tracks,
    kinds,
    answerAll,
    answer,
  };
}

describe('首页在线行的取数', () => {
  it('首页挂上时重读在线音乐状态；网易云不可用时不取，状态晚到后再取', async () => {
    const { store, status, online, discover } = setup({ status: 'unknown' });
    online.activate('discover');
    expect(status.refresh).toHaveBeenCalledTimes(1);
    expect(discover).not.toHaveBeenCalled();
    store.set(status.state, { status: 'ready', music: STATUS });
    expect(discover).toHaveBeenCalledTimes(5);
  });

  it('组件没装时不取', () => {
    const { store, online, discover } = setup({
      status: 'ready',
      music: { ...STATUS, platforms: [], sources: [], ncm: 'missing' },
    });
    online.activate('discover');
    expect(discover).not.toHaveBeenCalled();
    expect(store.get(online.available)).toBe(false);
  });

  it('首页只取新歌与榜单，关掉的行不取；进了发现页再取其余几类，首页关掉的行也取', () => {
    const { store, online, discover } = setup();
    const kindsOf = () => discover.mock.calls.map(([input]) => input.kind);
    showHomeSection(store, 'charts', false);
    onTestFinished(() => resetHomeSections(store));
    online.activate('home');
    expect(kindsOf()).toEqual(['new-tracks']);
    online.activate('discover');
    expect(kindsOf()).toEqual(['new-tracks', 'charts', 'banners', 'playlists', 'new-albums']);
  });

  it('离开不到半小时再回来不重取，过了半小时重取一次', async () => {
    const { online, clock, discover, answerAll } = setup();
    online.activate('discover');
    await answerAll();
    online.activate('discover');
    expect(discover).toHaveBeenCalledTimes(5);
    clock.now += 31 * 60_000;
    online.activate('discover');
    expect(discover).toHaveBeenCalledTimes(10);
  });

  it('没选过地区时按界面语言取；宿主的语言晚到，改取那种语言的一区', async () => {
    const { store, online, answerAll } = setup();
    const host = installFakeHost();
    host.answer('system.getLocale', {
      success: true,
      locale: 'zh-CN',
      language: 'zh',
      country: 'CN',
    });
    const locale = startLocale(store, host.fb, 'en');
    onTestFinished(() => locale.dispose());
    online.activate('discover');
    expect(store.get(online.trackArea)).toBe('ea');
    await locale.ready;
    await answerAll();
    expect(store.get(online.trackArea)).toBe('zh');
    expect(store.get(online.newTracks)).toMatchObject({
      status: 'ready',
      items: [{ ref: { id: 'zh' } }],
    });
  });

  it('换地区时先接着显示原来那一区，新的一区取到后再换过去', async () => {
    const { store, online, kinds, answerAll } = setup();
    online.setTrackArea('ea');
    online.activate('discover');
    await answerAll();
    expect(store.get(online.newTracks)).toMatchObject({
      status: 'ready',
      items: [{ ref: { id: 'ea' } }],
    });
    online.setTrackArea('jp');
    expect(store.get(online.trackArea)).toBe('jp');
    expect(store.get(online.newTracks)).toMatchObject({ items: [{ ref: { id: 'ea' } }] });
    expect(kinds()).toContain(JSON.stringify({ platform: 'wy', kind: 'new-tracks', area: 'jp' }));
    await answerAll();
    expect(store.get(online.newTracks)).toMatchObject({ items: [{ ref: { id: 'jp' } }] });
  });
});

describe('首页在线行的来源', () => {
  it('全部平台时各家都有了结果才出一行：榜单各家的前三张交错排在前面，新歌合并同一首、各家轮流排', async () => {
    const { store, online, answer } = setup({ status: 'ready', music: TWO_PLATFORMS });
    online.setTrackArea('zh');
    online.activate('discover');
    expect(store.get(online.source)).toBe('all');
    const charts = (platform: MusicPlatform, ...ids: string[]) =>
      ids.map((id) => ({
        ...chart(id, 't'),
        chart: musicPlaylist(id, { kind: 'chart', ref: { platform, id } }),
      }));
    await answer('wy', 'charts', charts('wy', 'w1', 'w2', 'w3', 'w4'));
    expect(store.get(online.charts)).toEqual({ status: 'loading' });
    await answer('tx', 'charts', charts('tx', 'q1', 'q2', 'q3'));
    const read = store.get(online.charts);
    expect(read.status === 'ready' && read.items.map((item) => item.chart.ref.id)).toEqual([
      'w1',
      'q1',
      'w2',
      'q2',
      'w3',
      'q3',
      'w4',
    ]);

    const singer = [{ ref: null, name: '米津玄師' }];
    await answer('wy', 'new-tracks', [
      musicTrack('w-lemon', {
        title: 'Lemon',
        artists: singer,
        access: 'unavailable',
      }),
      musicTrack('w-second'),
      musicTrack('w-swallow', {
        title: '燕尾蝶',
        artists: [{ ref: null, name: '宋雨琦' }],
        durationMs: 239354,
      }),
    ]);
    await answer('tx', 'new-tracks', [
      musicTrack('q-lemon', {
        ref: { platform: 'tx', id: 'q-lemon' },
        title: ' lemon',
        artists: [...singer, { ref: null, name: 'Other' }],
        releaseDate: '2026-12-10',
      }),
      musicTrack('q-mid', { ref: { platform: 'tx', id: 'q-mid' }, releaseDate: '2026-12-05' }),
      musicTrack('q-swallow', {
        ref: { platform: 'tx', id: 'q-swallow' },
        title: '燕尾蝶',
        artists: [{ ref: null, name: 'YUQI' }],
        durationMs: 239000,
      }),
    ]);
    const tracks = store.get(online.newTracks);
    expect(tracks.status === 'ready' && tracks.items.map((track) => track.ref.id)).toEqual([
      'q-lemon',
      'w-second',
      'q-mid',
      'w-swallow',
    ]);
  });

  it('全部平台时首选平台的内容排在最前；换了首选平台立即重排，不重取', async () => {
    const { store, online, discover, answer } = setup({ status: 'ready', music: TWO_PLATFORMS });
    online.activate('discover');
    await answer('wy', 'playlists', [musicPlaylist('w')]);
    await answer('tx', 'playlists', [musicPlaylist('q', { ref: { platform: 'tx', id: 'q' } })]);
    const shown = () => {
      const read = store.get(online.playlists);
      return read.status === 'ready' && read.items.map((item) => item.ref.id);
    };
    expect(shown()).toEqual(['w', 'q']);
    const asked = discover.mock.calls.length;
    PREFERRED_PLATFORM.set(store, 'tx');
    expect(shown()).toEqual(['q', 'w']);
    expect(discover).toHaveBeenCalledTimes(asked);
    expect(store.get(online.platforms).map((item) => item.platform)).toEqual(['wy', 'tx']);
  });

  it('同一首、同一张优先留首选平台的那份；它的曲目账号放不了时仍留免费的', () => {
    const am = (id: string, patch: Parameters<typeof musicTrack>[1] = {}) =>
      musicTrack(id, { title: 'Lemon', access: null, ...patch, ref: { platform: 'am', id } });
    const free = musicTrack('w', { title: 'Lemon' });
    const ids = (items: readonly { readonly ref: { readonly id: string } }[]) =>
      items.map((item) => item.ref.id);
    // 首选平台的那份在它那家排得靠后，也换成它
    const lists = [[musicTrack('x', { ref: { platform: 'am', id: 'x' } }), am('a')], [free]];
    const never = () => false;
    expect(ids(mergeTracks(lists))).toEqual(['x', 'w']);
    expect(ids(mergeTracks(lists, 'am'))).toEqual(['x', 'a']);
    expect(ids(mergeSimilar(lists, never, 'am'))).toEqual(['x', 'a']);
    const styles = lists.map((tracks) => ({ title: null, tracks }));
    expect(ids(mergeStyle(styles, 'am').tracks)).toEqual(['x', 'a']);
    expect(ids(mergeTracks([[am('a', { access: 'vip' })], [free]], 'am'))).toEqual(['w']);

    const album = (platform: MusicPlatform, releaseDate: string) =>
      musicAlbum(platform, { ref: { platform, id: platform }, title: 'Stray Sheep', releaseDate });
    const albums = [[album('wy', '2026-12-01')], [album('am', '2026-12-05')]];
    for (const merge of [mergeAlbums, mergeAlbumPicks, mergeArtistNew]) {
      expect(ids(merge(albums, 'am'))).toEqual(['am']);
      expect(ids(merge([...albums].reverse(), 'am'))).toEqual(['am']);
      expect(ids(merge(albums))).toEqual(['wy']);
    }
  });

  it('一家取不到时照样出另一家；只看一家时只出这一家，那一家不可用后回到余下的平台', async () => {
    const { store, status, online, answer } = setup({ status: 'ready', music: TWO_PLATFORMS });
    online.activate('discover');
    await answer('wy', 'playlists', [musicPlaylist('w')]);
    await answer('tx', 'playlists', null);
    expect(store.get(online.playlists)).toMatchObject({
      status: 'ready',
      items: [{ ref: { id: 'w' } }],
    });
    online.setSource('tx');
    onTestFinished(() => online.setSource('all'));
    expect(store.get(online.playlists)).toEqual({ status: 'failed' });
    store.set(status.state, { status: 'ready', music: STATUS });
    expect(store.get(online.source)).toBe('wy');
    expect(store.get(online.playlists)).toMatchObject({ items: [{ ref: { id: 'w' } }] });
  });

  it('不分地区的平台只在看缺省地区时与别家合排，单看它时照取且没有地区可选', () => {
    const music: MusicStatus = {
      ...STATUS,
      platforms: ['wy', 'am'],
      sources: musicStatusSources(['wy', 'am']).map((source) =>
        source.platform === 'am'
          ? {
              ...source,
              capabilities: {
                ...source.capabilities,
                discover: ['new-tracks'],
                discoverAreas: ['all'],
              },
            }
          : source,
      ),
    };
    const { store, online, discover } = setup({ status: 'ready', music });
    const asked = () =>
      discover.mock.calls
        .map(([input]) => input)
        .filter((input) => input.kind === 'new-tracks')
        .map(({ platform, ...input }) => [platform, 'area' in input ? input.area : null]);
    // 界面语言是英文，缺省看欧美
    online.activate('home');
    expect(asked()).toEqual([
      ['wy', 'ea'],
      ['am', 'all'],
    ]);
    expect(store.get(online.trackAreas).length).toBeGreaterThan(1);
    online.setTrackArea('jp');
    onTestFinished(() => online.setTrackArea('ea'));
    expect(asked().slice(2)).toEqual([['wy', 'jp']]);
    online.setSource('am');
    onTestFinished(() => online.setSource('all'));
    expect(store.get(online.trackAreas)).toEqual([]);
    expect(store.get(online.newTracks)).toEqual({ status: 'loading' });
  });

  it('全部平台时只列 B 站的视频，B 站的榜单不与曲目榜合排；单看一家时列它自己的', () => {
    const music: MusicStatus = {
      ...STATUS,
      platforms: ['am', 'bl'],
      sources: musicStatusSources(['am', 'bl']).map((source) => ({
        ...source,
        capabilities: { ...source.capabilities, discover: ['charts', 'videos'] },
      })),
    };
    const { online, kinds } = setup({ status: 'ready', music });
    const ask = (platform: MusicPlatform, kind: string) => JSON.stringify({ platform, kind });
    online.activate('discover');
    expect(kinds()).toEqual([ask('am', 'charts'), ask('bl', 'videos')]);
    online.setSource('am');
    onTestFinished(() => online.setSource('all'));
    expect(kinds().slice(2)).toEqual([ask('am', 'videos')]);
    online.setSource('bl');
    expect(kinds().slice(3)).toEqual([ask('bl', 'charts')]);
  });

  it('最新发布合并时，标题与艺人相同的专辑只留先出现的那家', () => {
    const merged = mergeAlbums([
      [musicAlbum('w', { title: 'Stray Sheep', releaseDate: '2026-12-01' })],
      [
        musicAlbum('q', {
          ref: { platform: 'tx', id: 'q' },
          title: 'STRAY SHEEP',
          releaseDate: '2026-12-01',
        }),
        musicAlbum('q2', {
          ref: { platform: 'tx', id: 'q2' },
          title: 'Stray Sheep',
          artists: [{ ref: null, name: 'Someone else' }],
          releaseDate: '2026-12-02',
        }),
      ],
    ]);
    expect(merged.map((album) => album.ref.id)).toEqual(['q2', 'w']);
  });
});

describe('首页的个人推荐', () => {
  /** 网易云登录了 `nickname` 这个账号，能取全部个人推荐 */
  const signedIn = (nickname: string): MusicStatus => ({
    ...STATUS,
    sources: musicStatusSources(['wy'], { nickname, vip: null }).map((source) => ({
      ...source,
      capabilities: { ...source.capabilities, personal: MUSIC_PERSONAL_KINDS },
    })),
  });

  it('只向登录了的平台取，没登录时这几行不出；换了账号重取，设置里关掉的行不取', async () => {
    const { store, status, online, personal } = setup();
    online.activate('home');
    expect(personal).not.toHaveBeenCalled();
    expect(store.get(online.radar)).toEqual({ status: 'failed' });
    showHomeSection(store, 'style', false);
    store.set(status.state, { status: 'ready', music: signedIn('a') });
    expect(personal.mock.calls.map(([input]) => input.kind)).toEqual([
      'radar',
      'shelves',
      'recent',
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.get(online.radar)).toEqual({ status: 'ready', items: [] });
    store.set(status.state, { status: 'ready', music: signedIn('b') });
    expect(personal).toHaveBeenCalledTimes(6);
    showHomeSection(store, 'style', true);
  });

  it('平台自己的分组只在单看这一家时出，此时不再单列为你推荐、推荐专辑与新发行；全部平台时反过来', () => {
    const music: MusicStatus = {
      ...signedIn('a'),
      platforms: ['wy', 'tx'],
      sources: musicStatusSources(['wy', 'tx']).map((source) => ({
        ...source,
        account: { nickname: 'a', vip: null },
        capabilities: {
          ...source.capabilities,
          personal: ['for-you', 'shelves', 'album-picks', 'artist-new'],
        },
      })),
    };
    const { store, online, personal } = setup({ status: 'ready', music });
    const asked = () => personal.mock.calls.map(([{ platform, kind }]) => `${platform} ${kind}`);
    online.activate('home');
    expect(asked()).toEqual([
      'wy for-you',
      'tx for-you',
      'wy album-picks',
      'tx album-picks',
      'wy artist-new',
      'tx artist-new',
    ]);
    expect(store.get(online.shelves)).toEqual({ status: 'failed' });
    online.setSource('tx');
    onTestFinished(() => online.setSource('all'));
    expect(asked().slice(6)).toEqual(['tx shelves']);
    expect(store.get(online.albumPicks)).toEqual({ status: 'failed' });
    expect(store.get(online.forYou)).toEqual({ status: 'failed' });
  });

  it('因为你听了：本地的歌先在平台上找到同一首，再取相似歌曲，去掉种子自己；没有收听记录时不出', async () => {
    const read = { status: 'ready', music: signedIn('a') } as const;
    const seed = { path: null, track: null, title: 'Lemon', artist: '米津玄師', duration: 240 };
    const found = musicTrack('lemon', {
      title: 'Lemon',
      artists: [{ ref: null, name: '米津玄師' }],
    });
    const { store, online, personal, search } = setup(read, [], seed);
    search.mockResolvedValue([found]);
    personal.mockImplementation(async ({ kind }) =>
      kind === 'similar'
        ? [found, musicTrack('b')]
        : kind === 'style'
          ? { title: null, tracks: [] }
          : [],
    );
    online.activate('home');
    await vi.waitFor(() => expect(store.get(online.because).status).toBe('ready'));
    expect(search).toHaveBeenCalledWith('Lemon 米津玄師');
    expect(personal).toHaveBeenCalledWith({ platform: 'wy', kind: 'similar', seed: 'lemon' });
    expect(store.get(online.because)).toMatchObject({
      items: { title: 'Lemon', tracks: [{ ref: { id: 'b' } }] },
    });

    const fresh = setup(read, [], onlineSeed(found));
    fresh.personal.mockRejectedValue(new Error('failed'));
    fresh.online.activate('home');
    await vi.waitFor(() =>
      expect(fresh.store.get(fresh.online.because)).toEqual({ status: 'failed' }),
    );
    const silent = setup(read);
    silent.online.activate('home');
    await vi.waitFor(() =>
      expect(silent.store.get(silent.online.because)).toEqual({ status: 'failed' }),
    );
  });

  it('风格推荐只有一家时带题目；几家时轮流排、同一首只留一份、不写题目', () => {
    const one = { title: '猜你喜欢的「日文」好歌', tracks: [musicTrack('a')] };
    expect(mergeStyle([one])).toBe(one);
    const merged = mergeStyle([
      one,
      {
        title: '周日，给耳朵换个口味',
        tracks: [
          musicTrack('q', { ref: { platform: 'tx', id: 'q' }, title: one.tracks[0]?.title }),
          musicTrack('b', { ref: { platform: 'tx', id: 'b' } }),
        ],
      },
    ]);
    expect(merged.title).toBeNull();
    expect(merged.tracks.map((track) => track.ref.id)).toEqual(['a', 'b']);
  });

  it('推荐专辑各家轮流排，同一张只留先出现的那家', () => {
    const tx = (id: string, title: string) =>
      musicAlbum(id, { ref: { platform: 'tx', id }, title });
    const merged = mergeAlbumPicks([
      [musicAlbum('a', { title: '叶惠美' }), musicAlbum('b', { title: '七里香' })],
      [tx('q', '叶惠美'), tx('r', '十一月的萧邦')],
    ]);
    expect(merged.map((album) => album.ref.id)).toEqual(['a', 'b', 'r']);
  });

  it('关注艺人的新发行里同一张专辑留发行早的那家', () => {
    const merged = mergeArtistNew([
      [musicAlbum('w', { title: 'Stray Sheep', releaseDate: '2026-12-05' })],
      [
        musicAlbum('q', {
          ref: { platform: 'tx', id: 'q' },
          title: 'Stray Sheep',
          releaseDate: '2026-12-01',
        }),
      ],
    ]);
    expect(merged.map((album) => album.ref.id)).toEqual(['q']);
  });
});

describe('首页的接着听', () => {
  const signedIn: MusicStatus = {
    ...STATUS,
    sources: musicStatusSources(['wy'], { nickname: 'a', vip: null }).map((source) => ({
      ...source,
      capabilities: { ...source.capabilities, personal: MUSIC_PERSONAL_KINDS },
    })),
  };
  const played = (at: number, id: string, list?: 'album' | 'playlist'): ListenEntry => ({
    at,
    track: { kind: 'online', ref: { platform: 'wy', id } },
    title: '',
    artists: [],
    album: '',
    duration: 0,
    source: list
      ? {
          kind: list === 'album' ? 'onlineAlbum' : 'onlinePlaylist',
          subject: onlineListSubject({
            kind: list,
            ref: { platform: 'wy', id: list },
            title: list,
          }),
          name: list,
        }
      : null,
  });

  it('收听记录按起播的专辑、歌单与单曲的专辑归并，专辑与歌单用最近播放那一首的封面，取不到的单曲不出，与云端最近播放按时刻合排', async () => {
    const { store, online, personal, tracks } = setup({ status: 'ready', music: signedIn }, [
      played(900, 'a1', 'album'),
      played(850, 'a2', 'album'),
      played(800, 's1'),
      played(700, 's2'),
      played(600, 'gone'),
      played(500, 'p1', 'playlist'),
    ]);
    tracks.mockImplementation(async ({ ids }) =>
      ids
        .filter((id) => id !== 'gone')
        .map((id) =>
          musicTrack(id, {
            artwork: `art-${id}`,
            album: { ref: { platform: 'wy', id: id.startsWith('s') ? 'x' : id }, title: 'X' },
          }),
        ),
    );
    personal.mockImplementation(async ({ kind }) =>
      kind === 'recent'
        ? [
            { kind: 'track', track: musicTrack('c1'), playedAt: 750 },
            { kind: 'album', album: musicAlbum('album'), playedAt: 100 },
          ]
        : kind === 'style'
          ? { title: null, tracks: [] }
          : [],
    );
    online.activate('home');
    await vi.waitFor(() => expect(store.get(online.listened).status).toBe('ready'));
    const read = store.get(online.listened);
    const items = read.status === 'ready' ? read.items : [];
    expect(
      items.map((item) =>
        item.kind === 'list'
          ? [item.list.kind, item.cover, item.playedAt]
          : ['track', item.track.ref.id, item.playedAt],
      ),
    ).toEqual([
      ['album', 'art-a1', 900],
      ['track', 's1', 800],
      ['track', 'c1', 750],
      ['playlist', 'art-p1', 500],
    ]);
  });

  it('「最近播放」一行开着时云端的专辑与歌单归那一行，接着听只留单曲；关掉那一行后归回接着听', async () => {
    const { store, online, personal } = setup({ status: 'ready', music: signedIn });
    personal.mockImplementation(async ({ kind }) =>
      kind === 'recent'
        ? [
            { kind: 'track', track: musicTrack('c1'), playedAt: 300 },
            { kind: 'album', album: musicAlbum('album'), playedAt: 200 },
            { kind: 'playlist', playlist: musicPlaylist('list'), playedAt: 100 },
          ]
        : kind === 'style'
          ? { title: null, tracks: [] }
          : [],
    );
    online.activate('home');
    await vi.waitFor(() => expect(store.get(online.listened).status).toBe('ready'));
    const quick = () => {
      const read = store.get(online.listened);
      const items = read.status === 'ready' ? read.items : [];
      return items.map((item) => (item.kind === 'list' ? item.list.ref.id : item.track.ref.id));
    };
    const row = store.get(online.recentPlayed);
    expect(row.status === 'ready' && row.items.map((item) => shelfRef(item).id)).toEqual([
      'album',
      'list',
    ]);
    expect(quick()).toEqual(['c1']);
    showHomeSection(store, 'recent-played', false);
    onTestFinished(() => resetHomeSections(store));
    expect(quick()).toEqual(['c1', 'album', 'list']);
  });

  it('停在首页上打开一行，那一行随即取数', () => {
    const { store, online, personal } = setup({ status: 'ready', music: signedIn });
    showHomeSection(store, 'quick', false);
    showHomeSection(store, 'recent-played', false);
    onTestFinished(() => resetHomeSections(store));
    const asked = () => personal.mock.calls.filter(([input]) => input.kind === 'recent').length;
    online.activate('home');
    expect(asked()).toBe(0);
    showHomeSection(store, 'recent-played', true);
    expect(asked()).toBe(1);
  });

  it('几家的最近播放合排：给时刻的按时刻排，只给次序的隔着插进去，单曲不列', () => {
    const album = (id: string, playedAt: number | null) =>
      ({ kind: 'album', album: musicAlbum(id), playedAt }) as const;
    const track = { kind: 'track', track: musicTrack('c'), playedAt: 300 } as const;
    expect(
      mergeRecentPlayed([
        [album('am1', null), album('am2', null)],
        [track, album('wy1', 200), album('wy2', 100)],
      ]).map((item) => shelfRef(item).id),
    ).toEqual(['wy1', 'am1', 'wy2', 'am2']);
  });
});

describe('首页在线行的有效期', () => {
  it('云端最近播放过一分钟就重取，其余个人推荐仍留半小时', async () => {
    const signedIn: MusicStatus = {
      ...STATUS,
      sources: musicStatusSources(['wy'], { nickname: '听众', vip: null }).map((source) => ({
        ...source,
        capabilities: { ...source.capabilities, personal: ['recent', 'radar'] },
      })),
    };
    const { online, personal, clock } = setup({ status: 'ready', music: signedIn });
    const asked = (kind: MusicPersonalKind) =>
      personal.mock.calls.filter(([input]) => input.kind === kind).length;
    const visit = async () => {
      online.activate('home');
      await new Promise((resolve) => setTimeout(resolve, 0));
      return [asked('recent'), asked('radar')];
    };
    expect(await visit()).toEqual([1, 1]);
    clock.now += 59_000;
    expect(await visit()).toEqual([1, 1]);
    clock.now += 1_000;
    expect(await visit()).toEqual([2, 1]);
    clock.now += 30 * 60_000;
    expect(await visit()).toEqual([3, 2]);
  });

  it('Apple 的为你推荐、推荐专辑与分组推荐过一分钟就重取，网易云的仍留半小时', async () => {
    const music: MusicStatus = {
      ...STATUS,
      platforms: ['wy', 'am'],
      sources: musicStatusSources(['wy', 'am']).map((source) => ({
        ...source,
        account: { nickname: '听众', vip: null },
        capabilities: { ...source.capabilities, personal: ['for-you', 'album-picks', 'shelves'] },
      })),
    };
    const { online, personal, clock } = setup({ status: 'ready', music });
    const asked = (platform: MusicPlatform, kind: MusicPersonalKind) =>
      personal.mock.calls.filter(([input]) => input.platform === platform && input.kind === kind)
        .length;
    const visit = async () => {
      online.activate('home');
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await visit();
    clock.now += 60_000;
    await visit();
    expect([asked('am', 'for-you'), asked('am', 'album-picks')]).toEqual([2, 2]);
    expect([asked('wy', 'for-you'), asked('wy', 'album-picks')]).toEqual([1, 1]);
    // 分组推荐只在单看这一家时出
    online.setSource('am');
    onTestFinished(() => online.setSource('all'));
    await visit();
    clock.now += 60_000;
    await visit();
    expect(asked('am', 'shelves')).toBe(2);
  });

  it('单取一家的为你推荐不看首页选的来源；没登录的那一家不取，算失败', async () => {
    const music: MusicStatus = {
      ...STATUS,
      platforms: ['wy', 'am'],
      sources: musicStatusSources(['wy', 'am']).map((source) => ({
        ...source,
        account: source.platform === 'am' ? { nickname: '听众', vip: null } : null,
        capabilities: { ...source.capabilities, personal: ['for-you'] },
      })),
    };
    const { store, online, personal } = setup({ status: 'ready', music });
    online.setSource('wy');
    onTestFinished(() => online.setSource('all'));
    expect(online.forYouOf('am')).toBe(online.forYouOf('am'));
    expect(store.get(online.forYouOf('am')).status).toBe('loading');
    online.loadForYou('am');
    online.loadForYou('wy');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(personal.mock.calls.map(([input]) => [input.platform, input.kind])).toEqual([
      ['am', 'for-you'],
    ]);
    expect(store.get(online.forYouOf('am'))).toEqual({ status: 'ready', items: [] });
    expect(store.get(online.forYouOf('wy')).status).toBe('failed');
  });
});

describe('首页的下载推荐卡', () => {
  /** 界面语言是 `locale`；`sources` 为假时记着没有在线音乐的来源 */
  async function offered(locale: 'zh-CN' | 'en-US', sources: boolean) {
    const { store, online } = setup();
    const host = installFakeHost();
    const [language = '', country = ''] = locale.split('-');
    host.answer('system.getLocale', { success: true, locale, language, country });
    const started = startLocale(store, host.fb, 'en');
    onTestFinished(() => started.dispose());
    await started.ready;
    const saved = new Map([[MUSIC_SOURCES_KEY, sources ? 'on' : 'off']]);
    const status = startMusicStatus(
      store,
      { status: () => new Promise(() => {}) },
      null,
      async () => {},
      { getItem: (key) => saved.get(key) ?? null, setItem: () => {} },
    );
    onTestFinished(() => status.dispose());
    return { store, online };
  }

  it('中文界面、没有在线音乐的来源时出，点过不再显示就不出', async () => {
    const { store, online } = await offered('zh-CN', false);
    expect(store.get(online.setupOffered)).toBe(true);
    online.dismissSetup();
    expect(store.get(online.setupOffered)).toBe(false);
  });

  it('有来源时不出，其他语言的界面也不出', async () => {
    const withSources = await offered('zh-CN', true);
    expect(withSources.store.get(withSources.online.setupOffered)).toBe(false);
    const english = await offered('en-US', false);
    expect(english.store.get(english.online.setupOffered)).toBe(false);
  });
});
