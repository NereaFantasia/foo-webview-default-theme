import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isBackendId } from '../../src/server/backendProtocol.ts';
import { record } from '../../src/update/loaderContract.ts';
import { canonical, readJson, samePath } from './files.ts';
import { TERMINAL_PHASES } from './plan.ts';

/** 只有执行与恢复用得上的内容。计划、发行清单与日志留着，页面查询上一次的结果要读它们 */
const RECOVERY_ONLY = ['node.exe', 'updater.cjs', 'recover.cmd', 'new', 'backup'];

export interface TransactionOwner {
  /** 最近一笔事务的编号 */
  readonly latest: string;
  readonly templateDirectory: string;
  /** 当前宿主进程；由它准备的事务还可以启动 */
  readonly hostPid: number;
}

/**
 * 删掉已结束事务里的恢复工具与新旧两套组件文件。准备后没有执行的事务在宿主重启后不能再启动，同样处理。
 * 进行中、需要修复与读不懂的事务不动；最近一笔若已回退也不动，设置页还能打开它的恢复工具。
 * 删不掉的文件（例如执行器还没退出）留到下次启动
 */
export async function trimTransactions(root: string, owner: TransactionOwner): Promise<void> {
  for (const entry of await readdir(await canonical(root), { withFileTypes: true })) {
    if (!entry.isDirectory() || !isBackendId(entry.name)) continue;
    const directory = join(root, entry.name);
    try {
      const journal = await readJson(join(directory, 'journal.json'));
      if (!record(journal)) continue;
      if (journal.phase === 'rolledBack' && entry.name === owner.latest) continue;
      const finished = TERMINAL_PHASES.some((phase) => phase === journal.phase);
      if (!finished && !(journal.phase === 'prepared' && (await abandoned(directory, owner))))
        continue;
    } catch {
      continue;
    }
    for (const name of RECOVERY_ONLY)
      await rm(join(directory, name), { recursive: true, force: true }).catch(() => {});
  }
}

async function abandoned(directory: string, owner: TransactionOwner): Promise<boolean> {
  const plan = await readJson(join(directory, 'plan.json'));
  return (
    record(plan) &&
    typeof plan.templateDirectory === 'string' &&
    samePath(plan.templateDirectory, owner.templateDirectory) &&
    typeof plan.hostPid === 'number' &&
    plan.hostPid !== owner.hostPid
  );
}
