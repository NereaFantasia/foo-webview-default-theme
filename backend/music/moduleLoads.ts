import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { isRecord } from '../../src/server/musicObjects.ts';
import { writeStateFile } from './stateFile.ts';

/** 连续这么多次在加载途中断掉的版本不再加载 */
const MAX_INTERRUPTED = 3;

/**
 * 来源包各版本连续几次在加载途中断掉，按安装目录名记
 *
 * 加载期间本地服务还没开始监听：模块卡死或让进程退出时，服务起不来，页面也就无法换掉它。加载前先记一次，
 * 有了结果就去掉，留下的记录说明上次没能加载完。正常报错或超时不算，那时已换用别的版本，服务照常启动
 */
export async function openModuleLoads(file: string) {
  let counts: Record<string, number> = {};
  /** 上次启动在加载某个来源包时断掉 */
  let cutShort = false;
  /** 读不出时这次启动不看也不写记录 */
  let writable = true;
  try {
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (isRecord(saved)) cutShort = typeof saved.open === 'string';
    if (isRecord(saved) && isRecord(saved.loading))
      counts = Object.fromEntries(
        Object.entries(saved.loading).filter(
          (entry): entry is [string, number] =>
            Number.isSafeInteger(entry[1]) && Number(entry[1]) > 0,
        ),
      );
  } catch (error) {
    writable = error instanceof SyntaxError || (isRecord(error) && error.code === 'ENOENT');
    if (!writable) console.error('来源包的加载记录读不出');
  }
  /** `open` 是正在加载的那一个，有了结果就是 null */
  async function set(directory: string, count: number, open: string | null): Promise<void> {
    const rest = Object.entries(counts).filter(([name]) => name !== basename(directory));
    counts = Object.fromEntries(count > 0 ? [...rest, [basename(directory), count]] : rest);
    if (!writable) return;
    // 写不进时照常加载，只是这一次断掉时没有记录
    await writeStateFile(file, { schema: 1, open, loading: counts }).catch(() =>
      console.error('来源包的加载记录没有存下'),
    );
  }
  const interrupted = (directory: string) => counts[basename(directory)] ?? 0;
  return {
    cutShort,
    /** 上次加载这一版时没有结束 */
    suspect: (directory: string) => interrupted(directory) > 0,
    exhausted: (directory: string) => interrupted(directory) >= MAX_INTERRUPTED,
    begin: (directory: string) => set(directory, interrupted(directory) + 1, basename(directory)),
    /** 有了结果，或由用户重新下载 */
    clear: async (directory: string) => {
      if (interrupted(directory)) await set(directory, 0, null);
    },
  };
}
