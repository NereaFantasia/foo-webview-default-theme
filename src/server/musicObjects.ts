export const MUSIC_PLATFORMS = ['wy', 'tx', 'kw', 'kg', 'mg', 'bl', 'am'] as const;
export const MUSIC_QUALITIES = ['128k', '320k', 'flac', 'flac24bit'] as const;
export const MUSIC_ACCESS = ['free', 'vip', 'purchase', 'unavailable'] as const;

export type MusicPlatform = (typeof MUSIC_PLATFORMS)[number];
export type MusicQuality = (typeof MUSIC_QUALITIES)[number];
export type MusicAccess = (typeof MUSIC_ACCESS)[number];

/** 平台加平台内的 ID 就是在线对象的身份，与由哪个上游取数据无关；对象种类由所在字段决定 */
export interface MusicRef {
  readonly platform: MusicPlatform;
  readonly id: string;
}

/**
 * MV 作为曲目时，ID 是这个前缀加平台的 MV ID。平台的曲目 ID 不以它开头，包与后端按它认出 MV：
 * MV 的地址指向音视频同在的 MP4，fb2k 与视频页读同一份下载
 */
export const MV_TRACK_PREFIX = 'mv_';

/** 曲目的 `mv` 换成能起播的曲目引用 */
export function mvTrackRef(mv: MusicRef): MusicRef {
  return { platform: mv.platform, id: `${MV_TRACK_PREFIX}${mv.id}` };
}

export function isMvTrack(ref: MusicRef): boolean {
  return ref.id.startsWith(MV_TRACK_PREFIX);
}

/** `mvTrackRef` 的反向：由 MV 曲目的引用取平台的 MV 引用；不是 MV 曲目时为 null */
export function mvRefOf(ref: MusicRef): MusicRef | null {
  return isMvTrack(ref)
    ? { platform: ref.platform, id: ref.id.slice(MV_TRACK_PREFIX.length) }
    : null;
}

/** 别名与译名（英文名、中文译名之类）最多留这么多条、每条最长这么多字，只用于查找，不显示 */
export const MUSIC_ALIAS_LIMIT = 8;
export const MUSIC_ALIAS_LENGTH = 128;

/** `ref` 为 null 时只有名字可显示，不能跳转 */
export interface MusicArtistCredit {
  readonly ref: MusicRef | null;
  readonly name: string;
  /** 别名与译名；没有时省略 */
  readonly aliases?: readonly string[];
  /** 署名者的头像，如 B 站的 UP 主；没有时省略 */
  readonly avatar?: string;
}

export interface MusicAlbumCredit {
  readonly ref: MusicRef | null;
  readonly title: string;
}

export interface MusicTrack {
  readonly ref: MusicRef;
  readonly title: string;
  /** 写在曲名后面的一条：译名优先，没有时是别名或「电影主题曲」一类的说明 */
  readonly subtitle: string | null;
  /** 全部别名与译名，含 `subtitle`；没有时省略 */
  readonly aliases?: readonly string[];
  /** 保持上游顺序 */
  readonly artists: readonly MusicArtistCredit[];
  readonly album: MusicAlbumCredit | null;
  /** 毫秒；有的上游只精确到秒 */
  readonly durationMs: number | null;
  readonly artwork: string | null;
  /** 曲目本身提供的档位，不代表当前账号都能取到 */
  readonly qualities: readonly MusicQuality[];
  /** 当前账号能取到的最高档位，取数据那一刻的快照；上游不报时省略 */
  readonly playable?: MusicQuality;
  /** 要平台会员才能取的档位，与当前账号无关；上游不分档报或没有这样的档位时省略 */
  readonly memberQualities?: readonly MusicQuality[];
  /** 各档的文件大小，字节；只有网易云给，一档都没有时省略 */
  readonly sizes?: Readonly<Partial<Record<MusicQuality, number>>>;
  /** 取数据那一刻的快照，能否播放以取地址时为准；上游不提供时为 null */
  readonly access: MusicAccess | null;
  /** 发行日期 `YYYY-MM-DD`；上游没给时省略。视频是发布日期 */
  readonly releaseDate?: string;
  /** 在专辑里的第几张碟，从 1 起；上游不报时省略 */
  readonly disc?: number;
  /** 在所在碟里是第几首，从 1 起；上游不报时省略 */
  readonly trackNumber?: number;
  /** 平台标为儿童不宜；没标或上游不报时省略 */
  readonly explicit?: true;
  /** 平台标明没有歌词内容，即纯音乐；缺歌词的人声曲目不算。没标或上游不报时省略 */
  readonly instrumental?: true;
  /** 平台标为翻唱，`artists` 是原唱，平台没给出时为空；没标或上游不报时整项省略 */
  readonly coverOf?: { readonly artists: readonly string[] };
  /** 平台自报的播放次数；上游没给时省略 */
  readonly playCount?: number;
  /** 关联的 MV，与曲目同一平台，ID 是平台自己的 MV ID，起播前用 `mvTrackRef` 换算；没有时省略 */
  readonly mv?: MusicRef;
  /** 同轨画面：曲目本身就是视频，音视频同一时间轴。`qualities` 是可取的清晰度，按画面高度升序；没有时省略 */
  readonly video?: { readonly qualities: readonly number[] };
  /** 所属合集的列表引用，与曲目同一平台，如 B 站的 `season_<ID>`；不属于合集时省略 */
  readonly series?: MusicRef;
}

/** 当前账号能直接播放这首曲目；上游不提供播放权限时按能播放处理 */
export const playsDirectly = (track: MusicTrack): boolean =>
  track.access === null || track.access === 'free' || track.playable !== undefined;

export const MUSIC_ALBUM_KINDS = ['album', 'single', 'ep', 'compilation'] as const;
export type MusicAlbumKind = (typeof MUSIC_ALBUM_KINDS)[number];

export const MUSIC_ALBUM_SUBTYPES = ['studio', 'live', 'remix', 'instrumental', 'demo'] as const;
export type MusicAlbumSubType = (typeof MUSIC_ALBUM_SUBTYPES)[number];

/** 动态封面：循环播放的无声短片，画面是方的。内容可能与静态封面不同，如歌单的标志 */
export interface MusicMotion {
  /** HLS 主列表的地址 */
  readonly video: string;
  /** 首帧的图，取色用 */
  readonly frame: string | null;
  /** 画面上沿有缺陷、不播放的一截，占高度的比例；这一截露出静态封面。画面完好时省略 */
  readonly skipTop?: number;
}

export interface MusicAlbum {
  readonly ref: MusicRef;
  readonly title: string;
  /** 写在专辑名下面的一条，译名优先；没有时省略 */
  readonly subtitle?: string;
  /** 别名与译名；没有时省略 */
  readonly aliases?: readonly string[];
  readonly artists: readonly MusicArtistCredit[];
  readonly artwork: string | null;
  /** `YYYY-MM-DD` */
  readonly releaseDate: string | null;
  readonly trackCount: number | null;
  /** 上游没标或标的不是这几种时为 null */
  readonly kind: MusicAlbumKind | null;
  /** 录音室、现场等版本类别；网易云的艺人专辑与专辑详情给，搜索结果与其他来源省略 */
  readonly subType?: MusicAlbumSubType;
  /** 平台标为儿童不宜；没标或上游不报时省略 */
  readonly explicit?: true;
  /** 详情、个人推荐与榜单给，搜索等其他列表里省略 */
  readonly motion?: MusicMotion;
}

export interface MusicArtist {
  readonly ref: MusicRef;
  readonly name: string;
  readonly avatar: string | null;
  /** 艺人页头部的宽幅图地址，只有艺人列表的答复带；没有时省略 */
  readonly hero?: string;
  /** 写在名字下面的译名，只取平台给的译名：别名由账号自己填，可能是别人的名字。没有时省略 */
  readonly subtitle?: string;
  /** 别名与译名；没有时省略 */
  readonly aliases?: readonly string[];
  /** 平台自报，同一位艺人在不同平台的数目不同，不跨平台比较 */
  readonly albumCount: number | null;
  readonly trackCount: number | null;
}

/** `MusicPlaylist.revision` 的字符数上限 */
export const REVISION_LIMIT = 128;

export const MUSIC_PLAYLIST_KINDS = ['playlist', 'chart'] as const;
export type MusicPlaylistKind = (typeof MUSIC_PLAYLIST_KINDS)[number];

export interface MusicPlaylist {
  readonly ref: MusicRef;
  readonly title: string;
  readonly cover: string | null;
  readonly trackCount: number | null;
  /** 榜单也是一张歌单，曲目照歌单取 */
  readonly kind: MusicPlaylistKind;
  /** 平台原样给的简介，可能有多行 */
  readonly description: string | null;
  readonly playCount: number | null;
  /** 榜单的更新说明，如「刚刚更新」，原样显示 */
  readonly updateNote: string | null;
  /** 多 P 视频：这张歌单是一个视频，曲目是它的分 P，封面是 16:9 的视频画面；其他歌单省略 */
  readonly video?: MusicPlaylistVideo;
  /** 建这张歌单的人，如 B 站收藏夹与合集的 UP 主；平台不给时省略 */
  readonly creator?: MusicArtistCredit;
  /** 视频合集：UP 主把自己的一组视频排成的列表。收藏夹与普通歌单省略 */
  readonly series?: true;
  /** 平台给出的版本标记，内容变了它就变；只比较是否相等，不解释内容。平台不给时省略 */
  readonly revision?: string;
  /** 详情、个人推荐与榜单给，搜索等其他列表里省略 */
  readonly motion?: MusicMotion;
  /** 最近一次更新的时间，毫秒；平台不给时省略 */
  readonly updatedAt?: number;
  /** 3:4 的竖版海报，图上可能印有标题；平台不给时省略 */
  readonly poster?: string;
  /** `poster` 的动态图，首帧就是 `poster` */
  readonly posterMotion?: MusicMotion;
  /** 平台写的一句话介绍，与 `description` 不同时才给 */
  readonly summary?: string;
}

export interface MusicPlaylistVideo {
  /** 上传者，如 B 站的 UP 主 */
  readonly owner: MusicArtistCredit | null;
  /** 各分 P 的总时长，毫秒 */
  readonly durationMs: number | null;
  /** 发布日期 `YYYY-MM-DD` */
  readonly releaseDate: string | null;
}

// 以下取值规则也用于读传输协议里的其他字段，两边按同一套长度与格式核对
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isText(value: unknown, limit = 2048): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
}

export function isNullableText(value: unknown): value is string | null {
  return value === null || isText(value);
}

export function isInteger(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

/** 游标原样往返于页面与后端，两边按同一规则核对 */
export function isMusicCursor(value: unknown): value is string {
  return typeof value === 'string' && /^\S{1,256}$/.test(value);
}

export function isHttpUrl(value: unknown): value is string {
  if (!isText(value) || value !== value.trim()) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

const isDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function readMusicRef(value: unknown): MusicRef | null {
  if (!isRecord(value) || !isText(value.id, 256)) return null;
  const platform = MUSIC_PLATFORMS.find((item) => item === value.platform);
  return platform ? { platform, id: value.id } : null;
}

/** 署名里的引用可以为空，但不能是坏引用 */
function creditRef(value: unknown): MusicRef | null | undefined {
  return value === null ? null : (readMusicRef(value) ?? undefined);
}

/** 可省略的译名；不合规时当没有 */
const readSubtitle = (value: unknown) =>
  isText(value, MUSIC_ALIAS_LENGTH) ? { subtitle: value } : {};

/** 省略时答空数组；不是文本数组、超条数或超长时答 null */
function readAliases(value: unknown): readonly string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MUSIC_ALIAS_LIMIT) return null;
  const aliases: string[] = [];
  for (const item of value) {
    if (!isText(item, MUSIC_ALIAS_LENGTH)) return null;
    aliases.push(item);
  }
  return aliases;
}

function readArtists(value: unknown): MusicArtistCredit[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const artists: MusicArtistCredit[] = [];
  for (const item of value) {
    const credit = readCredit(item);
    if (!credit) return null;
    artists.push(credit);
  }
  return artists;
}

function readCredit(value: unknown): MusicArtistCredit | null {
  if (!isRecord(value) || !isText(value.name)) return null;
  const reference = creditRef(value.ref);
  const aliases = readAliases(value.aliases);
  if (reference === undefined || !aliases) return null;
  if (!(value.avatar === undefined || isHttpUrl(value.avatar))) return null;
  return {
    ref: reference,
    name: value.name,
    ...(aliases.length ? { aliases } : {}),
    ...(value.avatar === undefined ? {} : { avatar: value.avatar }),
  };
}

function readAlbum(value: unknown): MusicAlbumCredit | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !isText(value.title)) return undefined;
  const reference = creditRef(value.ref);
  return reference === undefined ? undefined : { ref: reference, title: value.title };
}

/** 省略时答空对象；键不是档位或值不是正整数时答 null */
function readSizes(value: unknown): Partial<Record<MusicQuality, number>> | null {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  const sizes: Partial<Record<MusicQuality, number>> = {};
  for (const [key, size] of Object.entries(value)) {
    const quality = MUSIC_QUALITIES.find((item) => item === key);
    if (!quality || !isInteger(size, 1)) return null;
    sizes[quality] = size;
  }
  return sizes;
}

/** 读不出时只缺这一项，曲目照常可用 */
function readCoverOf(value: unknown): MusicTrack['coverOf'] {
  if (!isRecord(value) || !Array.isArray(value.artists)) return undefined;
  return {
    artists: value.artists.slice(0, 8).filter((name): name is string => isText(name)),
  };
}

/** 省略时答 undefined；清晰度要是升序、不重复的正整数，1 到 16 项，否则答 null */
function readVideo(value: unknown): { qualities: number[] } | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !Array.isArray(value.qualities)) return null;
  if (!value.qualities.length || value.qualities.length > 16) return null;
  const qualities: number[] = [];
  for (const item of value.qualities) {
    if (!isInteger(item, (qualities.at(-1) ?? 0) + 1)) return null;
    qualities.push(item);
  }
  return { qualities };
}

export function readMusicTrack(value: unknown): MusicTrack | null {
  if (!isRecord(value)) return null;
  const reference = readMusicRef(value.ref);
  const artists = readArtists(value.artists);
  const album = readAlbum(value.album);
  const qualities = MUSIC_QUALITIES.filter((item) =>
    Array.isArray(value.qualities) ? value.qualities.includes(item) : false,
  );
  const access = value.access === null ? null : MUSIC_ACCESS.find((item) => item === value.access);
  // 读不出的可播档位只缺这一项，曲目照常可用
  const playable = MUSIC_QUALITIES.find((item) => item === value.playable);
  const sizes = readSizes(value.sizes);
  const memberQualities = MUSIC_QUALITIES.filter((item) =>
    Array.isArray(value.memberQualities) ? value.memberQualities.includes(item) : false,
  );
  const aliases = readAliases(value.aliases);
  // `releaseDate` 为 null 与省略同义
  const date = value.releaseDate ?? null;
  const mv = value.mv === undefined ? undefined : readMusicRef(value.mv);
  const video = readVideo(value.video);
  // 合集读不出时只缺这一项，曲目照常可用
  const series = readMusicRef(value.series);
  const coverOf = readCoverOf(value.coverOf);
  if (
    !reference ||
    !aliases ||
    !(date === null || isDate(date)) ||
    mv === null ||
    (mv && mv.platform !== reference.platform) ||
    video === null ||
    !(value.playCount === undefined || isInteger(value.playCount)) ||
    !isText(value.title) ||
    !isNullableText(value.subtitle) ||
    !artists ||
    album === undefined ||
    !(value.durationMs === null || isInteger(value.durationMs)) ||
    !(value.artwork === null || isHttpUrl(value.artwork)) ||
    !Array.isArray(value.qualities) ||
    qualities.length !== value.qualities.length ||
    access === undefined ||
    !sizes
  )
    return null;
  return {
    ref: reference,
    title: value.title,
    subtitle: value.subtitle,
    ...(aliases.length ? { aliases } : {}),
    artists,
    album,
    durationMs: value.durationMs,
    artwork: value.artwork,
    qualities,
    ...(playable ? { playable } : {}),
    ...(memberQualities.length ? { memberQualities } : {}),
    ...(Object.keys(sizes).length ? { sizes } : {}),
    access,
    ...(date === null ? {} : { releaseDate: date }),
    ...(isInteger(value.disc, 1) ? { disc: value.disc } : {}),
    ...(isInteger(value.trackNumber, 1) ? { trackNumber: value.trackNumber } : {}),
    ...(value.explicit === true ? { explicit: true } : {}),
    ...(value.instrumental === true ? { instrumental: true } : {}),
    ...(coverOf ? { coverOf } : {}),
    ...(value.playCount === undefined ? {} : { playCount: value.playCount }),
    ...(mv ? { mv } : {}),
    ...(video ? { video } : {}),
    ...(series?.platform === reference.platform ? { series } : {}),
  };
}

function count(value: unknown): value is number | null {
  return value === null || isInteger(value);
}

/** 读不出时只缺这一项，专辑与歌单照常可用 */
export function readMotion(value: unknown): MusicMotion | undefined {
  if (!isRecord(value) || !isHttpUrl(value.video)) return undefined;
  const { video, frame, skipTop } = value;
  return {
    video,
    frame: isHttpUrl(frame) ? frame : null,
    ...(typeof skipTop === 'number' && skipTop > 0 && skipTop < 1 ? { skipTop } : {}),
  };
}

export function readMusicAlbum(value: unknown): MusicAlbum | null {
  if (!isRecord(value)) return null;
  const reference = readMusicRef(value.ref);
  const aliases = readAliases(value.aliases);
  const artists = readArtists(value.artists);
  const date = value.releaseDate;
  const kind = value.kind === null ? null : MUSIC_ALBUM_KINDS.find((item) => item === value.kind);
  const motion = readMotion(value.motion);
  const subType =
    value.subType === undefined
      ? null
      : MUSIC_ALBUM_SUBTYPES.find((item) => item === value.subType);
  if (
    !reference ||
    !isText(value.title) ||
    !aliases ||
    !artists ||
    !(value.artwork === null || isHttpUrl(value.artwork)) ||
    !(date === null || isDate(date)) ||
    !count(value.trackCount) ||
    kind === undefined ||
    subType === undefined
  )
    return null;
  return {
    ref: reference,
    title: value.title,
    ...readSubtitle(value.subtitle),
    ...(aliases.length ? { aliases } : {}),
    artists,
    artwork: value.artwork,
    releaseDate: date,
    trackCount: value.trackCount,
    kind,
    ...(subType ? { subType } : {}),
    ...(value.explicit === true ? { explicit: true } : {}),
    ...(motion ? { motion } : {}),
  };
}

export function readMusicArtist(value: unknown): MusicArtist | null {
  if (!isRecord(value)) return null;
  const reference = readMusicRef(value.ref);
  const aliases = readAliases(value.aliases);
  if (
    !reference ||
    !aliases ||
    !isText(value.name) ||
    !(value.avatar === null || isHttpUrl(value.avatar)) ||
    !count(value.albumCount) ||
    !count(value.trackCount)
  )
    return null;
  return {
    ref: reference,
    name: value.name,
    avatar: value.avatar,
    ...(isHttpUrl(value.hero) ? { hero: value.hero } : {}),
    ...readSubtitle(value.subtitle),
    ...(aliases.length ? { aliases } : {}),
    albumCount: value.albumCount,
    trackCount: value.trackCount,
  };
}

/** 省略时答 undefined；有却读不出时答 null */
function readPlaylistVideo(value: unknown): MusicPlaylistVideo | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const owner = value.owner === null ? null : readCredit(value.owner);
  const date = value.releaseDate;
  if (
    (value.owner !== null && !owner) ||
    !(value.durationMs === null || isInteger(value.durationMs)) ||
    !(date === null || isDate(date))
  )
    return null;
  return { owner, durationMs: value.durationMs, releaseDate: date };
}

export function readMusicPlaylist(value: unknown): MusicPlaylist | null {
  if (!isRecord(value)) return null;
  const reference = readMusicRef(value.ref);
  const kind = MUSIC_PLAYLIST_KINDS.find((item) => item === value.kind);
  const video = readPlaylistVideo(value.video);
  const creator = value.creator === undefined ? undefined : readCredit(value.creator);
  const motion = readMotion(value.motion);
  const posterMotion = readMotion(value.posterMotion);
  if (
    !reference ||
    video === null ||
    creator === null ||
    !(value.series === undefined || value.series === true) ||
    !(value.revision === undefined || isText(value.revision, REVISION_LIMIT)) ||
    !isText(value.title) ||
    !(value.cover === null || isHttpUrl(value.cover)) ||
    !count(value.trackCount) ||
    !kind ||
    !isNullableText(value.description) ||
    !count(value.playCount) ||
    !isNullableText(value.updateNote)
  )
    return null;
  return {
    ref: reference,
    title: value.title,
    cover: value.cover,
    trackCount: value.trackCount,
    kind,
    description: value.description,
    playCount: value.playCount,
    updateNote: value.updateNote,
    ...(video ? { video } : {}),
    ...(creator ? { creator } : {}),
    ...(value.series ? { series: true } : {}),
    ...(value.revision === undefined ? {} : { revision: value.revision }),
    ...(motion ? { motion } : {}),
    // 这两项读不出时只缺自己，歌单照常可用
    ...(isInteger(value.updatedAt, 1) ? { updatedAt: value.updatedAt } : {}),
    ...(isHttpUrl(value.poster) ? { poster: value.poster } : {}),
    ...(posterMotion ? { posterMotion } : {}),
    ...(isText(value.summary) ? { summary: value.summary } : {}),
  };
}
