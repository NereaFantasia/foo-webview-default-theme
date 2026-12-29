import { atom, type Atom } from 'jotai/vanilla';
import { localeAtom } from '../../i18n/locale.ts';
import { choiceCodec, defineLocalPref, ON_OFF } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import { findSeed, type StationSeed } from '../../playback/radioSeed.ts';
import { musicSourcesAtom, type MusicStatusService } from '../../playback/musicStatus.ts';
import { musicUninstalledAtom } from '../../playback/musicUninstall.ts';
import { preferredFirst, PREFERRED_PLATFORM } from '../../playback/preferredPlatform.ts';
import type { ListenEntry } from '../../server/listenHistoryProtocol.ts';
import {
  bannerRef,
  MUSIC_DISCOVER_AREAS,
  type MusicBanner,
  type MusicChart,
  type MusicDiscoverArea,
  type MusicDiscoverKind,
} from '../../server/musicDiscover.ts';
import {
  MUSIC_PLATFORMS,
  type MusicAlbum,
  type MusicPlatform,
  type MusicPlaylist,
  type MusicRef,
  type MusicTrack,
} from '../../server/musicObjects.ts';
import {
  MUSIC_PERSONAL_KINDS,
  type MusicForYouCard,
  type MusicPersonalKind,
  type MusicPersonalResults,
  type MusicRadar,
  type MusicShelf,
  type MusicShelfItem,
  type MusicStyleTracks,
} from '../../server/musicPersonal.ts';
import {
  interleave,
  mergeAlbumPicks,
  mergeAlbums,
  mergeArtistNew,
  mergeCharts,
  mergeRecentPlayed,
  mergeSimilar,
  mergeStyle,
  mergeTracks,
} from './homeOnlineMerge.ts';
import {
  listenedOfHistory,
  listenedOfRecent,
  listenedPlatform,
  mergeListened,
  type HomeListened,
} from './homeListened.ts';
import { homeHiddenSectionsAtom, type HomeSection } from './homeSections.ts';
import { createOnlineRead, FAILED, LOADING, type OnlineRead } from './onlineRead.ts';

/** 新歌速递一行的曲目数：三列，每列四行 */
export const HOME_NEW_TRACK_COUNT = 12;
/** 新歌速递可选的地区；平台的「全部」是各区混排，这一行不给 */
export const HOME_TRACK_AREAS = [
  'zh',
  'ea',
  'jp',
  'kr',
] as const satisfies readonly MusicDiscoverArea[];
/** 最新发布可选的地区 */
export const HOME_ALBUM_AREAS = MUSIC_DISCOVER_AREAS;

/** 当天内会随收听改变的内容的有效期，毫秒：云端最近播放，与 `APPLE_LIVE_KINDS` */
const LIVE_STALE_MS = 60_000;
/** Apple 的这几类出自同一次请求。别家的为你推荐里有电台卡，每请求一次换一批，仍按缺省有效期 */
const APPLE_LIVE_KINDS: readonly MusicPersonalKind[] = ['for-you', 'album-picks', 'shelves'];

/** 首页与发现页在线各行的来源：全部平台合在一起，或只看一家 */
export type HomeSource = 'all' | MusicPlatform;

/** 一家能给的公共推荐 */
export interface HomePlatform {
  readonly platform: MusicPlatform;
  /** 来源包给的平台 LOGO；没有时为 null */
  readonly logo: string | null;
  readonly kinds: readonly MusicDiscoverKind[];
  readonly areas: readonly MusicDiscoverArea[];
  /** 登录了时能取的个人推荐，没登录时为空 */
  readonly personal: readonly MusicPersonalKind[];
  /** 登录的账号；换了账号时个人推荐重取，没登录时为 null */
  readonly account: string | null;
}

/** 在线的行出现在哪一页：首页是个人推荐，发现页是公共推荐 */
export type HomePageId = 'home' | 'discover';

/** 与最近听过的一首相似的歌曲 */
export interface HomeBecause {
  /** 最近听过的那首的曲名 */
  readonly title: string;
  readonly tracks: readonly MusicTrack[];
}

const areaCodec = choiceCodec<MusicDiscoverArea>(MUSIC_DISCOVER_AREAS);
/** 用户选过的地区；没选过为 null，按界面语言取 */
const areaPref = (key: string) =>
  defineLocalPref<MusicDiscoverArea | null>({
    key,
    fallback: null,
    parse: areaCodec.parse,
    format: (value) => value ?? '',
  });
const TRACK_AREA = areaPref('default-theme.home-track-area.v1');
const ALBUM_AREA = areaPref('default-theme.home-album-area.v1');
/** 首页顶上「下载网易云组件」那张卡点过不再显示 */
const SETUP_DISMISSED = defineLocalPref<boolean>({
  key: 'default-theme.home-ncm-setup.v1',
  fallback: false,
  ...ON_OFF,
});
const SOURCE = defineLocalPref<HomeSource>({
  key: 'default-theme.home.source.v1',
  fallback: 'all',
  parse: (raw) => (raw === 'all' ? 'all' : MUSIC_PLATFORMS.find((platform) => platform === raw)),
  format: (value) => value,
});

/** 按界面语言选的缺省地区：中文看华语，日语看日本，韩语看韩国，其余看欧美 */
export function areaOfLocale(locale: string): MusicDiscoverArea {
  if (locale.startsWith('zh')) return 'zh';
  if (locale.startsWith('ja')) return 'jp';
  if (locale.startsWith('ko')) return 'kr';
  return 'ea';
}

export interface HomeOnlineService {
  /** 来源里至少有一家能给公共推荐。状态还没读到时为 false，在线的几行先不出 */
  readonly available: Atom<boolean>;
  /** 能给公共推荐的平台，按平台的固定次序；两家以上时页头出来源菜单 */
  readonly platforms: Atom<readonly HomePlatform[]>;
  /** 此刻看的来源：选过的平台不可用了回到全部平台；只有一家时就是这一家 */
  readonly source: Atom<HomeSource>;
  /** 首页顶上出下载网易云组件的推荐卡：中文界面、没有在线音乐的来源、从没卸载过组件、没点过不再显示 */
  readonly setupOffered: Atom<boolean>;
  readonly banners: Atom<OnlineRead<readonly MusicBanner[]>>;
  readonly charts: Atom<OnlineRead<readonly MusicChart[]>>;
  readonly playlists: Atom<OnlineRead<readonly MusicPlaylist[]>>;
  /** 正在显示的那一区的新歌：刚换地区时仍是原来那一区，新的一区取到后换过去 */
  readonly newTracks: Atom<OnlineRead<readonly MusicTrack[]>>;
  /** 正在显示的那一区的新碟，换地区时同上 */
  readonly newAlbums: Atom<OnlineRead<readonly MusicAlbum[]>>;
  readonly forYou: Atom<OnlineRead<readonly MusicForYouCard[]>>;
  /** 某一家的为你推荐，不随首页选的来源变；这一家没登录或给不了时是失败 */
  forYouOf(platform: MusicPlatform): Atom<OnlineRead<readonly MusicForYouCard[]>>;
  /** 取某一家的为你推荐，还没取到或已过有效期时才取 */
  loadForYou(platform: MusicPlatform): void;
  /** 平台给这位用户的专辑 */
  readonly albumPicks: Atom<OnlineRead<readonly MusicAlbum[]>>;
  readonly style: Atom<OnlineRead<MusicStyleTracks>>;
  readonly radar: Atom<OnlineRead<readonly MusicRadar[]>>;
  readonly artistNew: Atom<OnlineRead<readonly MusicAlbum[]>>;
  /** 平台自己编排的各组推荐，只在单看这一家时有 */
  readonly shelves: Atom<OnlineRead<readonly MusicShelf[]>>;
  readonly because: Atom<OnlineRead<HomeBecause>>;
  /** 平台在推的 MV 或视频。全部平台时只有哔哩哔哩的 */
  readonly videos: Atom<OnlineRead<readonly MusicTrack[]>>;
  /** 账号里最近播放的专辑与歌单，新的在前 */
  readonly recentPlayed: Atom<OnlineRead<readonly MusicShelfItem[]>>;
  /**
   * 接着听里的在线条目：所选范围里各家的收听记录与云端最近播放，「最近播放」一行开着时云端的专辑与歌单归那一行。
   * 有一份还在取时等着，取不到的那份当作没有；没有在线来源时是空的
   */
  readonly listened: Atom<OnlineRead<readonly HomeListened[]>>;
  /** 新歌与新碟能选的地区；此刻看的平台不分地区时为空 */
  readonly trackAreas: Atom<readonly MusicDiscoverArea[]>;
  readonly albumAreas: Atom<readonly MusicDiscoverArea[]>;
  /** 菜单里选中的地区 */
  readonly trackArea: Atom<MusicDiscoverArea>;
  readonly albumArea: Atom<MusicDiscoverArea>;
  setSource(source: HomeSource): void;
  setTrackArea(area: MusicDiscoverArea): void;
  setAlbumArea(area: MusicDiscoverArea): void;
  dismissSetup(): void;
  /**
   * 首页或发现页挂上时、开着它回到窗口时调：重读在线音乐状态；可用时取这一页还没取到或已过有效期的各类，首页关掉的行不取。
   * 首页每次都重读收听记录
   */
  activate(page: HomePageId): void;
  dispose(): void;
}

export interface HomeOnlineDeps {
  readonly client: Pick<MusicClient, 'discover' | 'personal' | 'search' | 'tracks'>;
  /** 本机收听记录里最近的在线播放，新到旧；不给时接着听只有云端最近播放 */
  readonly listens?: (signal: AbortSignal) => Promise<readonly ListenEntry[]>;
  /** 最近听过的一首，因为你听了以它取相似歌曲；没有收听记录时为 null，不给时没有这一行 */
  readonly lastListened?: (signal: AbortSignal) => Promise<StationSeed | null>;
  readonly status: Pick<MusicStatusService, 'state' | 'refresh'>;
  readonly now?: () => number;
}

type Getter = <V>(atom: Atom<V>) => V;

const isPersonal = (kind: string): kind is MusicPersonalKind =>
  MUSIC_PERSONAL_KINDS.some((item) => item === kind);

export function startHomeOnline(store: Store, deps: HomeOnlineDeps): HomeOnlineService {
  const now = deps.now ?? Date.now;
  const lifetime = new AbortController();
  const active = new Set<HomePageId>();

  /** 一家一类内容的读取，见 `createOnlineRead` */
  const loader = <T>(request: (signal: AbortSignal) => Promise<T>, staleMs?: number) =>
    createOnlineRead(store, { signal: lifetime.signal, now }, request, staleMs);
  type Loader<T> = ReturnType<typeof loader<T>>;
  /** 按平台与地区各建一份读取，用到时才建 */
  function keyed<T>(make: (platform: MusicPlatform, area: MusicDiscoverArea) => Loader<T>) {
    const made = new Map<string, Loader<T>>();
    return (platform: MusicPlatform, area: MusicDiscoverArea = 'all') => {
      const key = `${platform}:${area}`;
      const existing = made.get(key);
      if (existing) return existing;
      const created = make(platform, area);
      made.set(key, created);
      return created;
    };
  }

  const { client } = deps;
  const banners = keyed((platform) =>
    loader((signal) => client.discover({ platform, kind: 'banners' }, { signal })),
  );
  const charts = keyed((platform) =>
    loader((signal) => client.discover({ platform, kind: 'charts' }, { signal })),
  );
  const playlists = keyed((platform) =>
    loader((signal) => client.discover({ platform, kind: 'playlists' }, { signal })),
  );
  const tracks = keyed((platform, area) =>
    loader((signal) => client.discover({ platform, kind: 'new-tracks', area }, { signal })),
  );
  const albums = keyed((platform, area) =>
    loader((signal) => client.discover({ platform, kind: 'new-albums', area }, { signal })),
  );
  /** 个人推荐按平台与账号各建一份读取：换了账号就是新的一份 */
  function perAccount<K extends MusicPersonalKind>(kind: K, staleMs?: number) {
    const made = new Map<string, Loader<MusicPersonalResults[K]>>();
    return (item: HomePlatform) => {
      const key = `${item.platform}\n${item.account}`;
      const existing = made.get(key);
      if (existing) return existing;
      const created = loader(
        (signal) => client.personal({ platform: item.platform, kind }, { signal }),
        item.platform === 'am' && APPLE_LIVE_KINDS.includes(kind) ? LIVE_STALE_MS : staleMs,
      );
      made.set(key, created);
      return created;
    };
  }
  const forYou = perAccount('for-you');
  const albumPicks = perAccount('album-picks');
  const style = perAccount('style');
  const radar = perAccount('radar');
  const artistNew = perAccount('artist-new');
  const recent = perAccount('recent', LIVE_STALE_MS);
  const shelves = perAccount('shelves');
  const videos = keyed((platform) =>
    loader((signal) => client.discover({ platform, kind: 'videos' }, { signal })),
  );
  const listens = loader(async (signal) => {
    const entries = (await deps.listens?.(signal)) ?? [];
    return listenedOfHistory(entries, (platform, ids) =>
      client.tracks({ platform, ids }, { signal }),
    );
  }, 0);

  TRACK_AREA.load(store);
  ALBUM_AREA.load(store);
  SETUP_DISMISSED.load(store);
  SOURCE.load(store);
  const platforms = atom((get): readonly HomePlatform[] => {
    const read = get(deps.status.state);
    if (read.status !== 'ready') return [];
    return MUSIC_PLATFORMS.flatMap((platform) => {
      const source = read.music.sources.find((item) => item.platform === platform);
      const personal = (source?.account && source.capabilities.personal) || [];
      return source &&
        (source.capabilities.discover.length || personal.length) &&
        read.music.platforms.includes(platform)
        ? [
            {
              platform,
              logo: source.brand?.logo ?? null,
              kinds: source.capabilities.discover,
              areas: source.capabilities.discoverAreas,
              personal,
              account: source.account ? (source.account.nickname ?? '') : null,
            },
          ]
        : [];
    });
  });
  const source = atom((get): HomeSource => {
    const offered = get(platforms);
    const only = offered.length === 1 ? offered[0] : undefined;
    if (only) return only.platform;
    const chosen = get(SOURCE.atom);
    return offered.some((item) => item.platform === chosen) ? chosen : 'all';
  });
  const fallbackArea = atom((get) => areaOfLocale(get(localeAtom).active));
  /**
   * 选了 `area` 时向这一家要哪个地区，null 是不要这一家。不分地区的平台按账号的地区编排，
   * 与别家排在一起时只在看缺省地区时列入
   */
  const areaIn = (
    get: Getter,
    { areas }: HomePlatform,
    area: MusicDiscoverArea,
  ): MusicDiscoverArea | null => {
    if (areas.includes(area)) return area;
    const undivided = areas.length === 1 && areas[0] === 'all';
    return undivided && (get(source) !== 'all' || area === get(fallbackArea)) ? 'all' : null;
  };
  /** 全部平台时这几类不列入：B 站的榜单是视频，别家的 MV 不与 B 站的视频混排，平台自己的分组太多 */
  const apart = (kind: MusicDiscoverKind | MusicPersonalKind, platform: MusicPlatform) =>
    kind === 'shelves' ||
    (kind === 'charts' ? platform === 'bl' : kind === 'videos' && platform !== 'bl');
  /** 这一类内容此刻要读哪几家，首选平台在最前 */
  const scopeOf = (
    get: Getter,
    kind: MusicDiscoverKind | MusicPersonalKind,
    area?: MusicDiscoverArea,
  ) => {
    const chosen = get(source);
    const scope = get(platforms).filter((item) => {
      if (chosen === 'all' ? apart(kind, item.platform) : item.platform !== chosen) return false;
      // 这三类出自平台自己的分组，照分组出时不再单列
      if (kind === 'for-you' || kind === 'album-picks' || kind === 'artist-new')
        if (chosen !== 'all' && item.personal.includes('shelves')) return false;
      return (
        (isPersonal(kind) ? item.personal.includes(kind) : item.kinds.includes(kind)) &&
        (area === undefined || areaIn(get, item, area) !== null)
      );
    });
    return preferredFirst(scope, get(PREFERRED_PLATFORM.atom), (item) => item.platform);
  };
  /** 能给这位用户推荐的那一家；没登录或给不了时没有 */
  const personalOf = (get: Getter, platform: MusicPlatform) =>
    get(platforms).find((item) => item.platform === platform && item.personal.includes('for-you'));
  const forYouAtoms = new Map<MusicPlatform, Atom<OnlineRead<readonly MusicForYouCard[]>>>();
  /** 各家的结果合成一行：有一家还在取时整行等着；都失败或这一类没有一家能给时整行不出 */
  function merged<T, R = T>(
    get: Getter,
    scope: readonly HomePlatform[],
    loaderOf: (item: HomePlatform) => Loader<T>,
    merge: (lists: readonly T[], preferred: MusicPlatform | null) => R,
  ): OnlineRead<R> {
    const reads = scope.map((item) => get(loaderOf(item).state));
    if (reads.some((read) => read.status === 'loading')) return LOADING;
    const lists = reads.flatMap((read) => (read.status === 'ready' ? [read.items] : []));
    return lists.length
      ? { status: 'ready', items: merge(lists, get(PREFERRED_PLATFORM.atom)) }
      : FAILED;
  }

  /** 因为你听了：按首选平台、所选范围与各家的账号各存一份，种子在取的时候定下 */
  const becauseMade = new Map<string, Loader<HomeBecause>>();
  const becauseOf = (get: Getter): Loader<HomeBecause> => {
    const scope = scopeOf(get, 'similar');
    const preferred = get(PREFERRED_PLATFORM.atom);
    const accounts = scope.map((item) => `${item.platform}\n${item.account}`);
    const key = [preferred, ...accounts].join('\n\n');
    const existing = becauseMade.get(key);
    if (existing) return existing;
    const created = loader(async (signal): Promise<HomeBecause> => {
      const seed = await deps.lastListened?.(signal);
      // 按取不到记，下次回到首页就会再取
      if (!seed) throw new Error('还没有收听记录');
      const seeds: MusicTrack[] = [];
      const results = await Promise.allSettled(
        scope.map(async ({ platform }) => {
          const found = await findSeed(client, platform, seed);
          if (!found) return [];
          seeds.push(found);
          return client.personal({ platform, kind: 'similar', seed: found.ref.id }, { signal });
        }),
      );
      const lists = results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      );
      const failure = results.find((result) => result.status === 'rejected');
      if (!lists.length && failure) throw failure.reason;
      const isSeed = (track: MusicTrack) =>
        seeds.some(
          (item) => item.ref.id === track.ref.id && item.ref.platform === track.ref.platform,
        );
      return { title: seed.title, tracks: mergeSimilar(lists, isSeed, preferred) };
    });
    becauseMade.set(key, created);
    return created;
  };

  const trackArea = atom((get) => {
    const chosen = get(TRACK_AREA.atom) ?? get(fallbackArea);
    return HOME_TRACK_AREAS.find((area) => area === chosen) ?? 'zh';
  });
  const albumArea = atom((get) => get(ALBUM_AREA.atom) ?? get(fallbackArea));
  /** `offered` 里此刻看的平台能分开给的地区 */
  const areasOf = (kind: 'new-tracks' | 'new-albums', offered: readonly MusicDiscoverArea[]) =>
    atom((get) => {
      const divided = scopeOf(get, kind).filter((item) => item.areas.length > 1);
      return offered.filter((area) => divided.some((item) => item.areas.includes(area)));
    });
  const available = atom((get) => get(platforms).length > 0);
  const setupOffered = atom(
    (get) =>
      get(localeAtom).active.startsWith('zh') &&
      !get(musicSourcesAtom) &&
      !get(musicUninstalledAtom) &&
      !get(SETUP_DISMISSED.atom),
  );

  /**
   * 换地区时先接着显示原来那一区，新的一区取到（或取失败）再换过去，免得整行先消失再出现
   * `chosen` 是菜单里选中的地区；返回正在显示的那一区的读取，与换地区的函数
   */
  function switcher<T extends readonly unknown[]>(
    kind: 'new-tracks' | 'new-albums',
    loaders: (platform: MusicPlatform, area: MusicDiscoverArea) => Loader<T>,
    chosen: Atom<MusicDiscoverArea>,
    save: (area: MusicDiscoverArea) => void,
    merge: (lists: readonly T[], preferred: MusicPlatform | null) => T,
  ) {
    const pinned = atom<MusicDiscoverArea | null>(null);
    return {
      shown: atom((get) => {
        const area = get(pinned) ?? get(chosen);
        return merged(
          get,
          scopeOf(get, kind, area),
          (item) => loaders(item.platform, areaIn(get, item, area) ?? area),
          merge,
        );
      }),
      async change(area: MusicDiscoverArea) {
        store.set(pinned, store.get(pinned) ?? store.get(chosen));
        save(area);
        if (active.size && store.get(available))
          await Promise.all(
            scopeOf(store.get, kind, area).map((item) =>
              loaders(item.platform, areaIn(store.get, item, area) ?? area).load(),
            ),
          );
        if (store.get(chosen) === area) store.set(pinned, null);
      },
    };
  }
  const trackSwitch = switcher(
    'new-tracks',
    tracks,
    trackArea,
    (area) => TRACK_AREA.set(store, area),
    mergeTracks,
  );
  const albumSwitch = switcher(
    'new-albums',
    albums,
    albumArea,
    (area) => ALBUM_AREA.set(store, area),
    mergeAlbums,
  );

  /** 取打开过的页面要的各类；首页关掉的行不取 */
  function loadAll() {
    if (!active.size || !store.get(available)) return;
    const hidden = store.get(homeHiddenSectionsAtom);
    const discover = active.has('discover');
    const home = (section: HomeSection) => active.has('home') && !hidden.includes(section);
    const load = (
      kind: MusicDiscoverKind,
      loaders: (platform: MusicPlatform, area: MusicDiscoverArea) => { load(): Promise<void> },
      area?: MusicDiscoverArea,
    ) => {
      for (const item of scopeOf(store.get, kind, area))
        void loaders(
          item.platform,
          area === undefined ? 'all' : (areaIn(store.get, item, area) ?? area),
        ).load();
    };
    if (discover || home('new-tracks')) load('new-tracks', tracks, store.get(trackArea));
    if (discover || home('charts')) load('charts', charts);
    if (discover) {
      load('banners', banners);
      load('playlists', playlists);
      load('new-albums', albums, store.get(albumArea));
      load('videos', videos);
    }
    for (const [section, loaders] of [
      ['for-you', forYou],
      ['album-picks', albumPicks],
      ['style', style],
      ['radar', radar],
      ['artist-new', artistNew],
    ] as const)
      if (home(section)) for (const item of scopeOf(store.get, section)) void loaders(item).load();
    if (home('shelves'))
      for (const item of scopeOf(store.get, 'shelves')) void shelves(item).load();
    if (home('because') && scopeOf(store.get, 'similar').length) void becauseOf(store.get).load();
    if (home('quick')) void listens.load();
    if (home('quick') || home('recent-played'))
      for (const item of scopeOf(store.get, 'recent')) void recent(item).load();
  }
  // 状态晚到、组件刚装好、换了来源或首选平台、打开了关着的行时接着取
  // 没选过地区时缺省地区由界面语言决定，语言确定或改变后要取新地区的数据
  const stops = [
    platforms,
    source,
    PREFERRED_PLATFORM.atom,
    fallbackArea,
    homeHiddenSectionsAtom,
  ].map((input) => store.sub(input, loadAll));

  return {
    available,
    platforms,
    source,
    setupOffered,
    banners: atom((get) =>
      merged(get, scopeOf(get, 'banners'), (item) => banners(item.platform), interleave),
    ),
    charts: atom((get) =>
      merged(get, scopeOf(get, 'charts'), (item) => charts(item.platform), mergeCharts),
    ),
    playlists: atom((get) =>
      merged(get, scopeOf(get, 'playlists'), (item) => playlists(item.platform), interleave),
    ),
    forYou: atom((get) => merged(get, scopeOf(get, 'for-you'), forYou, interleave)),
    forYouOf(platform) {
      const existing = forYouAtoms.get(platform);
      if (existing) return existing;
      const created = atom((get) => {
        const item = personalOf(get, platform);
        return item ? get(forYou(item).state) : FAILED;
      });
      forYouAtoms.set(platform, created);
      return created;
    },
    loadForYou(platform) {
      const item = personalOf(store.get, platform);
      if (item) void forYou(item).load();
    },
    albumPicks: atom((get) =>
      merged(get, scopeOf(get, 'album-picks'), albumPicks, mergeAlbumPicks),
    ),
    style: atom((get) => merged(get, scopeOf(get, 'style'), style, mergeStyle)),
    radar: atom((get) => merged(get, scopeOf(get, 'radar'), radar, interleave)),
    artistNew: atom((get) => merged(get, scopeOf(get, 'artist-new'), artistNew, mergeArtistNew)),
    shelves: atom((get) => merged(get, scopeOf(get, 'shelves'), shelves, interleave)),
    recentPlayed: atom((get) => merged(get, scopeOf(get, 'recent'), recent, mergeRecentPlayed)),
    because: atom((get) => (scopeOf(get, 'similar').length ? get(becauseOf(get).state) : FAILED)),
    videos: atom((get) =>
      merged(get, scopeOf(get, 'videos'), (item) => videos(item.platform), interleave),
    ),
    trackAreas: areasOf('new-tracks', HOME_TRACK_AREAS),
    albumAreas: areasOf('new-albums', HOME_ALBUM_AREAS),
    listened: atom((get): OnlineRead<readonly HomeListened[]> => {
      const chosen = get(source);
      const shown = new Set(
        get(platforms)
          .map((item) => item.platform)
          .filter((platform) => chosen === 'all' || platform === chosen),
      );
      if (!shown.size) return { status: 'ready', items: [] };
      const own = get(listens.state);
      const cloud = scopeOf(get, 'recent').map((item) => get(recent(item).state));
      if (own.status === 'loading' || cloud.some((read) => read.status === 'loading'))
        return LOADING;
      const mine =
        own.status === 'ready' ? own.items.filter((item) => shown.has(listenedPlatform(item))) : [];
      const ownRow = !get(homeHiddenSectionsAtom).includes('recent-played');
      const lists = cloud.flatMap((read) =>
        read.status === 'ready'
          ? [
              listenedOfRecent(
                ownRow ? read.items.filter((item) => item.kind === 'track') : read.items,
              ),
            ]
          : [],
      );
      return { status: 'ready', items: mergeListened([mine, ...lists]) };
    }),
    newTracks: trackSwitch.shown,
    newAlbums: albumSwitch.shown,
    trackArea,
    albumArea,
    setSource: (next) => SOURCE.set(store, next),
    setTrackArea: (area) => void trackSwitch.change(area),
    setAlbumArea: (area) => void albumSwitch.change(area),
    dismissSetup: () => SETUP_DISMISSED.set(store, true),
    activate(page) {
      active.add(page);
      deps.status.refresh();
      loadAll();
    },
    dispose() {
      lifetime.abort();
      for (const stop of stops) stop();
    },
  };
}

const refKey = (ref: MusicRef) => `${ref.platform}:${ref.id}`;

/** 全是 Apple Music 的榜时画成封面图块：它们有自己的封面，图块上不写曲目 */
export const chartsAsCovers = (charts: readonly MusicChart[]): boolean =>
  charts.every(({ chart }) => chart.ref.platform === 'am');

/**
 * 榜单的次序：第一名已在前面的榜里当过第一的，排到第一屏之后，免得一屏几张卡的第一名都一样
 * 画成封面图块时保持平台给的次序。`first` 是第一屏整张露出的卡数
 */
export function orderCharts(charts: readonly MusicChart[], first: number): MusicChart[] {
  if (chartsAsCovers(charts)) return [...charts];
  const seen = new Set<string>();
  const fresh: MusicChart[] = [];
  const again: MusicChart[] = [];
  for (const chart of charts) {
    const lead = chart.entries[0];
    const key = lead ? refKey(lead.track.ref) : null;
    (key && seen.has(key) ? again : fresh).push(chart);
    if (key) seen.add(key);
  }
  return [...fresh.slice(0, first), ...again, ...fresh.slice(first)];
}

/** 新歌速递去掉横幅指向的歌与第一屏榜单卡露出的几首，留 `HOME_NEW_TRACK_COUNT` 首 */
export function freshTracks(
  tracks: readonly MusicTrack[],
  banners: readonly MusicBanner[],
  shownCharts: readonly MusicChart[],
): MusicTrack[] {
  const shown = new Set([
    ...banners.flatMap((item) => (item.target.kind === 'track' ? [refKey(bannerRef(item))] : [])),
    ...shownCharts.flatMap((chart) => chart.entries.map((entry) => refKey(entry.track.ref))),
  ]);
  return tracks.filter((track) => !shown.has(refKey(track.ref))).slice(0, HOME_NEW_TRACK_COUNT);
}
