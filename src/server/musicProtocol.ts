import { isBrandColor, isHttpsUrl } from './musicAccount.ts';
import { MUSIC_DISCOVER_AREAS, MUSIC_DISCOVER_KINDS } from './musicDiscover.ts';
import { MUSIC_PERSONAL_KINDS } from './musicPersonal.ts';
import { FAVORITE_KINDS } from './musicFavorites.ts';
import { SPATIAL_MIXES } from './musicMix.ts';
import {
  isHttpUrl,
  isInteger,
  isMusicCursor,
  isNullableText,
  isRecord,
  isText,
  MUSIC_PLATFORMS,
  MUSIC_QUALITIES,
  readMusicAlbum,
  readMusicArtist,
  readMusicPlaylist,
  readMusicRef,
  readMusicTrack,
  type MusicAlbum,
  type MusicArtist,
  type MusicPlatform,
  type MusicPlaylist,
  type MusicQuality,
  type MusicRef,
  type MusicTrack,
} from './musicObjects.ts';
import {
  BRAND_STRIPES,
  type MusicBrandGlyph,
  type MusicSourceAccount,
  type MusicSourceBrand,
  type MusicSourcePlatform,
} from './musicSource.ts';

export const MUSIC_PROTOCOL = 1;

/** `mv` 的结果是 MV 曲目（`isMvTrack`）；曲目本身就是视频的平台没有这一类 */
export const MUSIC_SEARCH_KINDS = ['track', 'album', 'artist', 'playlist', 'mv'] as const;
export type MusicSearchKind = (typeof MUSIC_SEARCH_KINDS)[number];

export interface MusicSearchItems {
  readonly track: MusicTrack;
  readonly album: MusicAlbum;
  readonly artist: MusicArtist;
  readonly playlist: MusicPlaylist;
  readonly mv: MusicTrack;
}

export interface MusicSearchRequest {
  readonly platform: MusicPlatform;
  readonly kind: MusicSearchKind;
  readonly query: string;
  /** 上一页结果的 `nextCursor`，原样传回；null 表示第一页 */
  readonly cursor: string | null;
}

export interface MusicSearchResult<K extends MusicSearchKind = 'track'> {
  readonly items: readonly MusicSearchItems[K][];
  /** 上游自己的页码或偏移，页面不解读；非 null 只表示仍可请求下一页，不保证下一页有结果 */
  readonly nextCursor: string | null;
  /** 上游没有给出总数时为 null */
  readonly total: number | null;
  readonly discardedCount: number;
}

/** `daily` 是登录账号的每日推荐曲目，要登录；它在平台上没有对象，引用的 ID 固定为 `MUSIC_DAILY_ID` */
export const MUSIC_LIST_KINDS = ['album', 'playlist', 'artist', 'daily'] as const;
export type MusicListKind = (typeof MUSIC_LIST_KINDS)[number];
export const MUSIC_DAILY_ID = 'daily';

/** 专辑的曲目、歌单的曲目、艺人的热门曲目或每日推荐。只有歌单会续页，其余一次给全 */
export interface MusicListRequest {
  readonly kind: MusicListKind;
  readonly ref: MusicRef;
  /** 上一页结果的 `nextCursor`，原样传回；null 表示第一页 */
  readonly cursor: string | null;
}

/** 一页的曲目数加丢弃数的上限 */
export const MUSIC_LIST_LIMIT = 1000;

/** 曲目按上游顺序分页，字段同搜索结果；每一页都带上列表本身，续页时是取那一页时的状态 */
/** 各种列表本身；每日推荐用歌单的形状交出名字与封面 */
export interface MusicListOwners {
  readonly album: MusicAlbum;
  readonly playlist: MusicPlaylist;
  readonly artist: MusicArtist;
  readonly daily: MusicPlaylist;
}

export interface MusicListResult<
  K extends MusicListKind = MusicListKind,
> extends MusicSearchResult<'track'> {
  readonly owner: MusicListOwners[K];
  /** 只有专辑有，平台不给时省略 */
  readonly about?: MusicAlbumAbout;
}

/** 专辑页在曲目之外的内容。平台没给的文字为 null，没有相关专辑时是空数组 */
export interface MusicAlbumAbout {
  /** 平台写的介绍，可能有多段 */
  readonly description: string | null;
  /** 一句话的介绍，与 `description` 不同时才给 */
  readonly summary: string | null;
  readonly genre: string | null;
  /** 版权行，原样显示 */
  readonly copyright: string | null;
  /** 厂牌；平台不给时省略 */
  readonly label?: string;
  /** 整张专辑的版本或母带标记，同 `MusicAbout.editions` */
  readonly editions?: readonly string[];
  /** 这张专辑里热门曲目的 ID；平台不给时省略 */
  readonly popular?: readonly string[];
  readonly versions: readonly MusicAlbum[];
  /** 同一艺人的其他作品，含单曲与 EP */
  readonly more: readonly MusicAlbum[];
  readonly similar: readonly MusicAlbum[];
  /** 收录这张专辑里曲目的歌单 */
  readonly playlists: readonly MusicPlaylist[];
  /** 与这张专辑有关的 MV，曲目本身就是视频 */
  readonly videos: readonly MusicTrack[];
}

/** `MusicAlbumAbout` 每一组的条数上限 */
export const MUSIC_RELATED_LIMIT = 30;
/** `MusicAlbumAbout.description` 的字符数上限 */
export const MUSIC_NOTES_LIMIT = 20_000;

export const MUSIC_TRACKS_LIMIT = 100;

/** 答复只含取到的曲目，顺序不定；上游已下架或 LX 的记录已淘汰的不在其中 */
export interface MusicTracksRequest {
  readonly platform: MusicPlatform;
  /** 同一平台的曲目 ID，不重复，最多 `MUSIC_TRACKS_LIMIT` 个 */
  readonly ids: readonly string[];
}

export interface MusicDownloadRequest extends MusicResolveRequest {
  /** 平台给的音质高于这一档才下载；省略时一律下载 */
  readonly above?: MusicQuality;
}

export interface MusicResolveRequest {
  readonly ref: MusicRef;
  readonly quality: MusicQuality;
}

export interface MusicResource {
  readonly ref: MusicRef;
  readonly url: string;
  readonly requestedQuality: MusicQuality;
  /** 上游报告的音质；未分析音频内容，不据此承诺编码质量 */
  readonly actualQuality: MusicQuality | null;
  /** Unix 毫秒时间；未获知有效期时为 null，不代表永久有效 */
  readonly expiresAt: number | null;
  /** 平台自己取不到完整版本，由第三方来源补全（网易云的解灰）；这时 `actualQuality` 为 null */
  readonly unblocked: boolean;
  /** 给出这个地址的音源脚本名；只有 lxserver 答了才有，网易云没有 */
  readonly sourceName?: string;
}

const NCM_PHASES = ['missing', 'installed', 'loaded', 'failed'] as const;
const LX_PHASES = ['unconfigured', 'invalid-config', 'catalog-unavailable', 'ready'] as const;

/** 状态里的一个平台：能做什么、登录了哪个账号，以及由哪个模块提供 */
export interface MusicStatusSource extends MusicSourcePlatform {
  /** `ncm`、`lxserver` 或来源包的名字 */
  readonly module: string;
}

export interface MusicStatus {
  /** 本地音频路由支持为 Apple Music 歌曲提供 ReplayGain 信息 */
  readonly appleLoudness?: true;
  /**
   * 现在能用的平台，即 `sources` 里没标 `unavailable` 的各项。
   * 网易云组件加载失败时仍列出网易云，下一次请求会重新加载
   */
  readonly platforms: readonly MusicPlatform[];
  /** 装好的包提供的平台，含此刻用不了的 */
  readonly sources: readonly MusicStatusSource[];
  /** installed 表示组件已下载，第一次用到网易云时才加载 */
  readonly ncm: (typeof NCM_PHASES)[number];
  /** ready 仅表示配置与本地记录可用，尚未探测上游或音源脚本 */
  readonly lx: (typeof LX_PHASES)[number];
  /** 已保存的自建 lxserver 连接，配置文件不存在或无效时为 null。令牌只表明是否已设置 */
  readonly lxServer: {
    readonly url: string;
    readonly username: string | null;
    readonly hasToken: boolean;
  } | null;
  /** 走后端托管的 lxserver：没有自建配置，且组件已安装好。此时 `lxServer` 为 null */
  readonly lxHosted: boolean;
  /** 是否用第三方来源补全网易云里无法播放的曲目 */
  readonly unblock: boolean;
}

/**
 * 保存 lxserver 连接。`url` 为 null 时删除连接。`username` 为 null 表示不登录 lxserver。
 * 省略 `userToken` 时沿用已保存的令牌。只有服务地址的源不变时才可以省略，令牌不会发给另一台服务器
 */
export type MusicLxConfigRequest =
  | { readonly url: null }
  | { readonly url: string; readonly username: string | null; readonly userToken?: string };

/** 测试连接：none 是没设置用户名与令牌，valid 与 invalid 是 lxserver 对令牌的判断 */
export const MUSIC_LX_AUTH = ['none', 'valid', 'invalid'] as const;
export type MusicLxAuth = (typeof MUSIC_LX_AUTH)[number];

export const MUSIC_LOGIN_STATES = ['waiting', 'scanned', 'expired', 'signed-in'] as const;
export type MusicLoginState = (typeof MUSIC_LOGIN_STATES)[number];

/** 网易云扫码登录的二维码 */
export interface MusicLoginCode {
  /** 交回 `/music/login-check` 查询扫码状态；二维码过期后作废 */
  readonly key: string;
  /** PNG 图片的 data URL */
  readonly image: string;
}

/** 宿主可能连续打开整批曲目后才补发计数，需保留足够的失败记录逐项核对 */
export const MUSIC_FAILURE_LIMIT = 128;

/**
 * 音频路由打开占位地址时的一次失败。入队时 fb2k 也会打开该地址，因此有记录不代表这首曲目已被跳过。
 * `seq` 严格递增，且不小于记录时的毫秒时间，后端重启后序号也接着变大。
 * 页面保存已收到的最大 `seq`，下次只请求它之后的记录
 */
export interface MusicStreamFailure {
  readonly seq: number;
  readonly ref: MusicRef;
  readonly code: MusicFailureCode;
  /** Unix 毫秒时间 */
  readonly at: number;
}

/**
 * 音频路由打开占位地址时读的是哪一份音频。第三方补全的与已下载的本地文件每次打开都记录一条；
 * 平台自己的，只在这首曲目上一条记录不是它时才记一条。序号与失败记录共用
 */
export interface MusicStreamSource {
  readonly seq: number;
  readonly ref: MusicRef;
  /** 地址由第三方补全 */
  readonly unblocked: boolean;
  /** 读的是已下载的本地文件 */
  readonly local?: true;
  /** Unix 毫秒时间 */
  readonly at: number;
}

export interface MusicStreamFailures {
  /** 最新一条失败或来源记录的序号；后端启动以来都没有时为 0 */
  readonly latest: number;
  /** 序号大于请求里 `after` 的记录，从旧到新；后端只保留最近 `MUSIC_FAILURE_LIMIT` 条 */
  readonly items: readonly MusicStreamFailure[];
  /** 同上，来源记录也只保留最近 `MUSIC_FAILURE_LIMIT` 条 */
  readonly sources: readonly MusicStreamSource[];
}

export type MusicFailureCode =
  | 'invalid-request'
  | 'not-configured'
  | 'not-installed'
  | 'invalid-config'
  | 'catalog-unavailable'
  | 'track-missing'
  | 'not-found'
  | 'cancelled'
  | 'timeout'
  | 'authentication'
  /** 登录仍有效，平台要求重新登录后才放行这项操作 */
  | 'reauth-required'
  | 'terms-required'
  | 'upstream-unavailable'
  /** 上游答「操作频繁」一类的限流。冷却期间后端不再为元数据请求向上游发起查询 */
  | 'rate-limited'
  /** 上游的播放许可未通过，例如设备数量达到上限 */
  | 'license-refused'
  | 'invalid-upstream'
  | 'unplayable'
  | 'audio-too-large'
  | 'no-compatible-audio'
  | 'membership-required'
  | 'unblock-missing'
  | 'settings-unavailable'
  /** 导入的音源脚本不可用：它不支持网易云以外的平台、需要放开 VM，或被 lxserver 拒收 */
  | 'source-rejected'
  /** 本地收藏已满，需先取消一些收藏才能继续添加 */
  | 'favorites-full'
  /** 平台要求安全验证（如酷狗答 20028），通过之前取不到地址 */
  | 'verification-required'
  | 'unsupported';

export type MusicReply<T> =
  | { readonly protocol: typeof MUSIC_PROTOCOL; readonly success: true; readonly data: T }
  | {
      readonly protocol: typeof MUSIC_PROTOCOL;
      readonly success: false;
      readonly error: { readonly code: MusicFailureCode; readonly message: string };
    };

const SEARCH_ITEM_READERS: {
  readonly [K in MusicSearchKind]: (value: unknown) => MusicSearchItems[K] | null;
} = {
  track: readMusicTrack,
  album: readMusicAlbum,
  artist: readMusicArtist,
  playlist: readMusicPlaylist,
  mv: readMusicTrack,
};

const LIST_OWNER_READERS: {
  readonly [K in MusicListKind]: (value: unknown) => MusicListOwners[K] | null;
} = {
  album: readMusicAlbum,
  playlist: readMusicPlaylist,
  artist: readMusicArtist,
  daily: readMusicPlaylist,
};

/** 数组里的值都在 `all` 里且不重复时，按 `all` 的次序交出；否则答 null */
function subset<T>(value: unknown, all: readonly T[]): T[] | null {
  if (!Array.isArray(value)) return null;
  const picked = all.filter((item) => value.includes(item));
  return picked.length === value.length ? picked : null;
}

function readPlaylistWrites(value: unknown): { readonly nameLimit: number } | null {
  return isRecord(value) && isInteger(value.nameLimit, 1) ? { nameLimit: value.nameLimit } : null;
}

function readAccount(value: unknown): MusicSourceAccount | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !isNullableText(value.nickname)) return undefined;
  if (!(value.vip === null || typeof value.vip === 'boolean')) return undefined;
  return { nickname: value.nickname, vip: value.vip };
}

/** 省略时答空数组；道数或颜色不对时答 null */
function readStripes(value: unknown): readonly string[] | null {
  if (value === undefined) return [];
  return Array.isArray(value) && value.length === BRAND_STRIPES && value.every(isBrandColor)
    ? value
    : null;
}

const VIEW_BOX = /^\d+(\.\d+)?( \d+(\.\d+)?){3}$/;
const PATH = /^[MLHVCSQTAZE\d\s.,+-]{1,16384}$/i;

/** 路径只收 SVG 的绘制命令与数字（可带指数）；省略时答 undefined，格式不对时答 null */
function readGlyph(value: unknown): MusicBrandGlyph | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || typeof value.viewBox !== 'string' || typeof value.path !== 'string')
    return null;
  const { viewBox, path } = value;
  return VIEW_BOX.test(viewBox) && PATH.test(path) ? { viewBox, path } : null;
}

/** 省略时答 undefined；有一项不对时答 null */
function readEditions(
  value: unknown,
): Readonly<Record<string, MusicBrandGlyph>> | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const editions: Record<string, MusicBrandGlyph> = {};
  for (const [name, given] of Object.entries(value)) {
    const glyph = readGlyph(given);
    if (!glyph) return null;
    editions[name] = glyph;
  }
  return editions;
}

function readBrand(value: unknown): MusicSourceBrand | null | undefined {
  if (value === undefined) return null;
  if (!isRecord(value) || !isBrandColor(value.color) || !isHttpsUrl(value.logo)) return undefined;
  const stripes = readStripes(value.stripes);
  const lossless = readGlyph(value.lossless);
  const lossy = readGlyph(value.lossy);
  const editions = readEditions(value.editions);
  if (!stripes || lossless === null || lossy === null || editions === null) return undefined;
  return {
    color: value.color,
    logo: value.logo,
    ...(stripes.length ? { stripes } : {}),
    ...(lossless ? { lossless } : {}),
    ...(lossy ? { lossy } : {}),
    ...(editions ? { editions } : {}),
  };
}

function readStatusSource(value: unknown): MusicStatusSource | null {
  if (!isRecord(value) || !isRecord(value.capabilities)) return null;
  const platform = MUSIC_PLATFORMS.find((item) => item === value.platform);
  const given = value.capabilities;
  const search = subset(given.search, MUSIC_SEARCH_KINDS);
  const lists = subset(given.lists, MUSIC_LIST_KINDS);
  const discover = subset(given.discover, MUSIC_DISCOVER_KINDS);
  const discoverAreas = subset(given.discoverAreas, MUSIC_DISCOVER_AREAS);
  const qualities = subset(given.qualities, MUSIC_QUALITIES);
  const favorites = given.favorites === undefined ? [] : subset(given.favorites, FAVORITE_KINDS);
  const library = given.library === undefined ? [] : subset(given.library, FAVORITE_KINDS);
  const favoriteWrites =
    given.favoriteWrites === undefined ? [] : subset(given.favoriteWrites, FAVORITE_KINDS);
  const playlists = given.playlists === undefined ? undefined : readPlaylistWrites(given.playlists);
  const personal = given.personal === undefined ? [] : subset(given.personal, MUSIC_PERSONAL_KINDS);
  const account = readAccount(value.account);
  const brand = readBrand(value.brand);
  const extension = given.audioExtension;
  const mixes = given.mixes === undefined ? [] : subset(given.mixes, SPATIAL_MIXES);
  const unavailable = MUSIC_FAILURE_CODES.find((code) => code === value.unavailable);
  if (
    !platform ||
    !(value.unavailable === undefined || unavailable) ||
    !(extension === undefined || extension === 'm4a') ||
    !mixes ||
    (mixes.length > 0 && (platform !== 'am' || extension !== 'm4a')) ||
    !(given.categories === undefined || given.categories === true) ||
    !(given.videos === undefined || given.videos === true) ||
    !(given.playReports === undefined || given.playReports === true) ||
    !(given.download === undefined || given.download === true) ||
    typeof value.module !== 'string' ||
    !/^[a-z]{2,16}$/.test(value.module) ||
    !search ||
    !lists ||
    !discover ||
    !discoverAreas ||
    !qualities ||
    !favorites ||
    !library ||
    !favoriteWrites ||
    playlists === null ||
    !personal ||
    typeof given.tracks !== 'boolean' ||
    typeof given.artistAlbums !== 'boolean' ||
    typeof given.login !== 'boolean' ||
    account === undefined ||
    brand === undefined
  )
    return null;
  return {
    platform,
    module: value.module,
    capabilities: {
      search,
      tracks: given.tracks,
      lists,
      artistAlbums: given.artistAlbums,
      discover,
      discoverAreas,
      login: given.login,
      qualities,
      ...(extension ? { audioExtension: extension } : {}),
      ...(mixes.length ? { mixes } : {}),
      ...(given.categories ? { categories: true } : {}),
      ...(given.videos ? { videos: true } : {}),
      ...(favorites.length ? { favorites } : {}),
      ...(library.length ? { library } : {}),
      ...(favoriteWrites.length ? { favoriteWrites } : {}),
      ...(playlists ? { playlists } : {}),
      ...(given.playReports ? { playReports: true } : {}),
      ...(given.download ? { download: true } : {}),
      ...(personal.length ? { personal } : {}),
    },
    account,
    ...(brand ? { brand } : {}),
    ...(unavailable ? { unavailable } : {}),
  };
}

/** 状态里提供这个平台的那一项；没有提供时为 null */
export function statusSource(
  music: MusicStatus,
  platform: MusicPlatform,
): MusicStatusSource | null {
  return music.sources.find((source) => source.platform === platform) ?? null;
}

export function readMusicStatus(value: unknown): MusicStatus | null {
  if (!isRecord(value) || !Array.isArray(value.platforms) || !Array.isArray(value.sources))
    return null;
  const offered = value.platforms;
  const platforms = MUSIC_PLATFORMS.filter((item) => offered.includes(item));
  const ncm = NCM_PHASES.find((item) => item === value.ncm);
  const lx = LX_PHASES.find((item) => item === value.lx);
  if (platforms.length !== offered.length || !ncm || !lx) return null;
  // 网易云只由 NCM 提供；其余平台由来源包或 LX 提供，LX 没就绪时也可能有。酷我与咪咕只有 LX 提供，
  // 所以 LX 就绪时总有网易云以外的平台
  if (platforms.includes('wy') !== (ncm !== 'missing')) return null;
  if (lx === 'ready' && !platforms.some((item) => item !== 'wy')) return null;
  const sources: MusicStatusSource[] = [];
  for (const item of value.sources) {
    const source = readStatusSource(item);
    const known = (other: MusicStatusSource) => other.platform === source?.platform;
    if (!source || sources.some(known)) return null;
    if (platforms.includes(source.platform) === Boolean(source.unavailable)) return null;
    sources.push(source);
  }
  // 两边的平台都不重复，能用的数目相等就是 `platforms` 正好是没标不可用的那几项
  if (sources.filter((source) => !source.unavailable).length !== platforms.length) return null;
  const server = value.lxServer;
  let lxServer: MusicStatus['lxServer'] = null;
  if (server !== null) {
    if (!isRecord(server) || !isHttpUrl(server.url) || !isNullableText(server.username))
      return null;
    if (typeof server.hasToken !== 'boolean') return null;
    lxServer = { url: server.url, username: server.username, hasToken: server.hasToken };
  }
  // 自建的配置读得出来或走托管，才有记录可读或已就绪
  const connected = lx === 'ready' || lx === 'catalog-unavailable';
  if (typeof value.lxHosted !== 'boolean' || (value.lxHosted && !connected)) return null;
  if ((lxServer !== null) !== (connected && !value.lxHosted)) return null;
  if (typeof value.unblock !== 'boolean') return null;
  return {
    platforms,
    sources,
    ncm,
    lx,
    lxServer,
    lxHosted: value.lxHosted,
    unblock: value.unblock,
    ...(value.appleLoudness === true && { appleLoudness: true }),
  };
}

export function readMusicLxAuth(value: unknown): MusicLxAuth | null {
  return isRecord(value) ? (MUSIC_LX_AUTH.find((item) => item === value.auth) ?? null) : null;
}

export function readMusicLoginCode(value: unknown): MusicLoginCode | null {
  if (
    !isRecord(value) ||
    !isText(value.key, 256) ||
    typeof value.image !== 'string' ||
    !value.image.startsWith('data:image/png;base64,') ||
    value.image.length > 65536
  )
    return null;
  return { key: value.key, image: value.image };
}

export function readMusicLoginState(value: unknown): MusicLoginState | null {
  return isRecord(value) ? (MUSIC_LOGIN_STATES.find((item) => item === value.state) ?? null) : null;
}

export function readPage<T extends { readonly ref: MusicRef }>(
  value: unknown,
  read: (item: unknown) => T | null,
  limit: number,
) {
  if (
    !isRecord(value) ||
    !isInteger(value.discardedCount) ||
    !(value.total === null || isInteger(value.total)) ||
    !(value.nextCursor === null || isMusicCursor(value.nextCursor)) ||
    !Array.isArray(value.items) ||
    value.items.length + value.discardedCount > limit ||
    (value.items.length === 0 && value.discardedCount !== 0)
  )
    return null;
  const items: T[] = [];
  const seen = new Set<string>();
  for (const raw of value.items) {
    const item = read(raw);
    if (!item) return null;
    const key = JSON.stringify([item.ref.platform, item.ref.id]);
    if (seen.has(key)) return null;
    seen.add(key);
    items.push(item);
  }
  return {
    items,
    nextCursor: value.nextCursor,
    total: value.total,
    discardedCount: value.discardedCount,
  };
}

export function readMusicSearchResult<K extends MusicSearchKind>(
  value: unknown,
  kind: K,
): MusicSearchResult<K> | null {
  return readPage(value, SEARCH_ITEM_READERS[kind], 20);
}

function readRelated<T>(value: unknown, read: (item: unknown) => T | null): readonly T[] {
  if (!Array.isArray(value)) return [];
  const items = value.slice(0, MUSIC_RELATED_LIMIT).map(read);
  return items.filter((item) => item !== null);
}

/** 附带的内容读不出时只缺那一项，列表照常可用 */
function readAlbumAbout(value: unknown): MusicAlbumAbout | null {
  if (!isRecord(value)) return null;
  const text = (field: unknown) => (isText(field, MUSIC_NOTES_LIMIT) ? field : null);
  const texts = (field: unknown) =>
    Array.isArray(field) ? field.filter((item): item is string => isText(item, 256)) : [];
  const label = text(value.label);
  const editions = texts(value.editions);
  return {
    description: text(value.description),
    summary: text(value.summary),
    genre: text(value.genre),
    copyright: text(value.copyright),
    ...(label ? { label } : {}),
    ...(editions.length ? { editions } : {}),
    ...(Array.isArray(value.popular) ? { popular: texts(value.popular) } : {}),
    versions: readRelated(value.versions, readMusicAlbum),
    more: readRelated(value.more, readMusicAlbum),
    similar: readRelated(value.similar, readMusicAlbum),
    playlists: readRelated(value.playlists, readMusicPlaylist),
    videos: readRelated(value.videos, readMusicTrack),
  };
}

export function readMusicListResult<K extends MusicListKind>(
  value: unknown,
  kind: K,
): MusicListResult<K> | null {
  const page = readPage(value, readMusicTrack, MUSIC_LIST_LIMIT);
  const read: (owner: unknown) => MusicListOwners[K] | null = LIST_OWNER_READERS[kind];
  const owner = isRecord(value) ? read(value.owner) : null;
  const about = kind === 'album' && isRecord(value) ? readAlbumAbout(value.about) : null;
  return page && owner ? { ...page, owner, ...(about ? { about } : {}) } : null;
}

export function readMusicTracks(value: unknown): MusicTrack[] | null {
  if (!Array.isArray(value) || value.length > MUSIC_TRACKS_LIMIT) return null;
  const items: MusicTrack[] = [];
  for (const item of value) {
    const track = readMusicTrack(item);
    if (!track) return null;
    items.push(track);
  }
  return items;
}

export function readMusicResource(value: unknown): MusicResource | null {
  if (!isRecord(value)) return null;
  const reference = readMusicRef(value.ref);
  const requestedQuality = MUSIC_QUALITIES.find((item) => item === value.requestedQuality);
  const actualQuality =
    value.actualQuality === null
      ? null
      : MUSIC_QUALITIES.find((item) => item === value.actualQuality);
  if (
    !reference ||
    !requestedQuality ||
    actualQuality === undefined ||
    !isHttpUrl(value.url) ||
    !(value.expiresAt === null || isInteger(value.expiresAt)) ||
    typeof value.unblocked !== 'boolean'
  )
    return null;
  return {
    ref: reference,
    url: value.url,
    requestedQuality,
    actualQuality,
    expiresAt: value.expiresAt,
    unblocked: value.unblocked,
    ...(isText(value.sourceName, 512) ? { sourceName: value.sourceName } : {}),
  };
}

export const MUSIC_FAILURE_CODES: readonly MusicFailureCode[] = [
  'invalid-request',
  'not-configured',
  'not-installed',
  'invalid-config',
  'catalog-unavailable',
  'track-missing',
  'not-found',
  'cancelled',
  'timeout',
  'authentication',
  'reauth-required',
  'terms-required',
  'upstream-unavailable',
  'rate-limited',
  'license-refused',
  'invalid-upstream',
  'unplayable',
  'audio-too-large',
  'no-compatible-audio',
  'membership-required',
  'unblock-missing',
  'settings-unavailable',
  'source-rejected',
  'favorites-full',
  'verification-required',
  'unsupported',
];

export function readMusicStreamFailures(value: unknown): MusicStreamFailures | null {
  if (
    !isRecord(value) ||
    !isInteger(value.latest) ||
    !Array.isArray(value.items) ||
    value.items.length > MUSIC_FAILURE_LIMIT ||
    !Array.isArray(value.sources) ||
    value.sources.length > MUSIC_FAILURE_LIMIT
  )
    return null;
  const latest = value.latest;
  const items: MusicStreamFailure[] = [];
  let previous = 0;
  for (const item of value.items) {
    if (!isRecord(item)) return null;
    const reference = readMusicRef(item.ref);
    const code = MUSIC_FAILURE_CODES.find((candidate) => candidate === item.code);
    if (
      !reference ||
      !code ||
      !isInteger(item.seq, previous + 1) ||
      item.seq > latest ||
      !isInteger(item.at)
    )
      return null;
    previous = item.seq;
    items.push({ seq: item.seq, ref: reference, code, at: item.at });
  }
  const sources: MusicStreamSource[] = [];
  previous = 0;
  for (const item of value.sources) {
    if (!isRecord(item)) return null;
    const reference = readMusicRef(item.ref);
    if (
      !reference ||
      typeof item.unblocked !== 'boolean' ||
      (item.local !== undefined && item.local !== true) ||
      !isInteger(item.seq, previous + 1) ||
      item.seq > latest ||
      !isInteger(item.at)
    )
      return null;
    previous = item.seq;
    sources.push({
      seq: item.seq,
      ref: reference,
      unblocked: item.unblocked,
      ...(item.local ? { local: true } : {}),
      at: item.at,
    });
  }
  return { latest, items, sources };
}

/** 重建协议对象，额外字段不会进入调用方的状态 */
export function readMusicReply<T>(
  value: unknown,
  read: (data: unknown) => T | null,
): MusicReply<T> | null {
  if (!isRecord(value) || value.protocol !== MUSIC_PROTOCOL) return null;
  if (value.success === false && isRecord(value.error) && isText(value.error.message)) {
    const error = value.error;
    const code = MUSIC_FAILURE_CODES.find((item) => item === error.code);
    return code
      ? { protocol: MUSIC_PROTOCOL, success: false, error: { code, message: value.error.message } }
      : null;
  }
  if (value.success !== true) return null;
  const data = read(value.data);
  return data === null ? null : { protocol: MUSIC_PROTOCOL, success: true, data };
}
