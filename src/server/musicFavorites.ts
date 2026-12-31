import {
  isInteger,
  isMusicCursor,
  isRecord,
  isText,
  MUSIC_PLATFORMS,
  readMusicAlbum,
  readMusicArtist,
  readMusicPlaylist,
  readMusicRef,
  readMusicTrack,
  type MusicAlbum,
  type MusicArtist,
  type MusicPlatform,
  type MusicPlaylist,
  type MusicRef,
  type MusicTrack,
} from './musicObjects.ts';

/** 本地收藏的四类对象：曲目、专辑、艺人、歌单 */
export const FAVORITE_KINDS = ['track', 'album', 'artist', 'playlist'] as const;
export type FavoriteKind = (typeof FAVORITE_KINDS)[number];

export interface FavoriteItems {
  readonly track: MusicTrack;
  readonly album: MusicAlbum;
  readonly artist: MusicArtist;
  readonly playlist: MusicPlaylist;
}

/** 一次加入、取消、刷新最多带这么多项 */
export const FAVORITE_BATCH_LIMIT = 100;
/** 一页最多给这么多条 */
export const FAVORITE_PAGE_LIMIT = 500;
/** 全部种类加起来最多收这么多项 */
export const FAVORITE_TOTAL_LIMIT = 20000;

/** 收藏的一项：展示用的快照加收藏时间（Unix 毫秒）；快照只用于显示，能否播放以取地址时为准 */
export interface FavoriteEntry<K extends FavoriteKind = FavoriteKind> {
  readonly kind: K;
  readonly item: FavoriteItems[K];
  readonly addedAt: number;
}

/** 键表里的一行：平台、对象 ID、收藏时间 */
export type FavoriteKeyRow = readonly [platform: MusicPlatform, id: string, addedAt: number];

/** 各类收藏的身份与时间，不带快照；页面启动时读一次，心形的状态靠它 */
export type FavoriteKeys = { readonly [K in FavoriteKind]: readonly FavoriteKeyRow[] };

export interface FavoriteListRequest {
  readonly kind: FavoriteKind;
  /** 上一页的 `nextCursor`，原样传回；null 表示第一页 */
  readonly cursor: string | null;
}

export interface FavoriteList<K extends FavoriteKind = FavoriteKind> {
  /** 收藏时间新到旧 */
  readonly items: readonly FavoriteEntry<K>[];
  readonly nextCursor: string | null;
  readonly total: number;
}

/** 平台账号里的一项收藏；平台不给这一类的收藏时间时 `addedAt` 为 null */
export interface AccountFavoriteEntry<K extends FavoriteKind = FavoriteKind> {
  readonly kind: K;
  readonly item: FavoriteItems[K];
  readonly addedAt: number | null;
  /** 歌单是这个账号自己建的，如 B 站的自建收藏夹；收藏的别人的歌单、别的种类与分不出的平台省略 */
  readonly created?: true;
}

/** 账号收藏的一页。有收藏时间的种类按时间新到旧，其余按平台给的次序 */
export interface AccountFavoriteList<K extends FavoriteKind = FavoriteKind> {
  readonly items: readonly AccountFavoriteEntry<K>[];
  readonly nextCursor: string | null;
  readonly total: number;
}

/** 账号里一类对象的一页；`library` 为真时读云端媒体库，省略时读收藏 */
export interface AccountFavoriteListRequest extends FavoriteListRequest {
  readonly library?: true;
}

export interface AccountFavoriteRequest {
  readonly platform: MusicPlatform;
  readonly input: AccountFavoriteListRequest;
}

/** 平台账号一类收藏的存档：最近一次从第一页读到最后一页的那份；`savedAt` 是读完的时刻，Unix 毫秒 */
export interface AccountFavoriteSnapshot<K extends FavoriteKind = FavoriteKind> {
  readonly items: readonly AccountFavoriteEntry<K>[];
  readonly total: number;
  readonly savedAt: number;
}

/** 账号收藏每一类最多交这么多个身份 */
export const ACCOUNT_FAVORITE_KEYS_LIMIT = 20000;

/** 账号里各类收藏了的对象 ID，不带快照；不能写回的种类为空表 */
export type AccountFavoriteKeys = { readonly [K in FavoriteKind]: readonly string[] } & {
  /** 账号自己建的歌单 ID：不在 `playlist` 里，也收不进这个账号的收藏。分不出的平台省略 */
  readonly created?: readonly string[];
  /** 能往里加歌、从中移除歌曲的歌单 ID；平台不能写歌单时省略 */
  readonly editable?: readonly string[];
  /** 收藏的歌曲所在的那张系统歌单，如「我喜欢的音乐」；平台没给时省略 */
  readonly liked?: MusicPlaylist;
};

/** 一次往一张歌单里加入或移除的歌曲数上限 */
export const PLAYLIST_WRITE_LIMIT = 100;

/** 对账号自己建的歌单的一次写入。`tracks` 是曲目 ID，不含 MV */
export type AccountPlaylistWrite =
  | {
      readonly op: 'add' | 'remove';
      readonly id: string;
      readonly tracks: readonly string[];
    }
  | { readonly op: 'create'; readonly name: string }
  | { readonly op: 'delete'; readonly id: string };

export interface AccountPlaylistWriteRequest {
  readonly platform: MusicPlatform;
  readonly input: AccountPlaylistWrite;
}

export interface AccountPlaylistWritten {
  /** 实际加入或移除了的曲目 ID，按请求里的次序；加入时不含歌单里已有的，移除时不含歌单里没有的 */
  readonly changed: readonly string[];
  /** 新建的歌单，只有 `create` 有 */
  readonly created?: MusicPlaylist;
}

/** 账号收藏的单项写入：`on` 为真是收藏，为假是取消 */
export interface AccountFavoriteWrite {
  readonly kind: FavoriteKind;
  readonly id: string;
  readonly on: boolean;
}

export interface AccountFavoriteWriteRequest {
  readonly platform: MusicPlatform;
  readonly input: AccountFavoriteWrite;
}

/** 加入与刷新的请求：同一类、同一平台的曲目 */
export interface FavoriteWriteRequest<K extends FavoriteKind = FavoriteKind> {
  readonly kind: K;
  readonly items: readonly FavoriteItems[K][];
}

export interface FavoriteRemoveRequest {
  readonly kind: FavoriteKind;
  readonly refs: readonly MusicRef[];
}

/** 写入后各项的收藏时间，按请求里的顺序；刷新时只列库里本来就有的 */
export interface FavoriteStamp {
  readonly ref: MusicRef;
  readonly addedAt: number;
}

const ITEM_READERS: { readonly [K in FavoriteKind]: (value: unknown) => FavoriteItems[K] | null } =
  {
    track: readMusicTrack,
    album: readMusicAlbum,
    artist: readMusicArtist,
    playlist: readMusicPlaylist,
  };

export const readFavoriteItem = <K extends FavoriteKind>(
  kind: K,
  value: unknown,
): FavoriteItems[K] | null => ITEM_READERS[kind](value);

export const favoriteKind = (value: unknown): FavoriteKind | null =>
  FAVORITE_KINDS.find((item) => item === value) ?? null;

/** 条目在文件与内存里的键：同一类里同一引用只有一条 */
export const favoriteKeyOf = (kind: FavoriteKind, ref: MusicRef): string =>
  JSON.stringify([kind, ref.platform, ref.id]);

export function readFavoriteKeys(value: unknown): FavoriteKeys | null {
  if (!isRecord(value) || Object.keys(value).length !== FAVORITE_KINDS.length) return null;
  const keys: { [K in FavoriteKind]?: FavoriteKeyRow[] } = {};
  let total = 0;
  for (const kind of FAVORITE_KINDS) {
    const rows = value[kind];
    if (!Array.isArray(rows)) return null;
    const seen = new Set<string>();
    const read: FavoriteKeyRow[] = [];
    for (const row of rows) {
      const platform = Array.isArray(row)
        ? MUSIC_PLATFORMS.find((item) => item === row[0])
        : undefined;
      if (
        !Array.isArray(row) ||
        row.length !== 3 ||
        !platform ||
        !isText(row[1], 256) ||
        !isInteger(row[2])
      )
        return null;
      const key = `${platform}\0${row[1]}`;
      if (seen.has(key)) return null;
      seen.add(key);
      read.push([platform, row[1], row[2]]);
    }
    total += read.length;
    keys[kind] = read;
  }
  const { track, album, artist, playlist } = keys;
  return total <= FAVORITE_TOTAL_LIMIT && track && album && artist && playlist
    ? { track, album, artist, playlist }
    : null;
}

const isTime = (value: unknown): value is number => isInteger(value);
const isTimeOrNull = (value: unknown): value is number | null => value === null || isInteger(value);

export function readFavoriteList<K extends FavoriteKind>(
  value: unknown,
  kind: K,
): FavoriteList<K> | null {
  return readEntries(value, kind, isTime);
}

export function readAccountFavoriteList<K extends FavoriteKind>(
  value: unknown,
  kind: K,
): AccountFavoriteList<K> | null {
  return readEntries(value, kind, isTimeOrNull, true);
}

/** 一类收藏的各项；有一项读不出或同一对象出现两次时整份不用 */
function readItems<K extends FavoriteKind, T extends number | null>(
  list: readonly unknown[],
  kind: K,
  isAddedAt: (value: unknown) => value is T,
  account: boolean,
) {
  const items: { kind: K; item: FavoriteItems[K]; addedAt: T; created?: true }[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!isRecord(raw) || raw.kind !== kind || !isAddedAt(raw.addedAt)) return null;
    if (raw.created !== undefined && !(account && raw.created === true)) return null;
    const item = readFavoriteItem(kind, raw.item);
    if (!item) return null;
    const key = favoriteKeyOf(kind, item.ref);
    if (seen.has(key)) return null;
    seen.add(key);
    items.push({
      kind,
      item,
      addedAt: raw.addedAt,
      ...(raw.created === true ? { created: true as const } : {}),
    });
  }
  return items;
}

function readEntries<K extends FavoriteKind, T extends number | null>(
  value: unknown,
  kind: K,
  isAddedAt: (value: unknown) => value is T,
  account = false,
) {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    value.items.length > FAVORITE_PAGE_LIMIT ||
    !(value.nextCursor === null || isMusicCursor(value.nextCursor)) ||
    !isInteger(value.total)
  )
    return null;
  const items = readItems(value.items, kind, isAddedAt, account);
  return items && { items, nextCursor: value.nextCursor, total: value.total };
}

export function readAccountFavoriteSnapshot<K extends FavoriteKind>(
  value: unknown,
  kind: K,
): AccountFavoriteSnapshot<K> | null {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    value.items.length > FAVORITE_TOTAL_LIMIT ||
    !isInteger(value.total) ||
    !isInteger(value.savedAt)
  )
    return null;
  const items = readItems(value.items, kind, isTimeOrNull, true);
  return items && { items, total: value.total, savedAt: value.savedAt };
}

/** 同一类里重复的 ID 只留一个 */
export function readAccountFavoriteKeys(value: unknown): AccountFavoriteKeys | null {
  if (!isRecord(value)) return null;
  const idsOf = (ids: unknown): string[] | null =>
    Array.isArray(ids) &&
    ids.length <= ACCOUNT_FAVORITE_KEYS_LIMIT &&
    ids.every((id) => isText(id, 256))
      ? [...new Set<string>(ids)]
      : null;
  const [track, album, artist, playlist] = FAVORITE_KINDS.map((kind) => idsOf(value[kind]));
  const created = value.created === undefined ? undefined : idsOf(value.created);
  const editable = value.editable === undefined ? undefined : idsOf(value.editable);
  const liked = value.liked === undefined ? undefined : readMusicPlaylist(value.liked);
  if (!track || !album || !artist || !playlist) return null;
  if (created === null || editable === null || liked === null) return null;
  return {
    track,
    album,
    artist,
    playlist,
    ...(created ? { created } : {}),
    ...(editable ? { editable } : {}),
    ...(liked ? { liked } : {}),
  };
}

const isTrackIds = (value: unknown): value is readonly string[] =>
  Array.isArray(value) &&
  value.length <= PLAYLIST_WRITE_LIMIT &&
  value.every((id) => typeof id === 'string' && /^\S{1,256}$/.test(id)) &&
  new Set(value).size === value.length;

export function readAccountPlaylistWrite(value: unknown): AccountPlaylistWrite | null {
  if (!isRecord(value)) return null;
  const { op, id, name, tracks, ...rest } = value;
  if (Object.keys(rest).length) return null;
  if (op === 'create')
    return id === undefined && tracks === undefined && isText(name, 200) && name.trim() === name
      ? { op, name }
      : null;
  if (name !== undefined || typeof id !== 'string' || !/^\S{1,256}$/.test(id)) return null;
  if (op === 'delete') return tracks === undefined ? { op, id } : null;
  return (op === 'add' || op === 'remove') && isTrackIds(tracks) && tracks.length
    ? { op, id, tracks }
    : null;
}

export function readAccountPlaylistWritten(value: unknown): AccountPlaylistWritten | null {
  if (!isRecord(value) || !isTrackIds(value.changed)) return null;
  const created = value.created === undefined ? undefined : readMusicPlaylist(value.created);
  if (created === null) return null;
  return { changed: value.changed, ...(created ? { created } : {}) };
}

export function readFavoriteStamps(value: unknown): readonly FavoriteStamp[] | null {
  if (!Array.isArray(value) || value.length > FAVORITE_BATCH_LIMIT) return null;
  const stamps: FavoriteStamp[] = [];
  for (const raw of value) {
    const ref = isRecord(raw) ? readMusicRef(raw.ref) : null;
    if (!isRecord(raw) || !ref || !isInteger(raw.addedAt)) return null;
    stamps.push({ ref, addedAt: raw.addedAt });
  }
  return stamps;
}

export function readFavoriteRemoved(value: unknown): number | null {
  return isRecord(value) && isInteger(value.removed, 0) && value.removed <= FAVORITE_BATCH_LIMIT
    ? value.removed
    : null;
}
