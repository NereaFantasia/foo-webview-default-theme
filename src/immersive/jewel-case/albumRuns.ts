import { albumKeyOf } from '../../host/libraryContract.ts';
import type { UpNextTrack } from '../../playback/queue/upNextModel.ts';
import type { CoverflowItem } from '../scene/coverflowItems.ts';

/** 条目表中属于同一专辑的一段连续条目。每首曲目对应一只盒子，曲目表、书脊与封底使用盒子所在段的信息 */
export interface AlbumRun {
  /** 首个条目在条目表中的序号 */
  readonly first: number;
  /** 条目数 */
  readonly count: number;
  /** 用于取得专辑名与艺人的曲目。当前条目处于停止状态时为 null */
  readonly track: UpNextTrack | null;
}

/** 用于判断是否同属一张专辑的键。没有专辑名时为 null，该曲目单独成段 */
function groupOf(track: UpNextTrack | null): string | null {
  if (!track?.album) return null;
  return albumKeyOf({ name: track.album, albumArtist: track.albumArtist, albumId: track.albumId });
}

/** 将条目表中连续的同专辑条目划分为段 */
export function albumRunsOf(items: readonly CoverflowItem[]): AlbumRun[] {
  const runs: AlbumRun[] = [];
  let open: { run: AlbumRun; group: string | null } | null = null;
  items.forEach((item, index) => {
    const group = groupOf(item.track);
    if (open && group !== null && group === open.group) {
      open.run = { ...open.run, count: open.run.count + 1 };
      runs[runs.length - 1] = open.run;
      return;
    }
    const run: AlbumRun = { first: index, count: 1, track: item.track };
    runs.push(run);
    open = { run, group };
  });
  return runs;
}

/** 条目所在的段。序号越界时取最近的一端，没有条目时为 undefined */
export function runOf(runs: readonly AlbumRun[], itemIndex: number): AlbumRun | undefined {
  let low = 0;
  let high = runs.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((runs[middle]?.first ?? 0) <= itemIndex) low = middle;
    else high = middle - 1;
  }
  return runs[high];
}
