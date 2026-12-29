import { statfs } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import type { DiskVolume } from '../src/server/diskSpace.ts';

/** `path` 所在的磁盘，还没建的文件夹按已有的上级算；读不出时为 null */
export async function diskVolume(path: unknown): Promise<DiskVolume | null> {
  if (typeof path !== 'string' || !isAbsolute(path)) return null;
  for (let at = path; ; at = dirname(at)) {
    try {
      const { blocks, bavail, bsize } = await statfs(at);
      return { total: blocks * bsize, free: bavail * bsize };
    } catch (error) {
      const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
      if (!missing || dirname(at) === at) return null;
    }
  }
}
