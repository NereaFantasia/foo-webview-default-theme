import type { UpNextTrack } from '../upNextModel.ts';

export interface ReviewTrack {
  readonly key: string;
  readonly track: UpNextTrack;
  /** 开始播放的时刻，Unix 毫秒；收听记录里的是计为一次播放的时刻 */
  readonly at: number;
}

export interface QueueReviewView {
  /** 从早到晚排列，每首曲目最多一条，不含当前正在播放的曲目 */
  readonly rows: readonly ReviewTrack[];
  readonly total: number;
  readonly version: number;
  readonly current: string | null;
  readonly direction: 'forward' | 'backward';
}

export const EMPTY_QUEUE_REVIEW: QueueReviewView = {
  rows: [],
  total: 0,
  version: 0,
  current: null,
  direction: 'forward',
};
