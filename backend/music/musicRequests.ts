// 页面发来的音乐请求体：逐项校验，多出的键、类型不符或越界都答请求无效

import type { IncomingMessage } from 'node:http';
import {
  FAVORITE_BATCH_LIMIT,
  favoriteKind,
  readFavoriteItem,
  type AccountFavoriteRequest,
  type AccountFavoriteWriteRequest,
  type AccountPlaylistWriteRequest,
  readAccountPlaylistWrite,
  type FavoriteListRequest,
  type FavoriteRemoveRequest,
  type FavoriteWriteRequest,
} from '../../src/server/musicFavorites.ts';
import { isMusicAccountLocale, type MusicAccountLocale } from '../../src/server/musicAccount.ts';
import type { MusicArtistAlbumsRequest } from '../../src/server/musicArtistAlbums.ts';
import {
  isMatchId,
  MUSIC_MATCH_KINDS,
  type MusicMatchRequest,
  type MusicMatchWrite,
} from '../../src/server/musicMatch.ts';
import {
  MUSIC_DISCOVER_AREAS,
  MUSIC_DISCOVER_KINDS,
  type MusicDiscoverRequest,
} from '../../src/server/musicDiscover.ts';
import { MUSIC_PERSONAL_KINDS, type MusicPersonalRequest } from '../../src/server/musicPersonal.ts';
import {
  MUSIC_LIST_KINDS,
  MUSIC_SEARCH_KINDS,
  MUSIC_TRACKS_LIMIT,
  type MusicDownloadRequest,
  type MusicListRequest,
  type MusicResolveRequest,
  type MusicSearchRequest,
  type MusicTracksRequest,
} from '../../src/server/musicProtocol.ts';
import {
  isMusicCursor,
  isRecord,
  isText,
  MUSIC_PLATFORMS,
  MUSIC_QUALITIES,
  type MusicPlatform,
  type MusicQuality,
  type MusicRef,
} from '../../src/server/musicObjects.ts';
import type { MusicUninstallRequest } from '../../src/server/musicUninstall.ts';
import type { ModuleRoots } from '../../src/server/ncmComponent.ts';
import { MusicError } from '../../src/server/musicError.ts';

function isMusicPlatform(value: unknown): value is MusicPlatform {
  return MUSIC_PLATFORMS.some((platform) => platform === value);
}

function isMusicQuality(value: unknown): value is MusicQuality {
  return MUSIC_QUALITIES.some((quality) => quality === value);
}

/** 读完请求体并解析 JSON；超过 `limit` 字节或不是 JSON 时请求无效，空的请求体按 `{}` 算 */
export async function readBody(request: IncomingMessage, limit: number): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += bytes.length;
    if (size > limit) throw new MusicError('invalid-request');
    chunks.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new MusicError('invalid-request');
  }
}

/** 请求体只有 `key` 一项时交出它的值，否则请求无效 */
export function single(value: unknown, key: string): unknown {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !(key in value))
    throw new MusicError('invalid-request');
  return value[key];
}

export function empty(value: unknown): void {
  if (!isRecord(value) || Object.keys(value).length) throw new MusicError('invalid-request');
}

export function searchRequest(value: unknown): MusicSearchRequest {
  const kind = isRecord(value) ? MUSIC_SEARCH_KINDS.find((item) => item === value.kind) : undefined;
  if (
    !isRecord(value) ||
    !kind ||
    !isMusicPlatform(value.platform) ||
    typeof value.query !== 'string' ||
    !value.query.trim() ||
    value.query.length > 256 ||
    !(value.cursor === null || isMusicCursor(value.cursor)) ||
    Object.keys(value).some((key) => !['platform', 'kind', 'query', 'cursor'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { platform: value.platform, kind, query: value.query.trim(), cursor: value.cursor };
}

export function tracksRequest(value: unknown): MusicTracksRequest {
  if (
    !isRecord(value) ||
    !isMusicPlatform(value.platform) ||
    !Array.isArray(value.ids) ||
    Object.keys(value).some((key) => !['platform', 'ids'].includes(key))
  )
    throw new MusicError('invalid-request');
  const ids = value.ids.filter(
    (id): id is string => typeof id === 'string' && !!id.trim() && id.length <= 256,
  );
  if (
    !ids.length ||
    ids.length !== value.ids.length ||
    ids.length > MUSIC_TRACKS_LIMIT ||
    new Set(ids).size !== ids.length
  )
    throw new MusicError('invalid-request');
  return { platform: value.platform, ids };
}

/** 档位编号是平台给的正整数，与视频路由的查询串 `q` 一致 */
export function isVideoTier(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 1_000_000;
}

/** 视频动作：曲目，加上可选的档位；不给档位时由包按账号挑 */
export function videoRequest(value: unknown): { ref: MusicRef; tier: number | null } {
  if (!isRecord(value) || Object.keys(value).some((key) => !['ref', 'tier'].includes(key)))
    throw new MusicError('invalid-request');
  if (!(value.tier === undefined || isVideoTier(value.tier)))
    throw new MusicError('invalid-request');
  return { ref: refRequest(value.ref), tier: value.tier ?? null };
}

export function refRequest(value: unknown): MusicRef {
  if (
    !isRecord(value) ||
    !isMusicPlatform(value.platform) ||
    typeof value.id !== 'string' ||
    !value.id.trim() ||
    value.id.length > 256 ||
    Object.keys(value).some((key) => !['platform', 'id'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { platform: value.platform, id: value.id };
}

export function resolveRequest(value: unknown): MusicResolveRequest {
  if (
    !isRecord(value) ||
    !isMusicQuality(value.quality) ||
    Object.keys(value).some((key) => !['ref', 'quality'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { ref: refRequest(value.ref), quality: value.quality };
}

export function downloadRequest(value: unknown): MusicDownloadRequest {
  if (!isRecord(value)) throw new MusicError('invalid-request');
  const { above, ...rest } = value;
  if (above !== undefined && !isMusicQuality(above)) throw new MusicError('invalid-request');
  return { ...resolveRequest(rest), ...(above ? { above } : {}) };
}

export function listRequest(value: unknown): MusicListRequest {
  const kind = isRecord(value) ? MUSIC_LIST_KINDS.find((item) => item === value.kind) : undefined;
  if (
    !isRecord(value) ||
    !kind ||
    !(value.cursor === null || isMusicCursor(value.cursor)) ||
    Object.keys(value).some((key) => !['kind', 'ref', 'cursor'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { kind, ref: refRequest(value.ref), cursor: value.cursor };
}

/** `list-saved` 的请求体：`list` 的种类与引用，不带游标 */
export function savedListRequest(value: unknown): Omit<MusicListRequest, 'cursor'> {
  if (!isRecord(value) || 'cursor' in value) throw new MusicError('invalid-request');
  const { kind, ref } = listRequest({ ...value, cursor: null });
  return { kind, ref };
}

export function artistAlbumsRequest(value: unknown): MusicArtistAlbumsRequest {
  if (
    !isRecord(value) ||
    !(value.cursor === null || isMusicCursor(value.cursor)) ||
    Object.keys(value).some((key) => !['ref', 'cursor'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { ref: refRequest(value.ref), cursor: value.cursor };
}

function matchFields(value: Record<string, unknown>): MusicMatchRequest {
  const kind = MUSIC_MATCH_KINDS.find((item) => item === value.kind);
  if (!kind || !isMusicPlatform(value.platform)) throw new MusicError('invalid-request');
  return { kind, ref: refRequest(value.ref), platform: value.platform };
}

/** 查一条跨平台核对的结论 */
export function matchRequest(value: unknown): MusicMatchRequest {
  if (!isRecord(value) || Object.keys(value).length !== 3) throw new MusicError('invalid-request');
  return matchFields(value);
}

/** 存一条跨平台核对的结论 */
export function matchWriteRequest(value: unknown): MusicMatchWrite {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 5 ||
    !('id' in value) ||
    !isMatchId(value.id) ||
    typeof value.recent !== 'boolean'
  )
    throw new MusicError('invalid-request');
  return { ...matchFields(value), id: value.id, recent: value.recent };
}

/** 可以带平台的请求，省略平台时是网易云；`rest` 是去掉平台后的请求体 */
export function platformRequest(value: unknown): {
  readonly platform: MusicPlatform;
  readonly rest: Record<string, unknown>;
} {
  if (!isRecord(value)) throw new MusicError('invalid-request');
  const { platform = 'wy', ...rest } = value;
  if (!isMusicPlatform(platform)) throw new MusicError('invalid-request');
  return { platform, rest };
}

/** `/music/account` 与 `/music/check-in` 的请求；`withTask` 为真时要带任务 ID */
export function accountRequest(
  value: unknown,
  withTask: boolean,
): {
  readonly platform: MusicPlatform;
  readonly locale: MusicAccountLocale;
  readonly task: string;
} {
  const { platform, rest } = platformRequest(value);
  const { locale, task = '', ...extra } = rest;
  if (
    !isMusicAccountLocale(locale) ||
    Object.keys(extra).length ||
    typeof task !== 'string' ||
    (withTask ? !task.trim() || task.length > 64 : 'task' in rest)
  )
    throw new MusicError('invalid-request');
  return { platform, locale, task };
}

export function discoverRequest(value: unknown): {
  readonly platform: MusicPlatform;
  readonly input: MusicDiscoverRequest;
} {
  const { platform, rest } = platformRequest(value);
  const kind = MUSIC_DISCOVER_KINDS.find((item) => item === rest.kind);
  if (!kind) throw new MusicError('invalid-request');
  if (kind === 'new-tracks' || kind === 'new-albums') {
    const area = MUSIC_DISCOVER_AREAS.find((item) => item === rest.area);
    if (!area || Object.keys(rest).length !== 2) throw new MusicError('invalid-request');
    return { platform, input: { kind, area } };
  }
  if (Object.keys(rest).length !== 1) throw new MusicError('invalid-request');
  return { platform, input: { kind } };
}

export function personalRequest(value: unknown): {
  readonly platform: MusicPlatform;
  readonly input: MusicPersonalRequest;
} {
  const { platform, rest } = platformRequest(value);
  const kind = MUSIC_PERSONAL_KINDS.find((item) => item === rest.kind);
  if (kind === 'similar' || (kind === 'radio' && rest.seed !== undefined)) {
    const { seed } = rest;
    if (!isText(seed, 256) || Object.keys(rest).length !== 2)
      throw new MusicError('invalid-request');
    return { platform, input: { kind, seed } };
  }
  if (!kind || Object.keys(rest).length !== 1) throw new MusicError('invalid-request');
  return { platform, input: { kind } };
}

export function favoriteListRequest(value: unknown): FavoriteListRequest {
  const kind = isRecord(value) ? favoriteKind(value.kind) : null;
  if (
    !isRecord(value) ||
    !kind ||
    !(value.cursor === null || isMusicCursor(value.cursor)) ||
    Object.keys(value).some((key) => !['kind', 'cursor'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { kind, cursor: value.cursor };
}

/** 平台账号的一份对象：`library` 为真是云端媒体库，省略时是收藏 */
function shelfRequest(value: unknown) {
  const { platform, rest } = platformRequest(value);
  const { library, ...given } = rest;
  if (library !== undefined && library !== true) throw new MusicError('invalid-request');
  return { platform, library: library === true, given };
}

/** `/music/account-favorites-saved` 的请求：平台、种类，读媒体库时带 `library` */
export function accountFavoriteSavedRequest(value: unknown) {
  const { platform, library, given } = shelfRequest(value);
  const kind = favoriteKind(given.kind);
  if (!kind || Object.keys(given).length !== 1) throw new MusicError('invalid-request');
  return { platform, kind, library };
}

/** `/music/account-favorites` 的请求：平台加 `favorites-list` 的两项，读媒体库时带 `library` */
export function accountFavoritesRequest(value: unknown): AccountFavoriteRequest {
  const { platform, library, given } = shelfRequest(value);
  const input = favoriteListRequest(given);
  return { platform, input: library ? { ...input, library } : input };
}

/** `/music/account-favorite-set` 的请求：平台、种类、对象 ID 与收藏还是取消 */
export function accountFavoriteWriteRequest(value: unknown): AccountFavoriteWriteRequest {
  const { platform, rest } = platformRequest(value);
  const kind = favoriteKind(rest.kind);
  if (
    !kind ||
    typeof rest.id !== 'string' ||
    !/^\S{1,256}$/.test(rest.id) ||
    typeof rest.on !== 'boolean' ||
    Object.keys(rest).some((key) => !['kind', 'id', 'on'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { platform, input: { kind, id: rest.id, on: rest.on } };
}

/** `/music/account-playlist-write` 的请求：平台加一次歌单写入 */
export function accountPlaylistWriteRequest(value: unknown): AccountPlaylistWriteRequest {
  const { platform, rest } = platformRequest(value);
  const input = readAccountPlaylistWrite(rest);
  if (!input) throw new MusicError('invalid-request');
  return { platform, input };
}

/** 加入与刷新：一类的一批对象，格式不对、重复或超过一批的上限都算请求无效；首期只收网易云的 */
export function favoriteWriteRequest(value: unknown): FavoriteWriteRequest {
  const kind = isRecord(value) ? favoriteKind(value.kind) : null;
  if (
    !isRecord(value) ||
    !kind ||
    !Array.isArray(value.items) ||
    !value.items.length ||
    value.items.length > FAVORITE_BATCH_LIMIT ||
    Object.keys(value).some((key) => !['kind', 'items'].includes(key))
  )
    throw new MusicError('invalid-request');
  const seen = new Set<string>();
  const items = value.items.map((raw) => {
    const item = readFavoriteItem(kind, raw);
    const key = item && `${item.ref.platform}:${item.ref.id}`;
    if (!item || !key || seen.has(key)) throw new MusicError('invalid-request');
    seen.add(key);
    return item;
  });
  return { kind, items };
}

export function favoriteRemoveRequest(value: unknown): FavoriteRemoveRequest {
  const kind = isRecord(value) ? favoriteKind(value.kind) : null;
  if (
    !isRecord(value) ||
    !kind ||
    !Array.isArray(value.refs) ||
    !value.refs.length ||
    value.refs.length > FAVORITE_BATCH_LIMIT ||
    Object.keys(value).some((key) => !['kind', 'refs'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { kind, refs: value.refs.map(refRequest) };
}

/** 包名：小写字母，与包说明、组件目录的前缀一致 */
function packageName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{2,16}$/.test(value);
}

/** 安装：`{ name }` */
export function nameRequest(value: unknown): string {
  const name = single(value, 'name');
  if (!packageName(name)) throw new MusicError('invalid-request');
  return name;
}

export function catalogRequest(value: unknown): ModuleRoots {
  if (
    !isRecord(value) ||
    typeof value.root !== 'string' ||
    Object.keys(value).some((key) => key !== 'root' && key !== 'nightly')
  )
    throw new MusicError('invalid-request');
  const { root, nightly } = value;
  if (nightly === undefined) return { root };
  if (nightly !== null && typeof nightly !== 'string') throw new MusicError('invalid-request');
  return { root, nightly };
}

export function uninstallRequest(value: unknown): MusicUninstallRequest {
  if (
    !isRecord(value) ||
    !packageName(value.component) ||
    typeof value.favorites !== 'boolean' ||
    typeof value.sources !== 'boolean' ||
    Object.keys(value).some((key) => !['component', 'favorites', 'sources'].includes(key))
  )
    throw new MusicError('invalid-request');
  return { component: value.component, favorites: value.favorites, sources: value.sources };
}
