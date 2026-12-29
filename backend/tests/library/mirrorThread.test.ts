import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Worker } from 'node:worker_threads';
import { expect, onTestFinished, test } from 'vitest';
import { readMirrorStatus } from '../../../src/server/libraryMirrorProtocol.ts';
import { mirrorWorker } from '../../../tests/fixtures/mirrorWorker.ts';
import { startMirrorThread, type MirrorAnswer } from '../../library/mirrorThread.ts';

const bytes = (body: unknown) => new TextEncoder().encode(JSON.stringify(body));
const json = ({ body }: MirrorAnswer): unknown => JSON.parse(new TextDecoder().decode(body));

async function setup() {
  const state = await realpath(await mkdtemp(join(tmpdir(), 'theme-mirror-thread-')));
  const workers: Worker[] = [];
  const mirror = startMirrorThread(() => {
    const worker = mirrorWorker(state);
    workers.push(worker);
    return worker;
  });
  onTestFinished(async () => {
    await mirror.dispose();
    await rm(state, { recursive: true, force: true });
  });
  return { mirror, workers };
}

test('请求按先后处理，出错的只影响它自己', async () => {
  const { mirror } = await setup();
  const [begin, broken, status] = await Promise.all([
    mirror.request('rebuild-begin', new Uint8Array()),
    mirror.request('rows', bytes({ handles: 1 })),
    mirror.request('status', new Uint8Array()),
  ]);
  expect(begin).toMatchObject({ ok: true });
  expect(broken.ok).toBe(false);
  expect(json(broken)).toEqual({ error: 'handles 无效' });
  expect(readMirrorStatus(json(status))).toMatchObject({ ready: false, count: 0 });
});

test('线程退出时未完成的请求失败，下一次请求另起一个', async () => {
  const { mirror, workers } = await setup();
  const lost = expect(mirror.request('status', new Uint8Array())).rejects.toThrow('线程已退出');
  await workers[0]?.terminate();
  await lost;
  expect(await mirror.request('status', new Uint8Array())).toMatchObject({ ok: true });
  expect(workers).toHaveLength(2);
});
