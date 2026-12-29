import { Provider, useAtomValue } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppServices } from '../../src/app/services.ts';
import { startupOverlay } from '../../src/app/startupOverlay.ts';
import { bindService } from '../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../src/kit/useService.ts';
import type { OnlineResume } from '../../src/library/search/online/OnlineResults.tsx';
import { FavoritesPage } from '../../src/library/favorites/FavoritesPage.tsx';
import { onlinePlayKey, type OnlinePlay } from '../../src/library/search/online/onlinePlay.ts';
import { useSearchSession } from '../../src/library/search/searchContext.ts';
import { SearchPage } from '../../src/library/search/SearchPage.tsx';
import { SearchRoot } from '../../src/library/search/SearchRoot.tsx';
import { searchKey, startSearchServices } from '../../src/library/search/searchServices.ts';
import { startOnlineSearch } from '../../src/library/search/online/onlineSearch.ts';
import {
  artistAlbumSearchKey,
  startArtistAlbumSearch,
} from '../../src/library/online/artistAlbumSearch.ts';
import { artistAlbumsKey, startArtistAlbums } from '../../src/library/online/artistAlbums.ts';
import { OnlineAlbumsPage } from '../../src/library/online/OnlineAlbumsPage.tsx';
import { OnlineListPage } from '../../src/library/online/OnlineListPage.tsx';
import { historyAtom } from '../../src/nav/navHistory.ts';
import { onlineListSubject, SEARCH_CATEGORIES } from '../../src/nav/places.ts';
import { CommandsContext } from '../../src/nav/useCommand.ts';
import { PageEntryContext } from '../../src/nav/usePageSnapshot.ts';
import { onlineFavoritesKey, startOnlineFavorites } from '../../src/playback/onlineFavorites.ts';
import { onlineListsKey, startOnlineLists } from '../../src/playback/onlineLists.ts';
import { motionCoversKey, startMotionCovers } from '../../src/covers/motionCover.ts';
import { startOnlineTracks } from '../../src/playback/onlineTracks.ts';
import {
  favoriteKeyOf,
  type FavoriteEntry,
  type FavoriteKeyRow,
  type FavoriteKind,
  type FavoriteWriteRequest,
} from '../../src/server/musicFavorites.ts';
import { onlineAddress } from '../../src/server/onlineAddress.ts';
import { OnlineMusicSection } from '../../src/settings/OnlineMusicSection.tsx';
import { SettingsPage } from '../../src/settings/SettingsPage.tsx';
import {
  MusicClientError,
  musicClientKey,
  type MusicClient,
} from '../../src/playback/musicClient.ts';
import { accountFavoritesKey, startAccountFavorites } from '../../src/playback/accountFavorites.ts';
import { playReportsKey, startPlayReports } from '../../src/playback/playReports.ts';
import { appleMusicKey, startAppleMusic } from '../../src/playback/appleMusic.ts';
import { musicComponentsKey, startMusicComponents } from '../../src/playback/musicComponents.ts';
import { musicStatusKey, startMusicStatus } from '../../src/playback/musicStatus.ts';
import { networkProxyKey } from '../../src/server/networkProxy.ts';
import { SYSTEM_PROXY, type ProxySetting } from '../../src/server/networkProxyProtocol.ts';
import {
  musicUninstallKey,
  type MusicUninstallService,
  type UninstallStep,
} from '../../src/playback/musicUninstall.ts';
import { MUSIC_UNINSTALL_STEPS } from '../../src/server/musicUninstall.ts';
import { MusicComponentsCard } from '../../src/settings/MusicComponentsCard.tsx';
import type {
  MusicFailureCode,
  MusicListKind,
  MusicListOwners,
  MusicSearchItems,
  MusicSearchKind,
  MusicSearchResult,
  MusicStatus,
} from '../../src/server/musicProtocol.ts';
import type { MusicLxHealth, MusicLxSource } from '../../src/server/musicLxSources.ts';
import type { MusicAlbum, MusicPlatform } from '../../src/server/musicObjects.ts';
import type { MusicSourceAccount, MusicSourceCapabilities } from '../../src/server/musicSource.ts';
import {
  onlineSourcesKey,
  startOnlineSources,
} from '../../src/library/search/online/onlineSources.ts';
import type { NcmComponentState } from '../../src/server/ncmComponent.ts';
import { createModuleUpdate, moduleEntry, packagedModule } from './moduleEntries.ts';
import { EditContextMenu } from '../../src/kit/edit-menu/EditContextMenu.tsx';
import { TablePreviewContext } from '../../src/table/tableContext.ts';
import type { TableTrack } from '../../src/table/tableItems.ts';
import { ThemeRoot } from '../../src/theme/ThemeRoot.tsx';
import { createAppleHarness } from './appleHarness.ts';
import { artistAlbumCatalog } from './artistAlbums.ts';
import { OnlineResultsHarness } from './OnlineResultsHarness.tsx';
import { OnlineSongHarness } from './OnlineSongHarness.tsx';
import {
  musicAlbum,
  musicAlbumAbout,
  musicArtist,
  musicPlaylist,
  musicStatusSources,
  musicTrack,
} from './music.ts';

// 浏览器测试用的在线结果试验页：搜索结果页的在线音乐范围单独挂出来，音乐客户端换成页面里的替身
//
// 地址栏参数：
// - `ncm=missing`：组件未装，搜索答 not-installed；安装开始后，每查询一次进度就增加一截，增满即装好
// - `results=empty`：各类都没有结果；`results=fail`：每一类的第一次搜索答超时，重试即成功；`category` 是起始分类
// - `view=settings`：挂设置里「在线音乐」一组。`account=signed-in` 起始已登录，扫码后第二次查状态即登录成功；
//   `status=pending` 时服务状态一直不答；`unblock=fail` 时改解灰答超时
// - 单击结果里的专辑、艺人、歌单图块进入在线列表页。`list=<种类>:<ID>` 直接从那张列表开始，
//   `window.__onlineBack()` 后退，`window.__onlineGo()` 离开列表页（试验页显示结果）
// - 在线列表：ID 404 答不存在；`lists=fail` 时每张的第一次答限流，重试即成功；歌单每页 20 首，其余一次给完；
//   艺人的热门歌曲 12 首，`tops=many` 时 50 首
// - 艺人专辑：ID 404 答不存在。每页 20 张，一位艺人 30 张，涵盖各类型与版本分类。
//   `albums=empty` 没有专辑；`albums=bare` 上游不给种类与曲数；`albums=fail` 每位艺人的第一次答限流，重试即成功；
//   `albums=failmore` 第二页的第一次答限流；`albums=hang` 第二页一直不答（专辑取不完）；
//   `albums=many` 有 1500 张，每页 200 张。搜索词是「Nujabes 关键词」的专辑搜索，答这位艺人的专辑，加一张别人的同名专辑，
//   并记进 `window.__onlineLog` 的 `artist-album-search`
// - `list=album:5200` 的专辑有两张碟与一支 MV；`list=album:5100` 的专辑署名有 12 位艺术家，`list=playlist:6100` 的歌单简介有六段
// - `lx=hosted`：lxserver 装好，可选来源有其他平台。`lxsources=none` 时托管的 lxserver 里没有音源，
//   `lxsources=checked` 时启用着的音源已有检测结果。`lxcheck=hold` 时检测一直不答，`lxcheck=fail` 时检测请求失败
// - `tracks=many`：网易云搜曲目答 300 首（总数照报），超过筛选时预取的上限
// - `platformfail=<平台>`：那个平台的搜索一律答上游不可用。其他平台的搜索只答曲目，别的类别答不支持
// - `qq=package`：QQ 音乐由来源包提供，能力同网易云，能扫码登录；扫码后第二次查状态即登录成功，登上的账号是会员
// - `kg=package`：酷狗由来源包提供。没登录时只能登录，登录后能力同网易云；登录过程同上，登上的账号不是会员
// - `bl=package`：哔哩哔哩由来源包提供，能力同网易云，另声明曲目是视频；登录过程同上，登上的账号不报告会员状态。
//   搜曲目答 6 个视频，搜歌单答 1 个 3P 的多 P 视频（ID `BV9`），其他类别答空
// - 起播、入队、取列表、取艺人专辑、登录与设置的请求记进 `window.__onlineLog`
// - `view=flyout`：只挂搜索下拉，点「搜索」打开；在线结果用同一个替身，单击在线艺人、专辑进入在线列表页
// - `view=favorites`：挂收藏页；`favorites=track:<ID>,album:<ID>,…` 预置本地收藏
// - `view=page`：挂整个搜索结果页（查询词 Nujabes），媒体库一侧是宿主替身的空库
// - `view=components`：挂「关于」里的「在线音乐模块」卡。卸载记进日志，组件随即变成没装；
//   `uninstall=<步骤>` 时卸载停在那一步，什么也不删。给了 `qq`、`kg`、`bl` 时卡里也列出对应的来源包；
//   `update=available` 时网易云有新版本，`update=load` 时新版本加载不了、仍用旧版本；
//   `ncm=broken` 时唯一的版本加载不了

const PAGE = 20;
const ALBUM_PAGE = 20;
/** 1×1 的透明 PNG，当二维码 */
const QR_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const SIZE = 17_465_672;
/** 酷狗没登录时只能登录，与酷狗来源包的声明相同 */
const KUGOU_SIGNED_OUT: MusicSourceCapabilities = {
  search: [],
  tracks: false,
  lists: [],
  artistAlbums: false,
  discover: [],
  discoverAreas: [],
  login: true,
  qualities: [],
};

const DATA: { readonly [K in MusicSearchKind]: readonly MusicSearchItems[K][] } = {
  track: Array.from({ length: 45 }, (_, index) =>
    musicTrack(String(1000 + index), {
      title: `Track ${String(index + 1).padStart(2, '0')}`,
      access: index === 1 ? 'vip' : index === 2 ? 'unavailable' : 'free',
      qualities: index % 3 === 0 ? ['128k', '320k', 'flac'] : ['128k', '320k'],
    }),
  ),
  album: Array.from({ length: 12 }, (_, index) => musicAlbum(String(2000 + index))),
  artist: [
    musicArtist('3000', { name: 'Nujabes' }),
    ...Array.from({ length: 11 }, (_, index) => musicArtist(String(3001 + index))),
  ],
  playlist: Array.from({ length: 9 }, (_, index) => musicPlaylist(String(4000 + index))),
  mv: Array.from({ length: 3 }, (_, index) =>
    musicTrack(`mv_${7000 + index}`, { title: `MV ${index + 1}`, album: null, access: null }),
  ),
};

/** `tracks=many` 时的曲目：300 首，音质与 DATA 一样每隔两首一首无损 */
const MANY_TRACKS = Array.from({ length: 300 }, (_, index) =>
  musicTrack(String(10000 + index), {
    title: `Track ${String(index + 1).padStart(3, '0')}`,
    qualities: index % 3 === 0 ? ['128k', '320k', 'flac'] : ['128k', '320k'],
  }),
);

/** 哔哩哔哩的搜索结果：曲目都是视频，歌单是多 P 视频；头像借用二维码那张透明图 */
const BILI: { readonly [K in MusicSearchKind]: readonly MusicSearchItems[K][] } = {
  track: Array.from({ length: 6 }, (_, index) =>
    musicTrack(`BV${index + 1}_1`, {
      ref: { platform: 'bl', id: `BV${index + 1}_1` },
      title: `BL Video ${index + 1}`,
      artists: [{ ref: null, name: `UP ${index + 1}`, avatar: QR_IMAGE }],
      album: null,
      access: null,
      playCount: 12_000 * (index + 1),
      releaseDate: '2026-06-01',
      video: { qualities: [720] },
    }),
  ),
  album: [],
  artist: [],
  mv: [],
  playlist: [
    musicPlaylist('BV9', {
      ref: { platform: 'bl', id: 'BV9' },
      title: 'BL Live',
      trackCount: 3,
      playCount: 50_000,
      video: {
        owner: { ref: null, name: 'UP 9', avatar: QR_IMAGE },
        durationMs: 5_400_000,
        releaseDate: '2026-06-01',
      },
    }),
  ],
};

/**
 * 其他平台（经 lxserver）的曲目：25 首，没有会员与无版权标记，署名与专辑没有平台 ID，
 * 平台不给总数；标题带平台名，好和网易云的结果区分
 */
const otherData = (
  platform: MusicPlatform,
): { readonly [K in MusicSearchKind]: readonly MusicSearchItems[K][] } => ({
  track: Array.from({ length: 25 }, (_, index) =>
    musicTrack(`${platform}${index + 1}`, {
      ref: { platform, id: `${platform}${index + 1}` },
      title: `${platform.toUpperCase()} Track ${String(index + 1).padStart(2, '0')}`,
      artists: [{ ref: null, name: 'Nujabes' }],
      album: { ref: null, title: 'Modal Soul' },
      access: null,
    }),
  ),
  album: [],
  artist: [],
  playlist: [],
  mv: [],
});

/** `albums=many`：一位艺人 1500 张专辑，每页 200 张，页面自动取到 1000 张，往下滚才续取 */
const MANY_ALBUMS = Array.from({ length: 1500 }, (_, index) =>
  musicAlbum(String(8000 + index), {
    title: `Many ${String(index + 1).padStart(4, '0')}`,
    releaseDate: `${2024 - Math.floor(index / 100)}-05-20`,
    trackCount: 12,
    artists: [{ ref: { platform: 'wy', id: '3000' }, name: 'Nujabes' }],
  }),
);

/** 试验页里艺人的名字：联网搜专辑的搜索词以它开头 */
const ARTIST_NAME = 'Nujabes';

/** 搜索词是「艺人名 关键词」时答这位艺人标题含关键词的专辑，混一张别人的同名专辑；其余搜索词不管 */
function artistScopedAlbums(query: string): readonly MusicAlbum[] | null {
  if (!query.startsWith(`${ARTIST_NAME} `)) return null;
  const text = query.slice(ARTIST_NAME.length + 1).toLowerCase();
  const mine = artistAlbumCatalog('3000').filter((album) =>
    album.title.toLowerCase().includes(text),
  );
  const other = musicAlbum('9100', {
    title: `${text} (Other)`,
    artists: [{ ref: { platform: 'wy', id: '9' }, name: 'Other' }],
  });
  return [other, ...mine];
}

const LIST_SIZES: Readonly<Record<MusicListKind, number>> = {
  album: 14,
  playlist: 45,
  artist: 12,
  daily: 30,
};
/** 合辑：署名有 12 位艺术家，一行放不下 */
const CROWD_ALBUM = '5100';
/** 两张碟的专辑：前 8 首在第一张，后 6 首在第二张；另有一支 MV 与一张收录它的歌单 */
const DISC_ALBUM = '5200';
const DISC_ABOUT = musicAlbumAbout({
  videos: [musicTrack('mv1', { title: 'Feather (MV)', video: { qualities: [1080] } })],
  playlists: [musicPlaylist('6300')],
});
/** 简介很长的歌单：两行放不下 */
const LONG_PLAYLIST = '6100';
const LONG_DESCRIPTION = Array.from(
  { length: 6 },
  (_, index) =>
    `第 ${index + 1} 段：适合深夜一个人听的 Jazzy Hip Hop，从 Nujabes 到 Uyama Hiroto，再到 Fat Jon 和 Emancipator。`,
).join('\n');

const OWNERS: { readonly [K in MusicListKind]: (id: string) => MusicListOwners[K] } = {
  album: (id) =>
    DATA.album.find((item) => item.ref.id === id) ??
    musicAlbum(id, {
      title: id === CROWD_ALBUM ? 'Various Hits' : 'Modal Soul',
      trackCount: LIST_SIZES.album,
      ...(id === CROWD_ALBUM
        ? {
            artists: Array.from({ length: 12 }, (_, index) => ({
              ref: { platform: 'wy' as const, id: String(7001 + index) },
              name: `Artist ${String(index + 1).padStart(2, '0')}`,
            })),
          }
        : {}),
    }),
  playlist: (id) =>
    BILI.playlist.find((item) => item.ref.id === id) ??
    DATA.playlist.find((item) => item.ref.id === id) ??
    musicPlaylist(id, {
      title: '深夜 Jazzy Hip Hop',
      trackCount: LIST_SIZES.playlist,
      ...(id === LONG_PLAYLIST ? { description: LONG_DESCRIPTION } : {}),
    }),
  artist: (id) =>
    DATA.artist.find((item) => item.ref.id === id) ?? musicArtist(id, { name: 'Nujabes' }),
  daily: (id) => musicPlaylist(id, { title: '每日推荐', trackCount: LIST_SIZES.daily }),
};
/** 第 6 首无版权；时长各不相同，好核对排序 */
const listTracks = (kind: MusicListKind, id: string, size = LIST_SIZES[kind]) =>
  Array.from({ length: size }, (_, index) =>
    // 专辑署名里的艺人 ID 可以不是数字（如 `a1`）：只取其中的数字，免得整张列表的曲目 ID 都成了 NaN
    musicTrack(String(Number(id.replace(/\D/g, '') || 0) * 100 + index + 1), {
      title: `${kind} ${String(index + 1).padStart(2, '0')}`,
      durationMs: 180_000 + ((index * 7) % 13) * 10_000,
      access: index === 5 ? 'unavailable' : 'free',
    }),
  );

/** 检测各平台得到的结果：酷我可用、酷狗地址打不开、咪咕脚本没给地址、QQ 音乐没有可检测的曲目 */
const LX_CHECKS: Record<MusicPlatform, MusicLxHealth> = {
  wy: { status: 'unknown', reason: 'no-sample', message: null, ms: 0, at: 0 },
  tx: { status: 'unknown', reason: 'no-sample', message: null, ms: 0, at: 0 },
  kw: { status: 'ok', reason: null, message: null, ms: 215, at: 0 },
  kg: { status: 'failed', reason: 'unreachable', message: 'HTTP 404', ms: 80, at: 0 },
  mg: { status: 'failed', reason: 'script', message: '咪咕找不到', ms: 3100, at: 0 },
  bl: { status: 'unknown', reason: 'no-sample', message: null, ms: 0, at: 0 },
  am: { status: 'unknown', reason: 'no-sample', message: null, ms: 0, at: 0 },
};

/** 托管 lxserver 里先有的两份音源：一份启用着，一份加载失败、停用着 */
const LX_SOURCES: readonly MusicLxSource[] = [
  {
    id: '星海音乐源.js',
    name: '星海音乐源',
    version: 'v3.2.15',
    author: '万去了了',
    description: null,
    platforms: ['tx', 'kw', 'kg', 'mg'],
    enabled: true,
    failed: false,
    error: null,
    health: {},
  },
  {
    id: 'old.js',
    name: 'old.js',
    version: null,
    author: null,
    description: null,
    platforms: ['kw'],
    enabled: false,
    failed: true,
    error: 'SyntaxError: Unexpected token',
    health: {},
  },
];

/** 交给右侧卡信息页的曲目 */
const logPreview = ({ title, path }: TableTrack) => log({ kind: 'preview', title, path });

function log(entry: unknown): void {
  const list: unknown = Reflect.get(window, '__onlineLog');
  Reflect.set(window, '__onlineLog', [...(Array.isArray(list) ? list : []), entry]);
}

function fakeClient(params: URLSearchParams): MusicClient {
  let component: NcmComponentState = {
    package: { version: '4.41.1', size: SIZE, unpackedSize: 36_985_384, licenses: ['ISC', 'MIT'] },
    phase: ['missing', 'broken'].includes(params.get('ncm') ?? '') ? 'missing' : 'installed',
    received: 0,
    failure: params.get('ncm') === 'broken' ? 'load' : null,
  };
  const ncmUpdate = createModuleUpdate(params.get('update'));
  const failedOnce = new Set<MusicSearchKind>();
  const listFailed = new Set<string>();
  const albumsFailed = new Set<string>();
  const fail = (code: MusicFailureCode) => Promise.reject(new MusicClientError(code));
  const apple = createAppleHarness(log);
  const unsupported = () => Promise.reject(new Error('试验页不提供'));
  let account: MusicSourceAccount | null =
    params.get('account') === 'signed-in' ? { nickname: 'Tester', vip: null } : null;
  let qqPackage = params.get('qq') === 'package';
  let qqAccount: MusicSourceAccount | null = null;
  let kgPackage = params.get('kg') === 'package';
  let kgAccount: MusicSourceAccount | null = null;
  let blPackage = params.get('bl') === 'package';
  let blAccount: MusicSourceAccount | null = null;
  const [netease] = musicStatusSources(['wy']);
  let unblock = false;
  let checks = 0;
  // lx：missing 是组件可下载、还没装；hosted 是装好了、由后端托管；缺省是后端没登记组件
  let lx: NcmComponentState = {
    package:
      params.get('lx') === null
        ? null
        : { version: '2.1.3', size: 6_089_493, unpackedSize: 20_059_149, licenses: ['Apache-2.0'] },
    phase: params.get('lx') === 'hosted' ? 'installed' : 'missing',
    received: 0,
    failure: null,
  };
  const favorites = new Map<string, FavoriteEntry>();
  let favoriteClock = 1000;
  const favoriteEntries = () => [...favorites.values()].sort((a, b) => b.addedAt - a.addedAt);
  for (const preset of (params.get('favorites') ?? '').split(',')) {
    const [kind, id] = preset.split(':');
    if (kind === 'track' && id)
      favorites.set(favoriteKeyOf('track', { platform: 'wy', id }), {
        kind: 'track',
        item: musicTrack(id),
        addedAt: ++favoriteClock,
      });
    if (kind === 'album' && id)
      favorites.set(favoriteKeyOf('album', { platform: 'wy', id }), {
        kind: 'album',
        item: musicAlbum(id),
        addedAt: ++favoriteClock,
      });
  }
  // `lxsources=checked`：启用着的那份已经有十分钟前检测的结果（后端记着的）
  const earlier = Date.now() - 10 * 60_000;
  let sources =
    params.get('lxsources') === 'none'
      ? []
      : LX_SOURCES.map((source) =>
          params.get('lxsources') === 'checked' && source.enabled
            ? {
                ...source,
                health: {
                  kw: { ...LX_CHECKS.kw, at: earlier },
                  kg: { ...LX_CHECKS.kg, at: earlier },
                },
              }
            : source,
        );
  const listed = async (kind: string, detail: unknown, next: () => MusicLxSource[]) => {
    log({ kind, detail });
    sources = next();
    return sources;
  };
  const snapshot = (): MusicStatus => {
    const offered: MusicPlatform[] =
      params.get('sources') === 'none'
        ? []
        : lx.phase === 'installed'
          ? ['wy', 'tx', 'kw', 'kg', 'mg']
          : ['wy'];
    if (qqPackage && !offered.includes('tx')) offered.push('tx');
    if (kgPackage && !offered.includes('kg')) offered.push('kg');
    if (blPackage) offered.push('bl');
    if (params.get('apple') === 'spatial') offered.push('am');
    return {
      platforms: offered,
      ...(params.get('apple') === 'spatial' && { appleLoudness: true }),
      sources: musicStatusSources(offered, account).map((source) =>
        qqPackage && source.platform === 'tx'
          ? { ...source, module: 'qq', capabilities: netease.capabilities, account: qqAccount }
          : kgPackage && source.platform === 'kg'
            ? {
                ...source,
                module: 'kugou',
                capabilities: kgAccount ? netease.capabilities : KUGOU_SIGNED_OUT,
                account: kgAccount,
              }
            : blPackage && source.platform === 'bl'
              ? {
                  ...source,
                  module: 'bilibili',
                  // 各平台的能力是后端各自读出来的，分类表不与网易云共用一个数组
                  capabilities: {
                    ...netease.capabilities,
                    search: [...netease.capabilities.search],
                    videos: true,
                  },
                  account: blAccount,
                }
              : source.platform === 'am'
                ? {
                    ...source,
                    module: 'apple',
                    capabilities: {
                      ...source.capabilities,
                      audioExtension: 'm4a',
                      mixes: ['binaural', 'downmix'],
                    },
                  }
                : source,
      ),
      ncm: component.phase === 'installed' ? 'installed' : 'missing',
      lx: lx.phase === 'installed' ? 'ready' : 'unconfigured',
      lxServer: null,
      lxHosted: lx.phase === 'installed',
      unblock,
    };
  };
  return {
    status() {
      return params.get('status') === 'pending'
        ? new Promise<MusicStatus>(() => {})
        : Promise.resolve(snapshot());
    },
    apple,
    async loginStart(platform) {
      log({ kind: 'login-start', platform });
      return { key: 'qr', image: QR_IMAGE };
    },
    async loginCheck(platform, key) {
      log({ kind: 'login-check', platform, key });
      checks += 1;
      if (checks < 2) return 'waiting';
      if (platform === 'tx') qqAccount = { nickname: 'Tester', vip: true };
      else if (platform === 'kg') kgAccount = { nickname: 'Tester', vip: false };
      else if (platform === 'bl') blAccount = { nickname: 'Tester', vip: null };
      else account = { nickname: 'Tester', vip: null };
      return 'signed-in';
    },
    async logout(platform) {
      log({ kind: 'logout', platform });
      if (platform === 'tx') qqAccount = null;
      else if (platform === 'kg') kgAccount = null;
      else if (platform === 'bl') blAccount = null;
      else account = null;
      return snapshot();
    },
    setUnblock(enabled) {
      log({ kind: 'unblock', enabled });
      if (params.get('unblock') === 'fail') return fail('timeout');
      unblock = enabled;
      return Promise.resolve(snapshot());
    },
    resolve: unsupported,
    download: unsupported,
    downloadProgress: unsupported,
    localFiles: async () => {},
    // 只认搜得到的 MV：起播前按 ID 取完整的一份
    tracks: ({ ids }) => {
      const found = DATA.mv.filter((mv) => ids.includes(mv.ref.id));
      return found.length
        ? Promise.resolve(found.map((mv) => ({ ...mv, video: { qualities: [1080] } })))
        : unsupported();
    },
    video: unsupported,
    videoStream: unsupported,
    videoShots: () => Promise.resolve(null),
    videoFormat: () => Promise.resolve(null),
    videoInfo: () => Promise.resolve(null),
    facts: () =>
      Promise.resolve({
        likes: 1_263_000,
        comments: 31_240,
        staff: [{ ref: null, name: '钱雷', roles: ['作曲', '编曲'] }],
      }),
    about: () =>
      Promise.resolve({
        genres: ['独立民谣'],
        language: '国语',
        bpm: 81,
        tags: ['治愈', '散步'],
        screen: ['综艺《某某》插曲'],
        awards: [],
        similar: DATA.track.slice(10, 14),
        playlists: DATA.playlist.slice(0, 3),
      }),
    discover: unsupported,
    personal: unsupported,
    categories: unsupported,
    category: unsupported,
    failures: unsupported,
    audioMix: unsupported,
    configureLx: unsupported,
    testLx: unsupported,
    // 试验页的包不给账号资料：账号卡只有卡头
    accountProfile: () => fail('unsupported'),
    checkIn: unsupported,
    async uninstall(input) {
      if (input.component === 'ncm') component = { ...component, phase: 'missing' };
      else if (input.component === 'qq') qqPackage = false;
      else if (input.component === 'kugou') kgPackage = false;
      else if (input.component === 'bilibili') blPackage = false;
      else lx = { ...lx, phase: 'missing' };
      if (input.favorites) favorites.clear();
      return { failed: null, restart: input.component === 'ncm' };
    },
    cacheUsage: () => Promise.resolve({ count: 0, bytes: 0 }),
    savedList: () => Promise.resolve(null),
    clearCache: () => Promise.resolve(),
    moduleCatalog: () => Promise.resolve(),
    // 网易云下载中时每读一次多一截；后端没登记、也没装的组件不列
    async components() {
      if (component.phase === 'downloading') {
        const received = Math.min(SIZE, component.received + SIZE / 4);
        component = {
          ...component,
          received,
          phase: received >= SIZE ? 'installed' : 'downloading',
        };
      }
      // 来源包装好时列出，卸载后可再下载
      return [
        ncmUpdate.of(moduleEntry('ncm', component)),
        ...(params.has('qq') ? [packagedModule('qq', qqPackage)] : []),
        ...(params.has('kg') ? [packagedModule('kugou', kgPackage)] : []),
        ...(params.has('bl') ? [packagedModule('bilibili', blPackage)] : []),
        ...(params.has('apple') ? [packagedModule('apple', true)] : []),
        moduleEntry('lxserver', lx),
      ].filter((item) => item.package !== null || item.phase !== 'missing');
    },
    // lxserver 答下载到一半，下一次读就装好了
    async install(name) {
      if (name === 'lxserver') {
        log({ kind: 'lx-install' });
        const half = { ...lx, phase: 'downloading' as const, received: 3_000_000 };
        lx = { ...lx, phase: 'installed' };
        return half;
      }
      if (component.phase === 'installed') {
        ncmUpdate.install();
        return component;
      }
      component = { ...component, phase: 'downloading', received: 0, failure: null };
      return component;
    },
    async lxSources() {
      return sources;
    },
    addLxSource(input) {
      const name = 'url' in input ? (input.url.split('/').pop() ?? '') : input.name;
      if (('script' in input ? input.script : input.url).includes('REJECT'))
        return fail('source-rejected');
      return listed('lx-add', input, () => [
        ...sources,
        { ...LX_SOURCES[1]!, id: name, name, failed: false, enabled: true, platforms: ['kg'] },
      ]);
    },
    toggleLxSource: (id, enabled) =>
      listed('lx-toggle', { id, enabled }, () =>
        sources.map((source) => (source.id === id ? { ...source, enabled } : source)),
      ),
    removeLxSource: (id) =>
      listed('lx-remove', id, () => sources.filter((source) => source.id !== id)),
    orderLxSources: (ids) =>
      listed('lx-order', ids, () =>
        ids.flatMap((id) => sources.find((source) => source.id === id) ?? []),
      ),
    // 本地收藏：存在页面里，操作记进日志
    favoriteKeys: async () => {
      const keys: { [K in FavoriteKind]: FavoriteKeyRow[] } = {
        track: [],
        album: [],
        artist: [],
        playlist: [],
      };
      for (const entry of favoriteEntries())
        keys[entry.kind].push([entry.item.ref.platform, entry.item.ref.id, entry.addedAt]);
      return keys;
    },
    async favoriteList<K extends FavoriteKind>(input: { readonly kind: K }) {
      const items = favoriteEntries().filter(
        (entry): entry is FavoriteEntry<K> => entry.kind === input.kind,
      );
      return { items, nextCursor: null, total: items.length };
    },
    // 测试台的状态里没有平台声明能读账号收藏，页面不会来要
    accountFavorites: () => Promise.reject(new MusicClientError('unsupported')),
    savedAccountFavorites: () => Promise.resolve(null),
    accountFavoriteKeys: () => Promise.reject(new MusicClientError('unsupported')),
    setAccountFavorite: () => Promise.reject(new MusicClientError('unsupported')),
    reportPlay: async () => {},
    async addFavorites<K extends FavoriteKind>(input: FavoriteWriteRequest<K>) {
      log({
        kind: 'favorite-add',
        detail: { kind: input.kind, ids: input.items.map((item) => item.ref.id) },
      });
      return input.items.map((item) => {
        const key = favoriteKeyOf(input.kind, item.ref);
        const had = favorites.get(key);
        favorites.set(key, { kind: input.kind, item, addedAt: had?.addedAt ?? ++favoriteClock });
        return { ref: item.ref, addedAt: favorites.get(key)?.addedAt ?? 0 };
      });
    },
    refreshFavorites: async () => [],
    async removeFavorites(input) {
      log({
        kind: 'favorite-remove',
        detail: { kind: input.kind, ids: input.refs.map((ref) => ref.id) },
      });
      return input.refs.filter((ref) => favorites.delete(favoriteKeyOf(input.kind, ref))).length;
    },
    async checkLxSource(id, platform) {
      log({ kind: 'lx-check', detail: { id, platform } });
      const mode = params.get('lxcheck');
      if (mode === 'fail') throw new MusicClientError('backend-unavailable');
      // 检测中的状态要停得住：一直不答
      if (mode === 'hold') return new Promise<never>(() => {});
      const result = { ...LX_CHECKS[platform], at: Date.now() };
      sources = sources.map((source) =>
        source.id === id ? { ...source, health: { ...source.health, [platform]: result } } : source,
      );
      return result;
    },
    list(input) {
      const key = `${input.kind}:${input.ref.id}`;
      log({ kind: 'list', key, cursor: input.cursor });
      if (input.ref.id === '404') return fail('not-found');
      if (params.get('lists') === 'fail' && !listFailed.has(key)) {
        listFailed.add(key);
        return fail('rate-limited');
      }
      const listed = listTracks(
        input.kind,
        input.ref.id,
        input.kind === 'artist' && params.get('tops') === 'many' ? 50 : undefined,
      );
      const all =
        input.ref.id === DISC_ALBUM
          ? listed.map((track, index) => ({ ...track, disc: index < 8 ? 1 : 2 }))
          : listed;
      const start = Number(input.cursor ?? 0);
      const end = input.kind === 'playlist' ? start + PAGE : all.length;
      return Promise.resolve({
        owner: OWNERS[input.kind](input.ref.id),
        ...(input.ref.id === DISC_ALBUM ? { about: DISC_ABOUT } : {}),
        items: all.slice(start, end),
        nextCursor: end < all.length ? String(end) : null,
        total: all.length,
        discardedCount: 0,
      });
    },
    artistAlbums(input) {
      const id = input.ref.id;
      const mode = params.get('albums');
      log({ kind: 'artist-albums', key: id, cursor: input.cursor });
      if (id === '404') return fail('not-found');
      const failKey = `${id}:${input.cursor ?? 0}`;
      const failing =
        mode === 'fail' ? input.cursor === null : mode === 'failmore' && input.cursor !== null;
      if (failing && !albumsFailed.has(failKey)) {
        albumsFailed.add(failKey);
        return fail('rate-limited');
      }
      if (mode === 'hang' && input.cursor !== null) return new Promise(() => {});
      const all =
        mode === 'empty'
          ? []
          : mode === 'many'
            ? MANY_ALBUMS
            : artistAlbumCatalog(id, mode === 'bare');
      const pageSize = mode === 'many' ? 200 : ALBUM_PAGE;
      const start = Number(input.cursor ?? 0);
      const end = start + pageSize;
      return Promise.resolve({
        items: all.slice(start, end),
        nextCursor: end < all.length ? String(end) : null,
        total: all.length,
        discardedCount: 0,
      });
    },
    dispose() {},
    search<K extends MusicSearchKind>(input: {
      readonly platform: MusicPlatform;
      readonly kind: K;
      readonly query: string;
      readonly cursor: string | null;
    }): Promise<MusicSearchResult<K>> {
      log({
        kind: 'search',
        type: input.kind,
        cursor: input.cursor,
        platform: input.platform,
      });
      if (input.platform === 'bl' && blPackage) {
        const items: readonly MusicSearchItems[K][] = BILI[input.kind];
        return Promise.resolve({ items, nextCursor: null, total: items.length, discardedCount: 0 });
      }
      if (input.platform !== 'wy') {
        // lxserver 只搜曲目；`platformfail=<平台>` 时那个平台的搜索一律答上游不可用
        if (input.kind !== 'track') return fail('unsupported');
        if (params.get('platformfail') === input.platform) return fail('upstream-unavailable');
        const everything: readonly MusicSearchItems[K][] = otherData(input.platform)[input.kind];
        const from = Number(input.cursor ?? 0);
        const to = from + PAGE;
        return Promise.resolve({
          items: everything.slice(from, to),
          nextCursor: to < everything.length ? String(to) : null,
          total: null,
          discardedCount: 0,
        });
      }
      if (component.phase !== 'installed') return fail('not-installed');
      if (params.get('results') === 'fail' && !failedOnce.has(input.kind)) {
        failedOnce.add(input.kind);
        return fail('timeout');
      }
      const scoped = input.kind === 'album' ? artistScopedAlbums(input.query) : null;
      if (scoped) log({ kind: 'artist-album-search', query: input.query });
      const source = scoped
        ? { ...DATA, album: scoped }
        : params.get('tracks') === 'many'
          ? { ...DATA, track: MANY_TRACKS }
          : DATA;
      const all: readonly MusicSearchItems[K][] =
        params.get('results') === 'empty' ? [] : source[input.kind];
      const start = Number(input.cursor ?? 0);
      const end = start + PAGE;
      return Promise.resolve({
        items: all.slice(start, end),
        nextCursor: end < all.length ? String(end) : null,
        total: all.length,
        discardedCount: 0,
      });
    },
  };
}

const recorder: OnlinePlay = {
  async play(tracks, index, source) {
    log({
      kind: 'play',
      ids: tracks.map((track) => track.ref.id),
      index,
      query: source.name,
      source: source.kind,
    });
    return true;
  },
  async queue(tracks, next) {
    log({ kind: 'queue', ids: tracks.map((track) => track.ref.id), next });
    return true;
  },
  playAround(tracks, index, source) {
    return this.play(tracks, index, source);
  },
  playAfter(first, tracks, source) {
    return this.play(typeof first === 'string' ? tracks : [first, ...tracks], 0, source);
  },
  paths: (tracks) => tracks.flatMap(({ ref }) => onlineAddress(51234, ref, '320k') ?? []),
  path: () => null,
};

/** 试验页没有侧栏搜索框：下拉以浮层形态打开，定位在这个键上 */
function SearchTrigger() {
  const session = useSearchSession();
  return (
    <button type="button" data-search-trigger onClick={() => session.show()}>
      搜索
    </button>
  );
}

export function OnlineHarness({ services }: { readonly services: AppServices }) {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const resume = useRef<OnlineResume | null>(null);
  const [parts] = useState(() => {
    const client = fakeClient(params);
    const status = startMusicStatus(services.store, client, null, async () => {});
    // 收藏保存位置跟着这里的状态：替身里的平台都不能写回账号，收藏都保存到本地收藏
    const accountFavorites = startAccountFavorites(services.store, { client, status });
    const sources = startOnlineSources(services.store, { status, client });
    const search = startOnlineSearch(
      services.store,
      client,
      undefined,
      sources.selected,
      sources.kinds,
    );
    search.setText('Nujabes');
    startOnlineTracks(services.store, client).remember(DATA.track);
    const [kind, id] = (params.get('list') ?? '').split(':');
    const start = kind === 'album' || kind === 'playlist' || kind === 'artist' ? kind : null;
    if (start && id) {
      const title = start === 'artist' ? 'Nujabes' : start === 'album' ? 'Modal Soul' : '歌单';
      const ref = { platform: 'wy', id } as const;
      services.history.navigate({
        id: 'onlineList',
        subject: onlineListSubject({ kind: start, ref, title }),
      });
    }
    if (params.get('view') === 'page')
      services.history.navigate({ id: 'search', subject: 'Nujabes' });
    // 应用里后端连上时读一次状态；只挂下拉时没有页面来读
    if (params.get('view') === 'flyout') status.refresh();
    Reflect.set(window, '__onlineBack', () => services.history.back());
    Reflect.set(window, '__onlineGo', () => services.history.navigate({ id: 'home' }));
    const steps: readonly UninstallStep[] = ['queue', ...MUSIC_UNINSTALL_STEPS, 'restart'];
    const failAt = steps.find((step) => step === params.get('uninstall')) ?? null;
    const uninstall: MusicUninstallService = {
      async uninstall(component, options) {
        log({ kind: 'uninstall', component, ...options });
        if (failAt) return failAt;
        await client.uninstall({ component, ...options });
        status.refresh();
        return null;
      },
    };
    const setup = startMusicComponents(services.store, {
      client,
      status,
      updates: { root: atom<string | null>(null), auto: atom(false) },
    });
    return {
      client,
      uninstall,
      search,
      sources,
      lists: startOnlineLists(services.store, client),
      motion: startMotionCovers(services.store, {
        lists: { lists: atom(new Map()), want: () => () => {} },
      }),
      favorites: startOnlineFavorites(services.store, client),
      albums: startArtistAlbums(services.store, client),
      albumSearch: startArtistAlbumSearch(services.store, client),
      status,
      accountFavorites,
      reports: startPlayReports(services.store, {
        client,
        status,
        failures: { checkListen: () => true },
      }),
      setup,
      apple: startAppleMusic(services.store, { client, components: setup, port: atom(1) }),
      searchServices: startSearchServices(services.store, {
        catalog: services.albums.browse,
        actions: services.trackActions,
        configWriter: services.configWriter,
        music: client,
        sources,
        findAlbum: (track) => services.albumDetail.findAlbum(track),
        stamp: () => services.ratings.stamp(),
      }),
    };
  });
  useEffect(() => startupOverlay.dismiss(), []);
  const table = useMemo(
    () =>
      serviceMap([
        ...services.bindings,
        bindService(musicClientKey, parts.client),
        bindService(musicStatusKey, parts.status),
        bindService(accountFavoritesKey, parts.accountFavorites),
        bindService(playReportsKey, parts.reports),
        bindService(musicUninstallKey, parts.uninstall),
        bindService(onlineSourcesKey, parts.sources),
        bindService(musicComponentsKey, parts.setup),
        bindService(appleMusicKey, parts.apple),
        bindService(networkProxyKey, {
          backend: { port: atom(1), failed: atom(false) },
          read: async () => SYSTEM_PROXY,
          save: async (setting: ProxySetting) => {
            log({ kind: 'proxy', ...setting });
            return setting;
          },
        }),
        bindService(onlineListsKey, parts.lists),
        bindService(motionCoversKey, parts.motion),
        bindService(onlineFavoritesKey, parts.favorites),
        bindService(artistAlbumsKey, parts.albums),
        bindService(artistAlbumSearchKey, parts.albumSearch),
        bindService(onlinePlayKey, recorder),
        bindService(searchKey, parts.searchServices),
      ]),
    [services, parts],
  );
  const initial = SEARCH_CATEGORIES.find((value) => value === params.get('category')) ?? 'all';
  const { place, entry } = useAtomValue(historyAtom, { store: services.store });
  return (
    <Provider store={services.store}>
      <ServicesContext value={table}>
        <CommandsContext value={services.commands}>
          <ThemeRoot>
            <TablePreviewContext value={logPreview}>
              <div
                data-online-harness
                data-place={place.id}
                style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}
              >
                {params.get('view') === 'settings-page' ? (
                  <SettingsPage />
                ) : params.get('view') === 'settings' ? (
                  <OnlineMusicSection />
                ) : params.get('view') === 'components' ? (
                  <MusicComponentsCard />
                ) : place.id === 'onlineList' ? (
                  <PageEntryContext value={entry}>
                    <OnlineListPage key={place.subject} place={place} />
                  </PageEntryContext>
                ) : place.id === 'onlineAlbums' ? (
                  <PageEntryContext value={entry}>
                    <OnlineAlbumsPage key={place.subject} place={place} />
                  </PageEntryContext>
                ) : place.id === 'song' ? (
                  <PageEntryContext value={entry}>
                    <OnlineSongHarness place={place} client={parts.client} />
                  </PageEntryContext>
                ) : place.id === 'search' ? (
                  <SearchRoot>
                    <PageEntryContext value={entry}>
                      <SearchPage place={place} />
                    </PageEntryContext>
                  </SearchRoot>
                ) : params.get('view') === 'favorites' ? (
                  <PageEntryContext value={entry}>
                    <FavoritesPage place={place.id === 'favorites' ? place : { id: 'favorites' }} />
                  </PageEntryContext>
                ) : params.get('view') === 'flyout' ? (
                  <SearchRoot>
                    <SearchTrigger />
                  </SearchRoot>
                ) : (
                  <OnlineResultsHarness search={parts.search} initial={initial} resume={resume} />
                )}
              </div>
            </TablePreviewContext>
            <EditContextMenu />
          </ThemeRoot>
        </CommandsContext>
      </ServicesContext>
    </Provider>
  );
}
