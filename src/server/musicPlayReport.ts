import { isInteger, isRecord, readMusicRef, type MusicRef } from './musicObjects.ts';

/** 起播的专辑或歌单在同一平台上的 ID */
export interface MusicPlayOrigin {
  readonly kind: 'album' | 'playlist';
  readonly id: string;
}

/** 一次结束了的播放，由来源包计入曲目所属平台的账号 */
export interface MusicPlayReport {
  readonly ref: MusicRef;
  /** 起播的时刻，Unix 毫秒 */
  readonly startedAt: number;
  /** 实际收听的毫秒数，不含暂停，不超过整首的时长 */
  readonly listenedMs: number;
  /** 整首的毫秒数，未知时为 0 */
  readonly durationMs: number;
  /** 不是从同一平台的专辑或歌单起播时省略 */
  readonly origin?: MusicPlayOrigin;
}

const FIELDS = ['ref', 'startedAt', 'listenedMs', 'durationMs', 'origin'];

/** `/music/report-play` 的请求体，形状不对或有多余的键时答 null */
export function readMusicPlayReport(value: unknown): MusicPlayReport | null {
  if (!isRecord(value) || Object.keys(value).some((key) => !FIELDS.includes(key))) return null;
  const ref = readMusicRef(value.ref);
  const { startedAt, listenedMs, durationMs } = value;
  if (!ref || !isInteger(startedAt, 1) || !isInteger(listenedMs, 1) || !isInteger(durationMs))
    return null;
  const report = { ref, startedAt, listenedMs, durationMs };
  if (value.origin === undefined) return report;
  if (!isRecord(value.origin)) return null;
  const { kind } = value.origin;
  const from = readMusicRef({ platform: ref.platform, id: value.origin.id });
  return from && (kind === 'album' || kind === 'playlist')
    ? { ...report, origin: { kind, id: from.id } }
    : null;
}
