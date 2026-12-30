import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { trimTransactions } from '../../plugin-update/cleanup.ts';

const TEMPLATE = 'E:\\profile\\webview-ui\\default';
const KEPT = ['journal.json', 'plan.json', 'release.json'];

async function setup() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'wvu-cleanup-')));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  const root = join(base, '.wvupd');
  await mkdir(root);
  return {
    root,
    async transaction(
      phase: string,
      plan: Record<string, unknown> = {},
      id: string = randomUUID(),
    ) {
      const directory = join(root, id);
      for (const name of ['new', 'backup']) {
        await mkdir(join(directory, name), { recursive: true });
        await writeFile(join(directory, name, 'foo_ui_webview2.dll'), name);
      }
      for (const name of ['node.exe', 'updater.cjs', 'recover.cmd', 'release.json'])
        await writeFile(join(directory, name), name);
      await writeFile(
        join(directory, 'plan.json'),
        JSON.stringify({ templateDirectory: TEMPLATE, hostPid: 100, ...plan }),
      );
      await writeFile(join(directory, 'journal.json'), JSON.stringify({ phase }));
      return { id, names: async () => (await readdir(directory)).sort() };
    },
  };
}

it('已结束的事务只留计划、发行清单与日志，其余阶段原样保留', async () => {
  const env = await setup();
  const latest = await env.transaction('committed');
  const finished = [
    latest,
    await env.transaction('cancelled'),
    await env.transaction('rolledBack'),
  ];
  const untouched = [];
  for (const phase of ['waitingExit', 'verifying', 'needsRepair', '认不出的阶段'])
    untouched.push(await env.transaction(phase));
  await trimTransactions(env.root, {
    latest: latest.id,
    templateDirectory: TEMPLATE,
    hostPid: 200,
  });
  for (const item of finished) expect(await item.names()).toEqual(KEPT);
  for (const item of untouched) expect(await item.names()).toHaveLength(8);
});

it('最近一笔已回退时留着恢复工具', async () => {
  const env = await setup();
  const latest = await env.transaction('rolledBack');
  await trimTransactions(env.root, {
    latest: latest.id,
    templateDirectory: TEMPLATE,
    hostPid: 200,
  });
  expect(await latest.names()).toHaveLength(8);
});

it('没有执行的事务只在属于本模板、且准备它的宿主已退出时精简', async () => {
  const env = await setup();
  const old = await env.transaction('prepared');
  const current = await env.transaction('prepared', { hostPid: 200 });
  const other = await env.transaction('prepared', { templateDirectory: `${TEMPLATE}-2` });
  await trimTransactions(env.root, { latest: old.id, templateDirectory: TEMPLATE, hostPid: 200 });
  expect(await old.names()).toEqual(KEPT);
  expect(await current.names()).toHaveLength(8);
  expect(await other.names()).toHaveLength(8);
});

it('日志读不懂的事务与不是事务的目录不动', async () => {
  const env = await setup();
  const broken = await env.transaction('committed');
  await writeFile(join(env.root, broken.id, 'journal.json'), '{');
  const named = await env.transaction('committed', {}, '用户的目录');
  await trimTransactions(env.root, {
    latest: broken.id,
    templateDirectory: TEMPLATE,
    hostPid: 200,
  });
  expect(await broken.names()).toHaveLength(8);
  expect(await named.names()).toHaveLength(8);
});
