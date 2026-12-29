import type { Atom } from 'jotai/vanilla';
import { trackPathOf } from '../../../host/libraryContract.ts';
import type { ListenEntry } from '../../../server/listenHistoryProtocol.ts';
import type { MusicRef } from '../../../server/musicObjects.ts';
import { trackKeyOf } from '../../playbackContract.ts';
import type { ReviewTrack } from './queueReviewModel.ts';

/** 播放历史取本次运行之前的记录所需的几样，由装配处交进来 */
export interface ListenSource {
  /** 本地服务的端口，没连上时为 null */
  readonly port: Atom<number | null>;
  /** 收听记录里最近的几条，从新到旧；读不出时抛出 */
  recent(): Promise<readonly ListenEntry[]>;
  /** 在线曲目交给 fb2k 的占位地址；现在放不了时为 null */
  path(ref: MusicRef): string | null;
}

/** `before` 之前的收听记录换成历史的行，从新到旧。同一首只留最近一次，放不了的在线曲目不列 */
export function earlierPlays(
  entries: readonly ListenEntry[],
  before: number,
  pathOf: ListenSource['path'],
): ReviewTrack[] {
  const seen = new Set<string>();
  return entries.flatMap(({ at, track: played, title, artists, album, duration }) => {
    if (at >= before) return [];
    const path = played.kind === 'online' ? pathOf(played.ref) : played.path;
    if (!path) return [];
    const track = {
      path,
      absolutePath: path,
      subsong: played.kind === 'online' ? 0 : played.subsong,
      title,
      artist: artists.join(', '),
      artists: [...artists],
      album,
      albumId: '',
      albumArtist: '',
      albumArtists: [],
      duration,
      // 收听记录不带评分，历史的行也不显示评分
      rating: 0,
    };
    const key = trackKeyOf(track);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ key: `earlier:${key}`, at, track: { ...track, handle: trackPathOf(track) } }];
  });
}
