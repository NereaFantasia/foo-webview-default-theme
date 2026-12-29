import type { QueueView } from './queueState.ts';
import type { UpNextTrack, UpNextView } from './upNextModel.ts';

/**
 * 这一首放完后接着播放的曲目：队列有条目时是队首，否则是「接下来」的第一行
 * 推算不出时为 null（随机顺序、单曲循环、停止等，见 `startUpNext`）。换曲后「接下来」还没重读完时也为 null，这时的行仍是上一首的
 */
export function nextTrackOf(
  queue: Pick<QueueView, 'entries'>,
  upNext: Pick<UpNextView, 'refreshing' | 'rows'>,
): UpNextTrack | null {
  const queued = queue.entries[0]?.track;
  if (queued) return queued;
  if (upNext.refreshing) return null;
  return upNext.rows.find((row) => row.offset === 0)?.track ?? null;
}
