import { isInteger, isRecord, readMusicRef, type MusicRef } from './musicObjects.ts';
import { readStoreUsage, type StoreUsage } from './storeUsage.ts';

/** 收听记录的请求动作；页面与后端共用，路径是 `/history/<动作>` */
export const LISTEN_HISTORY_ACTIONS = ['add', 'recent', 'count', 'stats', 'clear'] as const;
export type ListenHistoryAction = (typeof LISTEN_HISTORY_ACTIONS)[number];

/** `recent` 一次最多取回的条数 */
export const LISTEN_RECENT_LIMIT = 500;

/** 一次播放的曲目身份：在线曲目是平台加 ID，本地曲目是 fb2k 存的路径加子曲目号 */
export type ListenTrack =
  | { readonly kind: 'online'; readonly ref: MusicRef }
  | { readonly kind: 'local'; readonly path: string; readonly subsong: number };

/** 起播来源的快照，种类与主体的含义见页面的播放来源；后端只原样存取 */
export interface ListenSource {
  readonly kind: string;
  readonly subject: string;
  readonly name: string;
}

/** fb2k 计为一次播放时记下的一条 */
export interface ListenEntry {
  /** 计为播放的时刻，Unix 毫秒 */
  readonly at: number;
  readonly track: ListenTrack;
  /** 曲名、艺人与专辑的快照；在线曲目还没取到展示信息时为空 */
  readonly title: string;
  readonly artists: readonly string[];
  readonly album: string;
  /** 秒；不知道时为 0 */
  readonly duration: number;
  /** 主题没记下从哪里起播时为 null */
  readonly source: ListenSource | null;
}

/** `recent` 的请求：`online` 为真时只取在线曲目 */
export interface ListenRecentRequest {
  readonly limit: number;
  readonly online?: boolean;
}

const isString = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit;

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 64 && value.every((item) => isString(item, 2048));

function readTrack(raw: unknown): ListenTrack | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'online') {
    const ref = readMusicRef(raw.ref);
    return ref && { kind: 'online', ref };
  }
  const { path, subsong } = raw;
  return raw.kind === 'local' &&
    isString(path, 8000) &&
    path.length > 0 &&
    Number.isSafeInteger(subsong) &&
    typeof subsong === 'number' &&
    subsong >= 0
    ? { kind: 'local', path, subsong }
    : null;
}

function readSource(raw: unknown): ListenSource | null | undefined {
  if (raw === null) return null;
  if (!isRecord(raw)) return undefined;
  const { kind, subject, name } = raw;
  return isString(kind, 64) && kind && isString(subject, 8000) && isString(name, 2048)
    ? { kind, subject, name }
    : undefined;
}

/** 外来的一条记录；字段不全或超长时答 null */
export function readListenEntry(raw: unknown): ListenEntry | null {
  if (!isRecord(raw)) return null;
  const { at, title, artists, album, duration } = raw;
  const track = readTrack(raw.track);
  const source = readSource(raw.source);
  if (
    !track ||
    source === undefined ||
    !Number.isSafeInteger(at) ||
    typeof at !== 'number' ||
    at <= 0 ||
    !isString(title, 2048) ||
    !isString(album, 2048) ||
    !isNames(artists) ||
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration < 0
  )
    return null;
  return { at, track, title, artists, album, duration, source };
}

/** `stats` 的答复。`saved` 为假时文件打不开，后端改用了内存库，本次运行记下的在退出后丢失 */
export interface ListenStats extends StoreUsage {
  readonly saved: boolean;
}

export function readListenStats(raw: unknown): ListenStats | null {
  const usage = readStoreUsage(raw);
  const saved = isRecord(raw) ? raw.saved : undefined;
  return usage && typeof saved === 'boolean' ? { ...usage, saved } : null;
}

/** `count` 的答复：请求里 `ref` 那首在线曲目记了几次播放；不是答复的形状时答 null */
export function readListenCount(raw: unknown): number | null {
  const count = isRecord(raw) ? raw.count : undefined;
  return isInteger(count) ? count : null;
}

/** `recent` 的答复；坏的条目略去，整体不是答复的形状时答 null */
export function readListenRecent(raw: unknown): readonly ListenEntry[] | null {
  const entries = isRecord(raw) ? raw.entries : undefined;
  return Array.isArray(entries) ? entries.flatMap((entry) => readListenEntry(entry) ?? []) : null;
}
