// 下载位置所在磁盘的占用：下载来的曲目、媒体库里的其他曲目与剩余空间

import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import type { DiskVolume } from '../../server/diskSpace.ts';
import { fileKey, type DownloadedFiles } from './downloadedFiles.ts';
import type { DownloadItem } from './records.ts';

const TRACK_LIMIT = 1_000_000;

export interface DownloadUsage {
  /** 这个磁盘上下载来的曲目数与总字节数 */
  readonly count: number;
  readonly bytes: number;
  /** 媒体库在这个磁盘上的其他曲目，字节 */
  readonly library: number;
  /** 读不出时为 null */
  readonly volume: DiskVolume | null;
}

export interface UsageHost {
  readonly library: Pick<typeof fb.library, 'search' | 'getStats'>;
}

/** 盘符或网络共享；认不出时为空串 */
export const diskOf = (path: string) =>
  /^(?:[a-z]:|\\\\[^\\]+\\[^\\]+)/.exec(fileKey(path))?.[0] ?? '';

const sum = (sizes: Iterable<number>) => [...sizes].reduce((total, size) => total + size, 0);

/** 媒体库在 `disk` 上的字节数。各文件夹都在这个磁盘上时直接取总数，否则逐首相加 */
async function librarySize(host: UsageHost, disk: string, roots: readonly string[]) {
  const here = roots.filter((root) => diskOf(root) === disk).length;
  if (!here) return 0;
  if (here === roots.length) {
    const stats = await settle(() => host.library.getStats());
    return stats?.success ? stats.totalSize : 0;
  }
  const answer = await settle(() =>
    host.library.search(`"$left(%path%,${disk.length})" IS "${disk}"`, TRACK_LIMIT, {
      fields: ['fileSize'],
    }),
  );
  return answer?.success ? sum(answer.tracks.map(({ fileSize = 0 }) => Math.max(0, fileSize))) : 0;
}

/** `root` 是下载位置，`roots` 是媒体库各文件夹的路径；`outside` 是文件存在、但不在媒体库里的记录 */
export async function readUsage(
  host: UsageHost,
  root: string,
  roots: readonly string[],
  files: DownloadedFiles,
  outside: readonly DownloadItem[],
): Promise<Omit<DownloadUsage, 'volume'>> {
  const disk = diskOf(root);
  const all = await librarySize(host, disk, roots);
  const sizes = new Map(
    [...files]
      .filter(([key]) => diskOf(key) === disk)
      .map(([key, { track }]) => [key, Math.max(0, track.fileSize)]),
  );
  const library = Math.max(0, all - sum(sizes.values()));
  for (const { path, bytes } of outside)
    if (path && diskOf(path) === disk) sizes.set(fileKey(path), bytes ?? 0);
  return { count: sizes.size, bytes: sum(sizes.values()), library };
}
