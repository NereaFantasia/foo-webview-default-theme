import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startAppleHost, type AppleHost } from '../appleHost.ts';

/** 按操作名演示各种结局的程序；`cancelled` 答收到过的取消数 */
const PROGRAM = `
const { parentPort, threadId } = require('node:worker_threads');
let cancelled = 0;
parentPort.on('message', ({ id, operation, input }) => {
  if (!operation) cancelled += 1;
  else if (operation === 'echo') parentPort.postMessage({ id, data: { input, threadId } });
  else if (operation === 'cancelled') parentPort.postMessage({ id, data: cancelled });
  else if (operation === 'fail') parentPort.postMessage({ id, code: input });
  else if (operation === 'throw') throw new Error('坏了');
  else if (operation === 'exit') process.exit(2);
  else if (operation === 'hang') for (;;);
});
`;

const open: AppleHost[] = [];
afterEach(async () => {
  for (const host of open.splice(0)) await host.dispose();
});

function host(program = PROGRAM, answerTimeoutMs = 10_000) {
  const logs: string[] = [];
  let spawned = 0;
  const started = startAppleHost({
    spawn: () => {
      spawned += 1;
      return new Worker(program, { eval: true });
    },
    log: (message) => logs.push(message),
    answerTimeoutMs,
  });
  open.push(started);
  return { host: started, logs, spawned: () => spawned };
}

const never = new AbortController().signal;

const DOWNLOAD = `
const { parentPort } = require('node:worker_threads');
let job;
parentPort.on('message', ({ id, operation }) => {
  if (operation === 'audio') {
    job = id;
    return;
  }
  if (operation === 'writing') parentPort.postMessage({ id: job, progress: true });
  if (operation === 'finish') parentPort.postMessage({ id: job, data: { path: 'audio.m4a' } });
  if (operation) parentPort.postMessage({ id, data: true });
});
`;

describe('运行 Apple 程序的 Worker', () => {
  it('整轨下载持续写入时不受单次答复时限影响，只有完成消息才交出文件', async () => {
    const { host: apple } = host(DOWNLOAD);
    await apple.call('ready', {}, never);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const file = apple
        .call('audio', { download: true }, never, 1000)
        .catch((error: unknown) => error);
      vi.advanceTimersByTime(800);
      await apple.call('writing', {}, never);
      vi.advanceTimersByTime(800);
      await apple.call('finish', {}, never);
      expect(await file).toEqual({ path: 'audio.m4a' });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([0, 999])('下载开始 %d 毫秒后取消，迟到的文件仍交给来源清理', async (elapsed) => {
    const { host: apple } = host(DOWNLOAD);
    await apple.call('ready', {}, never);
    const stop = new AbortController();
    const discarded: unknown[] = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const file = apple.call('audio', { download: true }, stop.signal, 1000, (data) =>
        discarded.push(data),
      );
      vi.advanceTimersByTime(elapsed);
      stop.abort();
      await expect(file).rejects.toMatchObject({ code: 'cancelled' });
      vi.advanceTimersByTime(2);
      await apple.call('finish', {}, never);
      expect(discarded).toEqual([{ path: 'audio.m4a' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('网络代理变了，等未完成的请求答完再另起一个', async () => {
    let proxy = 'a';
    let spawned = 0;
    const apple = startAppleHost({
      spawn: () => {
        spawned += 1;
        return new Worker(PROGRAM, { eval: true });
      },
      environment: () => proxy,
      log: () => {},
    });
    open.push(apple);
    await apple.call('echo', {}, never);
    const running = apple.call('echo', {}, never);
    proxy = 'b';
    await Promise.all([running, apple.call('echo', {}, never)]);
    expect(spawned).toBe(1);
    await apple.call('echo', {}, never);
    await apple.call('echo', {}, never);
    expect(spawned).toBe(2);
  });

  it('第一次请求才启动，并发的请求共用一个', async () => {
    const { host: apple, spawned } = host();
    expect(spawned()).toBe(0);
    const answers = await Promise.all([
      apple.call('echo', { term: '王菲' }, never),
      apple.call('echo', { term: '米津玄師' }, never),
    ]);
    expect(answers).toMatchObject([{ input: { term: '王菲' } }, { input: { term: '米津玄師' } }]);
    expect(spawned()).toBe(1);
  });

  it('按程序答的错误码失败，认不出的当作上游不可用', async () => {
    const { host: apple } = host();
    await expect(apple.call('fail', 'not-found', never)).rejects.toMatchObject({
      code: 'not-found',
    });
    await expect(apple.call('fail', 'terms-required', never)).rejects.toMatchObject({
      code: 'terms-required',
    });
    await expect(apple.call('fail', '别的', never)).rejects.toMatchObject({
      code: 'upstream-unavailable',
    });
  });

  it('取消一项时通知程序，不影响同时进行的另一项', async () => {
    const { host: apple } = host();
    const controller = new AbortController();
    const waiting = apple.call('ignored', {}, controller.signal);
    const other = apple.call('echo', 1, never);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'cancelled' });
    await expect(other).resolves.toMatchObject({ input: 1 });
    await expect(apple.call('cancelled', {}, never)).resolves.toBe(1);
  });

  it.each(['throw', 'exit'])(
    '程序中途停止（%s）时未完成的请求失败，下一次另起一个',
    async (end) => {
      const { host: apple, logs, spawned } = host();
      const waiting = apple.call('ignored', {}, never);
      const last = apple.call(end, {}, never);
      await expect(waiting).rejects.toMatchObject({ code: 'upstream-unavailable' });
      await expect(last).rejects.toMatchObject({ code: 'upstream-unavailable' });
      await expect(apple.call('echo', 1, never)).resolves.toMatchObject({ input: 1 });
      expect(spawned()).toBe(2);
      expect(logs).toHaveLength(1);
    },
  );

  it('程序启动失败时答上游不可用', async () => {
    const { host: apple } = host(`throw new Error('缺少程序文件')`);
    await expect(apple.call('echo', 1, never)).rejects.toMatchObject({
      code: 'upstream-unavailable',
    });
  });

  it('程序停止响应时按超时失败，并换一个 Worker', async () => {
    const { host: apple, spawned } = host(PROGRAM, 1000);
    await apple.call('echo', 1, never);
    await expect(apple.call('hang', {}, never)).rejects.toMatchObject({ code: 'timeout' });
    await expect(apple.call('echo', 2, never)).resolves.toMatchObject({ input: 2 });
    expect(spawned()).toBe(2);
  });

  it('关闭时未完成的请求按取消失败，之后不再启动', async () => {
    const { host: apple, spawned } = host();
    const waiting = apple.call('ignored', {}, never);
    const failed = expect(waiting).rejects.toMatchObject({ code: 'cancelled' });
    await apple.dispose();
    await failed;
    await expect(apple.call('echo', 1, never)).rejects.toMatchObject({ code: 'cancelled' });
    expect(spawned()).toBe(1);
  });
});
