// 下载记录的存储格式：逐项校验后读回，条数有上限

import { defineLocalPref, recordOf, storedRecord } from '../../kit/localPref.ts';
import {
  MUSIC_QUALITIES,
  readMusicTrack,
  type MusicQuality,
  type MusicTrack,
} from '../../server/musicObjects.ts';
import { MUSIC_FAILURE_CODES } from '../../server/musicProtocol.ts';
import { sourceMark } from './tags.ts';

/** 记录的条数上限，超出时丢最早完成或失败的 */
const KEPT = 1000;

const REASONS = [
  ...MUSIC_FAILURE_CODES,
  'preview',
  'tag-failed',
  'path-too-long',
  'replace-failed',
] as const;

export type DownloadReason = (typeof REASONS)[number];

export interface DownloadItem {
  /** `sourceMark` 的值 */
  readonly id: string;
  readonly track: MusicTrack;
  readonly status: 'waiting' | 'done' | 'failed';
  /** 只有 `failed` 有 */
  readonly reason?: DownloadReason;
  /** 只有 `done` 有 */
  readonly path?: string;
  readonly bytes?: number;
  /** 实际下到的档位；平台没报时省略 */
  readonly quality?: MusicQuality;
  /** 实际下到的曲目具有 Apple Digital Master 母带标记 */
  readonly adm?: boolean;
  /** 加入、完成或失败的时刻，Unix 毫秒 */
  readonly at: number;
  /** 升级音质时原来的文件；取消、失败后移除或音质没有更高时恢复成它。`done` 没有 */
  readonly previous?: HeldFile;
}

/** 一首已完成的文件 */
export type HeldFile = Pick<DownloadItem, 'bytes' | 'quality' | 'adm' | 'at'> & {
  readonly path: string;
};

export interface Stored {
  readonly items: readonly DownloadItem[];
  readonly paused: boolean;
}

/** 文件的几项，读不出的省略 */
function readFile(item: Record<string, unknown>) {
  const quality = MUSIC_QUALITIES.find((q) => q === item.quality);
  return {
    ...(typeof item.path === 'string' ? { path: item.path } : {}),
    ...(typeof item.bytes === 'number' ? { bytes: item.bytes } : {}),
    ...(quality ? { quality } : {}),
    ...(item.adm === true ? { adm: true } : {}),
  };
}

function readItem(value: unknown): DownloadItem | null {
  const item = recordOf(value);
  const track = readMusicTrack(item.track);
  const status = (['waiting', 'done', 'failed'] as const).find((s) => s === item.status);
  if (!track || !status || typeof item.at !== 'number') return null;
  const reason = REASONS.find((r) => r === item.reason);
  const before = recordOf(item.previous);
  const { path, ...rest } = readFile(before);
  const previous: HeldFile | null =
    path && typeof before.at === 'number' ? { path, ...rest, at: before.at } : null;
  return {
    id: sourceMark(track.ref),
    track,
    status,
    ...(reason ? { reason } : {}),
    ...readFile(item),
    at: item.at,
    ...(previous && status !== 'done' ? { previous } : {}),
  };
}

export const DOWNLOADS_STORAGE_KEY = 'default-theme.downloads.v1';

export const STORED = defineLocalPref<Stored>({
  key: DOWNLOADS_STORAGE_KEY,
  fallback: { items: [], paused: false },
  parse: (raw) => {
    const { items, paused } = storedRecord(raw);
    if (!Array.isArray(items)) return undefined;
    return { items: items.flatMap((item) => readItem(item) ?? []), paused: paused === true };
  },
  format: (stored) => JSON.stringify(stored),
});

/** 超出上限时丢最早结束的记录，排队中的不丢 */
export function capped(items: readonly DownloadItem[]): readonly DownloadItem[] {
  const extra = items.length - KEPT;
  if (extra <= 0) return items;
  const oldest = items.filter((item) => item.status !== 'waiting').sort((a, b) => a.at - b.at);
  const dropped = new Set(oldest.slice(0, extra).map((item) => item.id));
  return items.filter((item) => !dropped.has(item.id));
}
