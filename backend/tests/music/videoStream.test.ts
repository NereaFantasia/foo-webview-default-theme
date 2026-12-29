import { once } from 'node:events';
import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startMusicStream, type MusicStreamOptions } from '../../music/musicStream.ts';

const CLEANUP: (() => void)[] = [];

afterEach(() => {
  for (const release of CLEANUP.splice(0)) release();
});

async function localVideo(openVideo: NonNullable<MusicStreamOptions['openVideo']>) {
  const stream = startMusicStream({
    trustedOrigin: () => null,
    resolve: async () => {
      throw new Error('画面不能触发音频请求');
    },
    openVideo,
  });
  const server = createServer((request, response) => stream.video(request, response));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  CLEANUP.push(() => {
    stream.dispose();
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('没有本机端口');
  const path = stream.videoPath({ platform: 'am', id: 'mv_1' }, 720);
  return { url: `http://127.0.0.1:${address.port}${path}`, stream };
}

describe('视频请求的生命周期', () => {
  it('播放器在等待画面期间离开，来源能收到打开请求的取消信号', async () => {
    let accepted: AbortSignal | undefined;
    const { url, stream } = await localVideo((_ref, signal) => {
      accepted = signal;
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const stop = new AbortController();
    const response = fetch(url, { signal: stop.signal }).catch(() => null);
    await vi.waitFor(() => expect(accepted).toBeDefined());
    stop.abort();
    await response;
    await vi.waitFor(() => expect(accepted?.aborted).toBe(true));
    expect(stream.failures(0).items).toEqual([]);
  });

  it('画质切换中取消旧请求，不打断仍在等待的另一段范围', async () => {
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const opened: AbortSignal[] = [];
    const { url } = await localVideo(async (_ref, signal) => {
      opened.push(signal);
      await pending;
      signal.throwIfAborted();
      return {
        size: 12,
        async *read(start, end) {
          yield Buffer.from('abcdefghijkl').subarray(start, end + 1);
        },
      };
    });
    const controller = new AbortController();
    const old = fetch(url, { signal: controller.signal }).catch(() => null);
    await vi.waitFor(() => expect(opened.length).toBe(1));
    const next = fetch(url, { headers: { Range: 'bytes=4-7' } });
    await vi.waitFor(() => expect(opened.length).toBe(2));
    controller.abort();
    await old;
    try {
      await vi.waitFor(() => expect(opened[0]?.aborted).toBe(true));
    } finally {
      resume();
    }
    const reply = await next;
    expect(reply.status).toBe(206);
    expect(await reply.text()).toBe('efgh');
  });
});

describe('视频关键帧范围', () => {
  const index = {
    size: 12,
    codec: 'avc1.64001f',
    description: 'AWQAH//hAAFnAQABaA==',
    frames: [{ time: 0, offset: 4, size: 4 }],
  };

  it('帧预览与视频同一令牌和画质，仅返回索引或指定的单帧', async () => {
    const { url } = await localVideo(async (_ref, _signal, tier, purpose) => ({
      size: 12,
      keyframes: async () => (tier === 720 && purpose === 'preview' ? index : null),
      async *read(start, end) {
        yield Buffer.from('abcdefghijkl').subarray(start, end + 1);
      },
    }));
    const address = url + '&preview=1';
    const description = await fetch(address);
    expect(description.status).toBe(200);
    expect(description.headers.get('cache-control')).toBe('no-store');
    expect(await description.json()).toEqual(index);
    const data = await fetch(address, { headers: { Range: 'bytes=4-7' } });
    expect(data.status).toBe(206);
    expect(data.headers.get('content-range')).toBe('bytes 4-7/12');
    expect(data.headers.get('access-control-expose-headers')).toBe('Content-Range');
    expect(await data.text()).toBe('efgh');
    for (const range of ['bytes=4-', 'bytes=0-11', 'bytes=0-0,4-7', 'wrong']) {
      expect((await fetch(address, { headers: { Range: range } })).status).toBe(416);
    }
    expect((await fetch(address.replace(/k=[a-f0-9]+/, 'k=wrong'))).status).toBe(403);
    expect((await fetch(address + '&preview=1')).status).toBe(404);
    expect((await fetch(address + '&a=1')).status).toBe(404);
  });

  it('帧预览没有索引时不回送整个文件，普通视频范围仍正常', async () => {
    const { url } = await localVideo(async () => ({
      size: 12,
      async *read(start, end) {
        yield Buffer.from('abcdefghijkl').subarray(start, end + 1);
      },
    }));
    const missing = await fetch(url + '&preview=1');
    expect(missing.status).toBe(204);
    expect(await missing.text()).toBe('');
    expect(await (await fetch(url, { headers: { Range: 'bytes=4-7' } })).text()).toBe('efgh');
  });
});
