import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import type { MusicQuality, MusicRef } from '../../../src/server/musicObjects.ts';
import { startMusicStream } from '../../music/musicStream.ts';
import { createSharedDownloads } from '../../music/sharedDownload.ts';
import { isSilent } from '../../../tests/fixtures/silentAnswer.ts';
import { MUSIC_FAILURE_LIMIT, type MusicResource } from '../../../src/server/musicProtocol.ts';
import type { MusicSourceFile } from '../../../src/server/musicSource.ts';

const SERVERS: Server[] = [];
const AUDIO = Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 256));

afterEach(async () => {
  for (const server of SERVERS.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handler);
  SERVERS.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  return `http://127.0.0.1:${address.port}`;
}

/**
 * 按 Range 返回固定的字节，并记录收到的请求。给了 `cut` 时，不带 Range 的整首读取只送出这么多字节就断开。
 * `ignoreRange` 时一律返回整首
 */
async function upstream(cut?: number, ignoreRange = false) {
  const requests: IncomingMessage['headers'][] = [];
  const urls: string[] = [];
  const origin = await listen((request, response) => {
    requests.push(request.headers);
    urls.push(request.url ?? '');
    const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    if (!match || ignoreRange) {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': AUDIO.length });
      if (cut !== undefined && !match)
        return response.write(AUDIO.subarray(0, cut), () => response.destroy());
      return response.end(AUDIO);
    }
    const [start, end] = [Number(match[1]), match[2] ? Number(match[2]) : AUDIO.length - 1];
    response.writeHead(206, {
      'Content-Type': 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${AUDIO.length}`,
      'Content-Length': end - start + 1,
    });
    response.end(AUDIO.subarray(start, end + 1));
  });
  return { origin, requests, urls };
}

function resource(
  url: string,
  actualQuality: MusicResource['actualQuality'] = null,
  unblocked = false,
): MusicResource {
  return {
    ref: { platform: 'wy', id: '7' },
    url,
    requestedQuality: '320k',
    actualQuality,
    expiresAt: null,
    unblocked,
  };
}

async function stream(options: Parameters<typeof startMusicStream>[0]) {
  const music = startMusicStream(options);
  const base = await listen((request, response) => music.handle(request, response));
  return { base, music };
}

describe('音频路由只请求公网地址', () => {
  it('上游地址是内网 IP 且不与 lxserver 同源时，不发起请求，答静音', async () => {
    const { origin, requests } = await upstream();
    const { base } = await stream({
      resolve: async () => resource(`${origin}/a.mp3`),
      trustedOrigin: () => null,
    });
    expect(await isSilent(fetch(`${base}/music/stream/wy/7.mp3?q=320k`))).toBe(true);
    expect(requests).toEqual([]);
  });

  it('与 lxserver 同源的地址重定向到内网时不跟随，答静音', async () => {
    const { origin: target, requests } = await upstream();
    const other = target.replace('127.0.0.1', '127.0.0.2');
    const trusted = await listen((_request, response) => {
      response.writeHead(302, { Location: `${other}/a.mp3` });
      response.end();
    });
    const { base } = await stream({
      resolve: async () => resource(`${trusted}/a`),
      trustedOrigin: () => trusted,
    });
    expect(await isSilent(fetch(`${base}/music/stream/wy/7.mp3?q=320k`))).toBe(true);
    expect(requests).toEqual([]);
  });
});

describe('音频路由', () => {
  it.each([
    '/music/stream/wy/7.ogg?q=320k',
    '/music/stream/xx/7.mp3?q=320k',
    '/music/stream/wy/7.mp3',
    '/music/stream/wy/7.mp3?q=192k',
    '/music/stream/wy/7.mp3?q=320k&x=1',
    '/music/stream/wy/7.mp3?q=320k&hold=2',
    '/music/stream/wy/7.mp3?q=320k&hold=1&x=1',
    '/music/stream/wy/a%2Fb.mp3?q=320k',
  ])('路径或档位无效时返回 404：%s', async (path) => {
    const resolve = vi.fn();
    const { base } = await stream({ resolve, trustedOrigin: () => null });
    expect((await fetch(base + path)).status).toBe(404);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('HEAD 请求按扩展名立即应答，不解析地址', async () => {
    const resolve = vi.fn();
    const { base } = await stream({ resolve, trustedOrigin: () => null });
    const answer = await fetch(`${base}/music/stream/wy/7.flac?q=flac`, { method: 'HEAD' });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('audio/flac');
    expect(answer.headers.get('accept-ranges')).toBe('bytes');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('GET 转发 Range 与上游的长度，同一首同时打开时只解析一次地址，之后复用', async () => {
    const { origin, requests } = await upstream();
    const resolve = vi.fn(async () => resource(`${origin}/a.mp3`, 'flac'));
    const { base } = await stream({ resolve, trustedOrigin: () => origin });
    const path = `${base}/music/stream/wy/7.flac?q=flac`;
    const [first, second] = await Promise.all([
      fetch(path, { headers: { Range: 'bytes=0-1023' } }),
      fetch(path, { headers: { Range: 'bytes=1024-2047' } }),
    ]);
    expect(first.status).toBe(206);
    expect(first.headers.get('content-range')).toBe('bytes 0-1023/4096');
    expect(first.headers.get('content-type')).toBe('audio/flac');
    expect(Buffer.from(await first.arrayBuffer())).toEqual(AUDIO.subarray(0, 1024));
    expect(Buffer.from(await second.arrayBuffer())).toEqual(AUDIO.subarray(1024, 2048));
    const whole = await fetch(path);
    expect(whole.status).toBe(200);
    expect((await whole.arrayBuffer()).byteLength).toBe(4096);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith(
      { platform: 'wy', id: '7' },
      'flac',
      expect.any(AbortSignal),
      [],
    );
    expect(requests.map((headers) => headers.range)).toEqual([
      'bytes=0-1023',
      'bytes=1024-2047',
      undefined,
    ]);
  });

  it('不转发上游的 Content-Type，按实际档位设置。网易云把 FLAC 标成 audio/mpeg', async () => {
    const { origin } = await upstream();
    const resolve = async () => resource(`${origin}/a`, 'flac24bit');
    const { base } = await stream({ resolve, trustedOrigin: () => origin });
    const answer = await fetch(`${base}/music/stream/wy/7.flac?q=flac24bit`);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('audio/flac');
    expect((await answer.arrayBuffer()).byteLength).toBe(AUDIO.length);
  });

  it('实际档位是 MP3 时设置 audio/mpeg。解灰或音源脚本可能把 MP3 填进 .flac 地址', async () => {
    const { origin } = await upstream();
    const resolve = async () => resource(`${origin}/a`, '320k');
    const { base } = await stream({ resolve, trustedOrigin: () => origin });
    const answer = await fetch(`${base}/music/stream/wy/7.flac?q=flac`);
    expect(answer.headers.get('content-type')).toBe('audio/mpeg');
  });

  it('实际档位未知时不设置 Content-Type，交给播放器按内容识别', async () => {
    const { origin } = await upstream();
    const resolve = async () => resource(`${origin}/a`);
    const { base } = await stream({ resolve, trustedOrigin: () => origin });
    const answer = await fetch(`${base}/music/stream/wy/7.flac?q=flac`);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBeNull();
  });

  it('解析地址失败或上游拒绝时答静音，失败不留在缓存里', async () => {
    const { origin } = await upstream();
    const resolve = vi
      .fn<Parameters<typeof startMusicStream>[0]['resolve']>()
      .mockRejectedValueOnce(new Error('取不到'))
      .mockResolvedValue(resource(`${origin}/a.mp3`));
    const { base } = await stream({ resolve, trustedOrigin: () => origin });
    const path = `${base}/music/stream/wy/7.mp3?q=320k`;
    expect(await isSilent(fetch(path))).toBe(true);
    vi.useFakeTimers({ now: Date.now() + 5000, toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    expect(await isSilent(fetch(path))).toBe(false);
    expect(resolve).toHaveBeenCalledTimes(2);
    const refused = await listen((_request, response) => {
      response.writeHead(403);
      response.end();
    });
    const other = await stream({
      resolve: async () => resource(`${refused}/a.mp3`),
      trustedOrigin: () => refused,
    });
    expect(await isSilent(fetch(`${other.base}/music/stream/wy/7.mp3?q=320k`))).toBe(true);
  });

  describe('地址打不开时更换音源', () => {
    type Resolve = Parameters<typeof startMusicStream>[0]['resolve'];
    const PATH = '/music/stream/kw/7.mp3?q=320k';

    /** `/bad` 返回 404，`/slow` 不响应，其余返回整首 */
    async function flaky() {
      return listen((request, response) => {
        if (request.url === '/slow') return;
        if (request.url === '/bad') {
          response.writeHead(404);
          return response.end();
        }
        response.writeHead(200, { 'Content-Length': AUDIO.length });
        response.end(AUDIO);
      });
    }

    const lx = (url: string, sourceName: string): MusicResource => ({
      ...resource(url),
      ref: { platform: 'kw', id: '7' },
      sourceName,
    });

    it('排除打不开的音源后重新取，取到可播放的就转发。记录哪个失败、哪个成功，之后复用这个地址', async () => {
      const origin = await flaky();
      const resolve = vi.fn<Resolve>(async (_ref, _quality, _signal, exclude = []) =>
        exclude.includes('长青') ? lx(`${origin}/good`, '野花') : lx(`${origin}/bad`, '长青'),
      );
      const played = vi.fn();
      const { base } = await stream({ resolve, trustedOrigin: () => origin, played });
      const answer = await fetch(base + PATH);
      expect(answer.status).toBe(200);
      expect((await answer.arrayBuffer()).byteLength).toBe(AUDIO.length);
      expect(resolve.mock.calls.map((call) => call[3])).toEqual([[], ['长青']]);
      expect(played.mock.calls).toEqual([
        ['kw', '长青', false],
        ['kw', '野花', true],
      ]);
      expect((await fetch(base + PATH)).status).toBe(200);
      expect(resolve).toHaveBeenCalledTimes(2);
    });

    it('最多试四个音源，都打不开时答静音，失败记为「地址打不开」，不留在缓存里', async () => {
      const origin = await flaky();
      const resolve = vi.fn<Resolve>(async (_ref, _quality, _signal, exclude = []) =>
        lx(`${origin}/bad`, `音源${exclude.length}`),
      );
      const { base, music } = await stream({ resolve, trustedOrigin: () => origin });
      expect(await isSilent(fetch(base + PATH))).toBe(true);
      expect(resolve.mock.calls.map((call) => call[3]?.length)).toEqual([0, 1, 2, 3]);
      expect(music.failures(0).items.map((item) => item.code)).toEqual(['unplayable']);
      vi.useFakeTimers({ now: Date.now() + 5000, toFake: ['Date'] });
      onTestFinished(() => void vi.useRealTimers());
      expect(await isSilent(fetch(base + PATH))).toBe(true);
      expect(resolve).toHaveBeenCalledTimes(8);
    });

    it('换音源后取不到地址是候选用完了，仍记为「地址打不开」', async () => {
      const origin = await flaky();
      const resolve = vi
        .fn<Resolve>()
        .mockResolvedValueOnce(lx(`${origin}/bad`, '长青'))
        .mockRejectedValueOnce(new MusicError('upstream-unavailable'));
      const { base, music } = await stream({ resolve, trustedOrigin: () => origin });
      expect(await isSilent(fetch(base + PATH))).toBe(true);
      expect(music.failures(0).items.map((item) => item.code)).toEqual(['unplayable']);
    });

    it('没报音源名的来源不更换音源，打不开就是失败', async () => {
      const origin = await flaky();
      const resolve = vi.fn<Resolve>(async () => ({
        ...lx(`${origin}/bad`, 'x'),
        sourceName: undefined,
      }));
      const played = vi.fn();
      const { base } = await stream({ resolve, trustedOrigin: () => origin, played });
      expect(await isSilent(fetch(base + PATH))).toBe(true);
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(played).not.toHaveBeenCalled();
    });

    it('上游迟迟不给响应头也算这个音源不行，换下一个', async () => {
      const origin = await flaky();
      const resolve = vi.fn<Resolve>(async (_ref, _quality, _signal, exclude = []) =>
        exclude.length ? lx(`${origin}/good`, '野花') : lx(`${origin}/slow`, '长青'),
      );
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        const { base } = await stream({ resolve, trustedOrigin: () => origin });
        const pending = fetch(base + PATH);
        await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
        // 先让取到地址后的等待计时挂上，再快进
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(15_000);
        expect((await pending).status).toBe(200);
        expect(resolve.mock.calls.map((call) => call[3])).toEqual([[], ['长青']]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('同时取地址的数量有上限，排队的后到先取', async () => {
    const pending: (() => void)[] = [];
    const resolve = vi.fn(
      (ref: { id: string }) =>
        new Promise<MusicResource>((done) =>
          pending.push(() => done(resource(`http://127.0.0.1:9/${ref.id}`))),
        ),
    );
    const { base, music } = await stream({ resolve, trustedOrigin: () => null });
    const requests: Promise<boolean>[] = [];
    for (let id = 1; id <= 6; id += 1) {
      requests.push(isSilent(fetch(`${base}/music/stream/wy/${id}.mp3?q=320k`)));
      // 排队顺序就是到达顺序，请求之间隔开一点，免得同时到达
      await new Promise((wake) => setTimeout(wake, 20));
    }
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(4));
    pending.shift()?.();
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(5));
    expect(resolve.mock.calls[4]?.[0]).toMatchObject({ id: '6' });
    for (const done of pending.splice(0)) done();
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(6));
    for (const done of pending.splice(0)) done();
    expect(await Promise.all(requests)).toEqual(Array(6).fill(true));
    music.dispose();
  });

  it('fb2k 断开时结束上游请求', async () => {
    let closed = false;
    const slow = await listen((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      response.write(AUDIO);
      response.once('close', () => {
        closed = true;
      });
    });
    const { base, music } = await stream({
      resolve: async () => resource(`${slow}/a.mp3`),
      trustedOrigin: () => slow,
    });
    const controller = new AbortController();
    const answer = await fetch(`${base}/music/stream/wy/7.mp3?q=320k`, {
      signal: controller.signal,
    });
    expect(answer.status).toBe(200);
    controller.abort();
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(music.failures(0).items).toEqual([]);
  });
});

/** 读到连接断开为止，返回已收到的字节与是否读完 */
async function drain(answer: Response) {
  const reader = answer.body?.getReader();
  if (!reader) throw new Error('没有响应体');
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { bytes: Buffer.concat(chunks), complete: true };
      chunks.push(Buffer.from(value));
    }
  } catch {
    return { bytes: Buffer.concat(chunks), complete: false };
  }
}

describe('断流续传', () => {
  it('上游中途断开时重新取地址，从已转发的字节处接着要，fb2k 收到完整的一首', async () => {
    const { origin, requests, urls } = await upstream(1000);
    const resolve = vi
      .fn<Parameters<typeof startMusicStream>[0]['resolve']>()
      .mockResolvedValueOnce(resource(`${origin}/a.mp3`))
      .mockResolvedValue(resource(`${origin}/b.mp3`));
    const { base, music } = await stream({ resolve, trustedOrigin: () => origin });
    const answer = await fetch(`${base}/music/stream/wy/7.mp3?q=320k`);
    expect(answer.status).toBe(200);
    expect(await drain(answer)).toEqual({ bytes: AUDIO, complete: true });
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(urls).toEqual(['/a.mp3', '/b.mp3']);
    expect(requests[1]?.range).toMatch(/^bytes=\d+-4095$/);
    expect(music.failures(0).items).toEqual([]);
  });

  it('续传的应答接不上时不拼进去，连续失败三次就断开并记下失败', { timeout: 15000 }, async () => {
    const { origin, requests } = await upstream(1000, true);
    const resolve = vi.fn(async () => resource(`${origin}/a.mp3`));
    const { base, music } = await stream({ resolve, trustedOrigin: () => origin });
    const answer = await fetch(`${base}/music/stream/wy/7.mp3?q=320k`);
    const { bytes, complete } = await drain(answer);
    expect(complete).toBe(false);
    expect(bytes.length).toBeLessThan(AUDIO.length);
    expect(bytes).toEqual(AUDIO.subarray(0, bytes.length));
    expect(resolve).toHaveBeenCalledTimes(4);
    expect(requests).toHaveLength(4);
    expect(music.failures(0).items).toMatchObject([
      { ref: { platform: 'wy', id: '7' }, code: 'upstream-unavailable' },
    ]);
  });
});

describe('整首留在内存里', () => {
  const NOTICE = '/music/stream/wy/7.flac?q=flac&hold=1';
  const PLAIN = '/music/stream/wy/7.flac?q=flac';

  /** 起一个后端，页面先发 HEAD 通知。`notify` 为假时不通知 */
  async function held(options: { cut?: number; notify?: boolean } = {}) {
    const up = await upstream(options.cut);
    const resolve = vi.fn(async () => resource(`${up.origin}/a.mp3`, 'flac'));
    const { base, music } = await stream({ resolve, trustedOrigin: () => up.origin });
    if (options.notify !== false) {
      const notice = await fetch(base + NOTICE, { method: 'HEAD' });
      expect(notice.status).toBe(200);
    }
    return { ...up, resolve, music, path: base + PLAIN, base };
  }

  it('通知之后对原地址的整首与各种 Range 读取只向上游请求一次，都从内存给出', async () => {
    const { path, requests, resolve } = await held();
    const whole = await fetch(path);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('audio/flac');
    expect(whole.headers.get('content-length')).toBe('4096');
    expect(Buffer.from(await whole.arrayBuffer())).toEqual(AUDIO);
    const reads = [
      ['bytes=1024-2047', 'bytes 1024-2047/4096', AUDIO.subarray(1024, 2048)],
      ['bytes=4000-', 'bytes 4000-4095/4096', AUDIO.subarray(4000)],
      ['bytes=-100', 'bytes 3996-4095/4096', AUDIO.subarray(3996)],
    ] as const;
    for (const [range, contentRange, bytes] of reads) {
      const part = await fetch(path, { headers: { Range: range } });
      expect(part.status).toBe(206);
      expect(part.headers.get('content-range')).toBe(contentRange);
      expect(Buffer.from(await part.arrayBuffer())).toEqual(bytes);
    }
    expect(requests.map((headers) => headers.range)).toEqual([undefined]);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('没通知过的曲目照旧逐次转发，不进内存', async () => {
    const { path, requests } = await held({ notify: false });
    await (await fetch(path, { headers: { Range: 'bytes=0-9' } })).arrayBuffer();
    await (await fetch(path, { headers: { Range: 'bytes=0-9' } })).arrayBuffer();
    expect(requests).toHaveLength(2);
  });

  it('重复通知无害，通知之后立刻来的几个读者共用一次下载', async () => {
    const { path, base, requests } = await held();
    await fetch(base + NOTICE, { method: 'HEAD' });
    const answers = await Promise.all([
      fetch(path),
      fetch(path, { headers: { Range: 'bytes=100-199' } }),
      fetch(path, { headers: { Range: 'bytes=3000-' } }),
    ]);
    expect(Buffer.from(await answers[0].arrayBuffer())).toEqual(AUDIO);
    expect(Buffer.from(await answers[1].arrayBuffer())).toEqual(AUDIO.subarray(100, 200));
    expect(Buffer.from(await answers[2].arrayBuffer())).toEqual(AUDIO.subarray(3000));
    expect(requests).toHaveLength(1);
  });

  it('Range 落在整首之外返回 416', async () => {
    const { path } = await held();
    const answer = await fetch(path, { headers: { Range: 'bytes=5000-' } });
    expect(answer.status).toBe(416);
    expect(answer.headers.get('content-range')).toBe('bytes */4096');
  });

  it('上游中途断开时从已下载的字节处续传，读者拿到完整的一首', async () => {
    const { path, requests } = await held({ cut: 1000 });
    const answer = await fetch(path);
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(AUDIO);
    expect(requests.map((headers) => headers.range)).toEqual([undefined, 'bytes=1000-']);
  });

  it('clear 之后不再从内存给出，读取退回逐次转发', async () => {
    const { path, requests, music } = await held();
    await (await fetch(path)).arrayBuffer();
    music.clear();
    expect(Buffer.from(await (await fetch(path)).arrayBuffer())).toEqual(AUDIO);
    expect(requests).toHaveLength(2);
  });

  it('上游不给长度时留不住：读者退回逐次转发，照样拿到整首', async () => {
    let opened = 0;
    const origin = await listen((_request, response) => {
      opened += 1;
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      response.end(AUDIO);
    });
    const { base } = await stream({
      resolve: async () => resource(`${origin}/a.mp3`, 'flac'),
      trustedOrigin: () => origin,
    });
    await fetch(base + NOTICE, { method: 'HEAD' });
    const answer = await fetch(base + PLAIN);
    expect(answer.status).toBe(200);
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(AUDIO);
    expect(opened).toBe(2);
  });

  it('hold 只认 HEAD 上的 hold=1：GET 带它、别的值、多余的参数都返回 404', async () => {
    const { base } = await held({ notify: false });
    expect((await fetch(base + NOTICE)).status).toBe(404);
    for (const path of ['&hold=2', '&hold=1&x=1'])
      expect((await fetch(base + PLAIN + path, { method: 'HEAD' })).status).toBe(404);
  });
});

describe('失败记录', () => {
  it('记录解析地址失败与上游拒绝的原因，序号递增，只返回给定序号之后的', async () => {
    const refused = await listen((_request, response) => {
      response.writeHead(403);
      response.end();
    });
    const resolve = vi
      .fn<Parameters<typeof startMusicStream>[0]['resolve']>()
      .mockRejectedValueOnce(new MusicError('membership-required'))
      .mockResolvedValue(resource(`${refused}/a.mp3`));
    const { base, music } = await stream({ resolve, trustedOrigin: () => refused });
    expect(music.failures(0)).toEqual({ latest: 0, items: [], sources: [] });
    expect(await isSilent(fetch(`${base}/music/stream/wy/7.mp3?q=320k`))).toBe(true);
    expect(await isSilent(fetch(`${base}/music/stream/wy/8.mp3?q=320k`))).toBe(true);
    const { latest, items } = music.failures(0);
    expect(items).toMatchObject([
      { ref: { platform: 'wy', id: '7' }, code: 'membership-required' },
      { ref: { platform: 'wy', id: '8' }, code: 'unplayable' },
    ]);
    const [first, second] = items;
    if (!first || !second) throw new Error('缺少记录');
    expect(second.seq).toBeGreaterThan(first.seq);
    expect(first.seq).toBeGreaterThanOrEqual(first.at);
    expect(latest).toBe(second.seq);
    expect(music.failures(first.seq)).toEqual({ latest, items: [second], sources: [] });
    expect(music.failures(latest).items).toEqual([]);
  });

  it('补全的每次打开都记录来源，不是补全的只在上次是补全时记一条，序号与失败共用', async () => {
    const { origin } = await upstream();
    const unblocked = [true, true, false, false];
    const resolve = vi.fn(async () => resource(`${origin}/a.mp3`, null, unblocked.shift()));
    const { base, music } = await stream({ resolve, trustedOrigin: () => origin });
    for (let open = 0; open < 4; open += 1) {
      music.clear();
      const answer = await fetch(`${base}/music/stream/wy/7.mp3?q=320k`);
      expect(answer.status).toBe(200);
      await answer.arrayBuffer();
    }
    const { latest, items, sources } = music.failures(0);
    expect(items).toEqual([]);
    expect(sources.map((item) => item.unblocked)).toEqual([true, true, false]);
    expect(sources.every((item) => item.ref.id === '7')).toBe(true);
    expect(latest).toBe(sources.at(-1)?.seq);
    expect(music.failures(latest).sources).toEqual([]);
  });

  it(`只保留最近 ${MUSIC_FAILURE_LIMIT} 条`, async () => {
    const resolve = vi.fn(async () => {
      throw new MusicError('unplayable');
    });
    const { base, music } = await stream({ resolve, trustedOrigin: () => null });
    for (let id = 1; id <= MUSIC_FAILURE_LIMIT + 1; id += 1)
      await fetch(`${base}/music/stream/wy/${id}.mp3?q=320k`);
    const { items } = music.failures(0);
    expect(items).toHaveLength(MUSIC_FAILURE_LIMIT);
    expect(items[0]?.ref.id).toBe('2');
  });
});

describe('包直接交出的文件', () => {
  const PATH = '/music/stream/bl/BV1PPYk6jEQr_41871804935.m4a?q=128k';

  const FILE: MusicSourceFile = {
    size: AUDIO.length,
    requestedQuality: '128k',
    actualQuality: '128k',
    async *read(start, end) {
      yield AUDIO.subarray(start, end + 1);
    },
  };

  /** `failure` 是打开文件时包抛出的错误 */
  async function direct(failure?: unknown) {
    const resolve = vi.fn();
    const open = vi.fn(async () => {
      if (failure) throw failure;
      return FILE;
    });
    const opened = await stream({
      resolve,
      trustedOrigin: () => null,
      files: { owns: (platform) => platform === 'bl', open },
    });
    return { ...opened, resolve, open };
  }

  it('不取地址，按 Range 答 200 或 206，长度与 Content-Range 按文件大小算，类型是 audio/mp4', async () => {
    const { base, resolve } = await direct();
    const whole = await fetch(base + PATH);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('audio/mp4');
    expect(whole.headers.get('content-length')).toBe(String(AUDIO.length));
    expect(Buffer.from(await whole.arrayBuffer()).equals(AUDIO)).toBe(true);
    for (const [range, start, end] of [
      ['bytes=100-199', 100, 199],
      ['bytes=4000-', 4000, 4095],
      ['bytes=-96', 4000, 4095],
      ['bytes=4000-9999', 4000, 4095],
    ] as const) {
      const answer = await fetch(base + PATH, { headers: { Range: range } });
      expect(answer.status).toBe(206);
      expect(answer.headers.get('content-range')).toBe(`bytes ${start}-${end}/${AUDIO.length}`);
      const body = Buffer.from(await answer.arrayBuffer());
      expect(body.equals(AUDIO.subarray(start, end + 1))).toBe(true);
    }
    expect(resolve).not.toHaveBeenCalled();
  });

  it('Range 的起点越过文件末尾时答 416', async () => {
    const { base } = await direct();
    const answer = await fetch(base + PATH, { headers: { Range: 'bytes=4096-' } });
    expect(answer.status).toBe(416);
    expect(answer.headers.get('content-range')).toBe(`bytes */${AUDIO.length}`);
  });

  it('打开时包抛出的错误是另一份 MusicError，按 code 记进失败记录并答静音', async () => {
    const foreign = Object.assign(new Error('取不到'), { code: 'unplayable' });
    const { base, music } = await direct(foreign);
    expect(await isSilent(fetch(base + PATH))).toBe(true);
    expect(music.failures(0).items).toMatchObject([
      { ref: { platform: 'bl', id: 'BV1PPYk6jEQr_41871804935' }, code: 'unplayable' },
    ]);
  });

  it('打开还没完成时请求中止，把取消传给来源', async () => {
    let opening: AbortSignal | null = null;
    const open = vi.fn(
      (_ref: MusicRef, _quality: MusicQuality, signal: AbortSignal): Promise<MusicSourceFile> => {
        opening = signal;
        return new Promise<MusicSourceFile>((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new MusicError('cancelled')), {
            once: true,
          });
        });
      },
    );
    const { base } = await stream({
      resolve: vi.fn(),
      trustedOrigin: () => null,
      files: { owns: (platform) => platform === 'bl', open },
    });
    const request = new AbortController();
    const pending = fetch(base + PATH, { signal: request.signal }).catch(() => undefined);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    request.abort();
    await pending;
    await vi.waitFor(() => expect(opening?.aborted).toBe(true));
  });

  it('连续预取超过保留上限时，中止最早且无读者的在途打开', async () => {
    const signals = new Map<string, AbortSignal>();
    const open = vi.fn(
      (ref: MusicRef, _quality: MusicQuality, signal: AbortSignal): Promise<MusicSourceFile> => {
        signals.set(ref.id, signal);
        return new Promise<MusicSourceFile>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new MusicError('cancelled')), {
            once: true,
          });
        });
      },
    );
    const { base, music } = await stream({
      resolve: vi.fn(),
      trustedOrigin: () => null,
      files: { owns: (platform) => platform === 'am', open },
    });
    await fetch(`${base}/music/stream/am/1.m4a?q=320k&hold=1`, { method: 'HEAD' });
    await fetch(`${base}/music/stream/am/2.m4a?q=320k&hold=1`, { method: 'HEAD' });
    await vi.waitFor(() => expect(signals.size).toBe(2));
    expect(signals.get('1')?.aborted).toBe(false);
    await fetch(`${base}/music/stream/am/3.m4a?q=320k&hold=1`, { method: 'HEAD' });
    await vi.waitFor(() => expect(signals.get('1')?.aborted).toBe(true));
    expect(signals.get('2')?.aborted).toBe(false);
    music.clear();
    await vi.waitFor(() => {
      expect(signals.get('2')?.aborted).toBe(true);
      expect(signals.get('3')?.aborted).toBe(true);
    });
  });

  /** `broken` 为真时读取报取不到；别的曲目一直打不开，占住同时打开的名额 */
  async function shared() {
    const state = { broken: false };
    const open = vi.fn(async (ref: { readonly id: string }): Promise<MusicSourceFile> => {
      if (ref.id !== 'BV1PPYk6jEQr_41871804935') return new Promise(() => {});
      return {
        ...FILE,
        async *read(start, end) {
          if (state.broken) throw new MusicError('unplayable');
          yield AUDIO.subarray(start, end + 1);
        },
      };
    });
    const opened = await stream({
      resolve: vi.fn(),
      trustedOrigin: () => null,
      files: { owns: (platform) => platform === 'bl', open },
    });
    return { ...opened, open, state };
  }

  it('同一首的几次请求共用一次打开，不排在别的曲目的打开后面', async () => {
    const { base, open } = await shared();
    await (await fetch(base + PATH)).arrayBuffer();
    for (const id of ['B1', 'B2', 'B3', 'B4'])
      void fetch(`${base}/music/stream/bl/${id}.m4a?q=128k`).catch(() => undefined);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(5));
    const part = await fetch(base + PATH, { headers: { Range: 'bytes=0-9' } });
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer()).equals(AUDIO.subarray(0, 10))).toBe(true);
    expect(open).toHaveBeenCalledTimes(5);
  });

  it('读不下去的打开不留，下次请求重新打开', async () => {
    const { base, open, state } = await shared();
    await (await fetch(base + PATH)).arrayBuffer();
    state.broken = true;
    await fetch(base + PATH)
      .then((response) => response.arrayBuffer())
      .catch(() => undefined);
    state.broken = false;
    await fetch(`${base + PATH}&hold=check`, { method: 'HEAD' });
    await (await fetch(base + PATH)).arrayBuffer();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('包已淘汰的文件在回播时重新打开，按新文件的长度回答同一次跳读', async () => {
    let evicted = false;
    const next = Buffer.from('replacement');
    const { base, music } = await stream({
      resolve: vi.fn(),
      trustedOrigin: () => null,
      files: {
        owns: (platform) => platform === 'am',
        async open() {
          const data = evicted ? next : AUDIO;
          return {
            ...FILE,
            size: data.length,
            async *read(start, end) {
              if (evicted && data === AUDIO) throw new MusicError('upstream-unavailable');
              yield data.subarray(start, end + 1);
            },
          };
        },
      },
    });
    const url = base + '/music/stream/am/1.m4a?q=flac24bit';
    expect(Buffer.from(await (await fetch(url)).arrayBuffer())).toEqual(AUDIO);
    evicted = true;
    const part = await fetch(url, { headers: { Range: 'bytes=-4' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 7-10/11');
    expect(await part.text()).toBe('ment');
    expect(music.failures(0).items).toEqual([]);
  });

  it('首段就读不到时答静音，不让播放器收到连接重置', async () => {
    const { base, music } = await stream({
      resolve: vi.fn(),
      trustedOrigin: () => null,
      files: {
        owns: () => true,
        async open() {
          return {
            ...FILE,
            async *read() {
              yield new Uint8Array();
              throw new MusicError('rate-limited');
            },
          };
        },
      },
    });
    expect(await isSilent(fetch(base + PATH))).toBe(true);
    expect(music.failures(0).items).toMatchObject([{ code: 'rate-limited' }]);
  });

  it('并发跳读里较晚失败的旧文件不会使已换好的文件失效', async () => {
    let current = 'A';
    let entered!: () => void;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { base, music } = await stream({
      resolve: vi.fn(),
      trustedOrigin: () => null,
      files: {
        owns: () => true,
        async open() {
          const name = current;
          return {
            ...FILE,
            size: 3,
            async *read(start, end) {
              if (name === 'A' && start === 1) {
                entered();
                await blocked;
              }
              if (name === 'A' && current !== name) throw new MusicError('upstream-unavailable');
              yield Buffer.from(name.repeat(end - start + 1));
            },
          };
        },
      },
    });
    const get = (start: number) =>
      fetch(base + PATH, { headers: { Range: `bytes=${start}-` } }).then((r) => r.text());
    expect(await get(0)).toBe('AAA');
    const late = get(1).catch(() => null);
    await pending;
    current = 'B';
    try {
      expect(await get(2)).toBe('B');
      current = 'C';
    } finally {
      release();
    }
    expect(await late).toBe('BB');
    expect(music.failures(0).items).toEqual([]);
  });

  it.each([false, true])(
    '预打开不读整首，长时间暂停后更新未读的文件（长暂停 %s）',
    async (paused) => {
      let preparing = true;
      let premature = false;
      const { base, music } = await stream({
        resolve: vi.fn(),
        trustedOrigin: () => null,
        files: {
          owns: (platform) => platform === 'am',
          async open() {
            if (!preparing && !paused) throw new MusicError('upstream-unavailable');
            const stale = preparing && paused;
            return {
              ...FILE,
              async *read(start, end) {
                if (preparing) premature = true;
                if (stale) throw new MusicError('unplayable');
                yield AUDIO.subarray(start, end + 1);
              },
            };
          },
        },
      });
      const url = base + '/music/stream/am/1.m4a?q=flac24bit';
      const head = await fetch(url + '&hold=open', { method: 'HEAD' });
      expect(head.status).toBe(200);
      preparing = false;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + (paused ? 600_000 : 0));
      const part = await fetch(url, { headers: { Range: 'bytes=20-49' } }).finally(() =>
        clock.mockRestore(),
      );
      expect(part.status).toBe(206);
      expect(Buffer.from(await part.arrayBuffer())).toEqual(AUDIO.subarray(20, 50));
      expect(premature).toBe(false);
      expect(music.failures(0).items).toEqual([]);
    },
  );

  it('HEAD 通知后经包把整首读进内存，之后的读取与往回拖都从内存给出，不再经包读，也不取地址', async () => {
    const reads: (readonly [number, number])[] = [];
    // 包交出的是 Uint8Array，不是 Buffer
    const open = vi.fn(async (): Promise<MusicSourceFile> => ({
      ...FILE,
      async *read(start, end) {
        reads.push([start, end]);
        yield new Uint8Array(AUDIO.subarray(start, end + 1));
      },
    }));
    const resolve = vi.fn();
    const { base } = await stream({
      resolve,
      trustedOrigin: () => null,
      files: { owns: (platform) => platform === 'bl', open },
    });
    const answer = await fetch(`${base + PATH}&hold=1`, { method: 'HEAD' });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('audio/mp4');
    await vi.waitFor(() => expect(reads).toEqual([[0, AUDIO.length - 1]]));
    for (const [range, start] of [
      ['bytes=4000-', 4000],
      ['bytes=100-', 100],
      ['bytes=0-', 0],
    ] as const) {
      const part = await fetch(base + PATH, { headers: { Range: range } });
      expect(part.status).toBe(206);
      expect(Buffer.from(await part.arrayBuffer()).equals(AUDIO.subarray(start))).toBe(true);
    }
    expect(reads).toHaveLength(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('还在下载时往前拖到远处不等下载，经包直接读；已下到的部分从内存给出', async () => {
    const big = Buffer.alloc(3 * 1024 * 1024).map((_, index) => index % 251);
    const reads: number[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const open = vi.fn(async (): Promise<MusicSourceFile> => ({
      size: big.length,
      requestedQuality: '128k',
      actualQuality: '128k',
      async *read(start, end) {
        reads.push(start);
        // 整首下载读到 64 KB 就停住
        if (start === 0) {
          yield new Uint8Array(big.subarray(0, 65536));
          await gate;
        }
        yield new Uint8Array(big.subarray(start === 0 ? 65536 : start, end + 1));
      },
    }));
    const { base } = await stream({
      resolve: vi.fn(),
      trustedOrigin: () => null,
      files: { owns: (platform) => platform === 'bl', open },
    });
    try {
      await fetch(`${base + PATH}&hold=1`, { method: 'HEAD' });
      await vi.waitFor(() => expect(reads).toEqual([0]));
      const near = await fetch(base + PATH, { headers: { Range: 'bytes=0-1023' } });
      expect(Buffer.from(await near.arrayBuffer()).equals(big.subarray(0, 1024))).toBe(true);
      const far = await fetch(base + PATH, { headers: { Range: 'bytes=2000000-2000999' } });
      expect(Buffer.from(await far.arrayBuffer()).equals(big.subarray(2000000, 2001000))).toBe(
        true,
      );
      expect(reads).toEqual([0, 2000000]);
    } finally {
      release();
    }
  });
});

describe('视频路由', () => {
  const REF = { platform: 'bl', id: 'BV1PPYk6jEQr_41871804935' } as const;

  async function video(failure?: unknown) {
    const openVideo = vi.fn(async () => {
      if (failure) throw failure;
      return { size: AUDIO.length, read: readAudio };
    });
    const music = startMusicStream({ resolve: vi.fn(), trustedOrigin: () => null, openVideo });
    const base = await listen((request, response) => music.video(request, response));
    return { base, music, path: music.videoPath(REF) ?? '' };
  }

  async function* readAudio(start: number, end: number) {
    yield AUDIO.subarray(start, end + 1);
  }

  it('带这次启动的令牌才答，按 Range 答 206 或 416，类型是 video/mp4', async () => {
    const { base, path } = await video();
    expect(path).toMatch(/^\/music\/video\/bl\/BV1PPYk6jEQr_41871804935\.mp4\?k=[0-9a-f]{32}$/);
    const part = await fetch(base + path, { headers: { Range: 'bytes=100-199' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-type')).toBe('video/mp4');
    expect(Buffer.from(await part.arrayBuffer()).equals(AUDIO.subarray(100, 200))).toBe(true);
    const beyond = await fetch(base + path, { headers: { Range: 'bytes=4096-' } });
    expect(beyond.status).toBe(416);
    const forged = path.replace(/k=[0-9a-f]+/, `k=${'0'.repeat(32)}`);
    expect((await fetch(base + forged)).status).toBe(403);
  });

  it('取不到画面时答 502，不记进音频的失败记录', async () => {
    const { base, music, path } = await video(new MusicError('unplayable'));
    expect((await fetch(base + path)).status).toBe(502);
    expect(music.failures(0).items).toEqual([]);
  });
});

describe('MV', () => {
  it('音频路由与视频路由读同一份下载：类型各是 audio/mp4 与 video/mp4，地址按 128k 只取一次，上游只下一遍', async () => {
    const { origin, requests } = await upstream();
    const resolve = vi.fn<Parameters<typeof startMusicStream>[0]['resolve']>(async () =>
      resource(`${origin}/mv.mp4`),
    );
    const root = await mkdtemp(join(tmpdir(), 'theme-mv-'));
    const shared = await createSharedDownloads(join(root, 'shared'), () => {});
    try {
      const music = startMusicStream({ resolve, trustedOrigin: () => origin, shared });
      const base = await listen((request, response) =>
        request.url?.startsWith('/music/video/')
          ? music.video(request, response)
          : music.handle(request, response),
      );
      // 预取通知不把整个 MV 下进内存
      const notice = await fetch(`${base}/music/stream/wy/mv_5404646.m4a?q=flac&hold=1`, {
        method: 'HEAD',
      });
      expect(notice.headers.get('content-type')).toBe('audio/mp4');
      expect(resolve).not.toHaveBeenCalled();

      const audio = await fetch(`${base}/music/stream/wy/mv_5404646.m4a?q=flac`);
      expect(audio.headers.get('content-type')).toBe('audio/mp4');
      expect(Buffer.from(await audio.arrayBuffer()).equals(AUDIO)).toBe(true);
      const path = music.videoPath({ platform: 'wy', id: 'mv_5404646' }) ?? '';
      const video = await fetch(base + path, { headers: { Range: 'bytes=100-199' } });
      expect(video.status).toBe(206);
      expect(video.headers.get('content-type')).toBe('video/mp4');
      expect(Buffer.from(await video.arrayBuffer()).equals(AUDIO.subarray(100, 200))).toBe(true);
      expect(resolve.mock.calls.map(([ref, quality]) => [ref, quality])).toEqual([
        [{ platform: 'wy', id: 'mv_5404646' }, '128k'],
      ]);
      expect(requests).toHaveLength(1);
    } finally {
      await shared.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
});
