import { isRecord, isText, type MusicPlatform, type MusicRef } from './musicObjects.ts';

/** 跨平台核对的对象种类 */
export const MUSIC_MATCH_KINDS = ['track', 'album', 'artist'] as const;
export type MusicMatchKind = (typeof MUSIC_MATCH_KINDS)[number];

/** 判定同曲、同专辑、同艺人的规则的版本。规则改了就加一，以前存的结论不再用 */
export const MUSIC_MATCH_RULES = 4;
/** 从这一版起找到的对应项仍然成立，只有「没有」的结论要重新核对 */
export const MUSIC_MATCH_FOUND_SINCE = 2;

/** 查 `ref` 这一项在 `platform` 上对应哪一个 */
export interface MusicMatchRequest {
  readonly kind: MusicMatchKind;
  readonly ref: MusicRef;
  readonly platform: MusicPlatform;
}

/** 存下一次核对的结论 */
export interface MusicMatchWrite extends MusicMatchRequest {
  /** 那个平台上的 ID，那里没有时为 null */
  readonly id: string | null;
  /** 刚发行不久。各平台上架有先后，这时「没有」的结论留得短一些 */
  readonly recent: boolean;
}

/** 存着的结论。`known` 为假时没有存过，或已经过期 */
export type MusicMatch =
  { readonly known: false } | { readonly known: true; readonly id: string | null };

export const isMatchId = (value: unknown): value is string | null =>
  value === null || isText(value, 256);

export function readMusicMatch(value: unknown): MusicMatch | null {
  if (!isRecord(value)) return null;
  if (value.known === false) return { known: false };
  return value.known === true && isMatchId(value.id) ? { known: true, id: value.id } : null;
}
