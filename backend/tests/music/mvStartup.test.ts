import { once } from 'node:events';
import { createServer, request, type IncomingMessage } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import type { MusicSourceFile } from '../../../src/server/musicSource.ts';
import { startMusicStream } from '../../music/musicStream.ts';

const PATH = '/music/stream/am/mv_123.m4a?q=320k';
const FILE: MusicSourceFile = {
  size: 8,
  requestedQuality: '320k',
  actualQuality: null,
  async *read(start, end) {
    yield Buffer.from('abcdefgh').subarray(start, end + 1);
  },
};

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  vi.useRealTimers();
});

/** 只推进等待响应和接续的时钟。先等本机服务器收到请求，再开始计时 */
async function fixture() {
  let ready!: (file: MusicSourceFile) => void;
  let fail!: (error: Error) => void;
  const file = new Promise<MusicSourceFile>((resolve, reject) => {
    ready = resolve;
    fail = reject;
  });
  let stopped = false;
  let notifyStop!: () => void;
  const cancelled = new Promise<void>((resolve) => {
    notifyStop = resolve;
  });
  let available = true;
  const stream = startMusicStream({
    trustedOrigin: () => null,
    resolve: async () => {
      throw new Error('不应查询远端地址');
    },
    files: {
      owns: () => true,
      async open(_ref, _quality, signal) {
        if (!available) throw new MusicError('upstream-unavailable');
        signal.addEventListener('abort', () => {
          stopped = true;
          notifyStop();
        });
        const result = await file;
        signal.throwIfAborted();
        return result;
      },
    },
  });
  const server = createServer(stream.handle);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => {
    stream.dispose();
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('没有本机端口');
  const origin = `http://127.0.0.1:${address.port}`;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  async function open(path = PATH, range?: string, method = 'GET') {
    const accepted = once(server, 'request');
    const client = request(origin + path, {
      method,
      agent: false,
      headers: range ? { Range: range } : {},
    });
    const answer = new Promise<IncomingMessage>((resolve, reject) => {
      client.once('response', resolve);
      client.once('error', reject);
    }).then(async (response) => {
      const chunks: Buffer[] = [];
      for await (const part of response) {
        if (!Buffer.isBuffer(part)) throw new Error('应答不是字节流');
        chunks.push(part);
      }
      return {
        status: response.statusCode,
        location: response.headers.location,
        cache: response.headers['cache-control'],
        range: response.headers['content-range'],
        text: Buffer.concat(chunks).toString(),
      };
    });
    void answer.catch(() => {});
    client.end();
    await accepted;
    return { answer, abort: () => client.destroy() };
  }

  return {
    open,
    stream,
    cancelled,
    ready: () => ready(FILE),
    fail: () => fail(new MusicError('rate-limited')),
    stopped: () => stopped,
    offline: () => {
      available = false;
    },
  };
}

describe('Apple MV 音轨起播', () => {
  it('慢打开由本机接续，来源已离线时仍能读到原来的范围并继续跳读', async () => {
    const f = await fixture();
    const first = await f.open(PATH, 'bytes=2-4');
    await vi.advanceTimersByTimeAsync(7100);
    f.offline();
    f.ready();
    const next = await first.answer;
    expect(next).toMatchObject({ status: 307, cache: 'no-store', text: '' });
    expect(next.location).toMatch(/^\/music\/stream\/am\/mv_123\.m4a\?q=320k&resume=[\w-]+$/);
    const follow = await f.open(next.location, 'bytes=2-4');
    expect(await follow.answer).toMatchObject({ status: 206, range: 'bytes 2-4/8', text: 'cde' });
    expect(await (await f.open(PATH, 'bytes=6-')).answer).toMatchObject({
      status: 206,
      text: 'gh',
    });
    expect(f.stream.failures(0).items).toEqual([]);
  });

  it('接续地址只限原曲、原档位和一次 GET，错误尝试不消耗它', async () => {
    const f = await fixture();
    const first = await f.open();
    await vi.advanceTimersByTimeAsync(7100);
    const { location } = await first.answer;
    if (!location) throw new Error('没有接续地址');
    for (const bad of [
      location.replace('320k', 'flac24bit'),
      location.replace('mv_123', 'mv_456'),
      location.replace('/am/', '/wy/'),
      location + '&hold=open',
      location + '&resume=other',
    ]) {
      expect((await (await f.open(bad)).answer).status).toBe(404);
    }
    expect((await (await f.open(location, undefined, 'HEAD')).answer).status).toBe(404);
    const next = await f.open(location);
    f.ready();
    expect(await next.answer).toMatchObject({ status: 200, text: 'abcdefgh' });
    expect((await (await f.open(location)).answer).status).toBe(404);
  });

  it('重连间隙来源报错，记下原来的失败并答静音，不重新打开', async () => {
    const f = await fixture();
    const first = await f.open();
    await vi.advanceTimersByTimeAsync(7100);
    const { location } = await first.answer;
    f.offline();
    f.fail();
    const next = await f.open(location);
    expect((await next.answer).text.startsWith('RIFF')).toBe(true);
    expect(f.stream.failures(0).items).toMatchObject([{ code: 'rate-limited' }]);
  });

  it.each(['过期', '清缓存', '释放'])('%s后无人接续时撤销等待，不记为播放失败', async (cause) => {
    const f = await fixture();
    const first = await f.open();
    await vi.advanceTimersByTimeAsync(7100);
    const { location } = await first.answer;
    expect(f.stopped()).toBe(false);
    if (cause === '过期') await vi.advanceTimersByTimeAsync(1600);
    else if (cause === '清缓存') f.stream.clear();
    else f.stream.dispose();
    expect(f.stopped()).toBe(true);
    expect((await (await f.open(location)).answer).status).toBe(404);
    expect(f.stream.failures(0).items).toEqual([]);
  });

  it('一个读者放弃，另一个读者仍能接续', async () => {
    const f = await fixture();
    const first = await f.open();
    const second = await f.open();
    await vi.advanceTimersByTimeAsync(7100);
    const next = await f.open((await second.answer).location);
    expect((await first.answer).status).toBe(307);
    await vi.advanceTimersByTimeAsync(1600);
    expect(f.stopped()).toBe(false);
    f.ready();
    expect(await next.answer).toMatchObject({ status: 200, text: 'abcdefgh' });
  });

  it.each([false, true])('用户在等待时切歌立即撤销打开（已接续 %s）', async (resumed) => {
    const f = await fixture();
    let current = await f.open();
    if (resumed) {
      await vi.advanceTimersByTimeAsync(7100);
      current = await f.open((await current.answer).location);
    }
    current.abort();
    await f.cancelled;
    expect(f.stream.failures(0).items).toEqual([]);
  });

  it('持续卡住时最多接续三次，最后报一次超时并取消来源', async () => {
    const f = await fixture();
    let current = await f.open();
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(7100);
      const redirect = await current.answer;
      expect(redirect.status).toBe(307);
      current = await f.open(redirect.location);
    }
    await vi.advanceTimersByTimeAsync(7100);
    expect((await current.answer).text.startsWith('RIFF')).toBe(true);
    expect(f.stopped()).toBe(true);
    expect(f.stream.failures(0).items).toMatchObject([{ code: 'timeout' }]);
  });

  it('快速起播、普通歌曲、其他平台及预开不经过接续地址', async () => {
    const f = await fixture();
    expect((await (await f.open(PATH + '&hold=open', undefined, 'HEAD')).answer).status).toBe(200);
    const song = await f.open(PATH.replace('mv_123', '123'));
    const other = await f.open(PATH.replace('/am/', '/bl/'));
    await vi.advanceTimersByTimeAsync(8000);
    f.ready();
    const fast = await f.open();
    for (const response of [song, other, fast]) {
      expect(await response.answer).toMatchObject({ status: 200, text: 'abcdefgh' });
    }
  });
});
