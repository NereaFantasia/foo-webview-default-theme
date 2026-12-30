import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DpapiBackend } from '../appleVault.ts';
import { serveApple } from '../appleWorker.ts';

const APP = fileURLToPath(new URL('../../../release/apps/apple', import.meta.url));
const TOKEN_FILE = 'developer-token';

type Answer = (url: URL, signal: AbortSignal, init?: RequestInit) => Response | Promise<Response>;

const encoded = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const tokenOf = (key: string) =>
  `${encoded({ typ: 'JWT', alg: 'ES256', kid: 'WebPlayKid' })}.${encoded({
    key,
    exp: Math.floor(Date.now() / 1000) + 86_400,
  })}.c2lnbmF0dXJl`;
const WEB_TOKEN = tokenOf('web');

const SEARCH = { kind: 'artists', term: '王菲', storefront: 'cn' };
const NO_HITS: Answer = () => Response.json({ results: {} });
const FAKE_DPAPI: DpapiBackend = {
  protect: (plain) => Buffer.concat([Buffer.from('FAKE:'), plain]),
  unprotect: (blob) => {
    const prefix = Buffer.from('FAKE:');
    if (Buffer.compare(blob.subarray(0, prefix.length), prefix) !== 0) throw new Error('locked');
    return Buffer.from(blob.subarray(prefix.length));
  },
};

const directories: string[] = [];
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function stateDirectory() {
  const path = mkdtempSync(join(tmpdir(), 'theme-apple-'));
  directories.push(path);
  return path;
}

/** 装载一份真实的程序。Apple 的应答是假的，资料接口的由 `answer` 给出 */
async function program(answer: Answer, state = stateDirectory()) {
  const inbox = new EventEmitter();
  const outbox = new EventEmitter();
  const requests: { path: string; authorization: string | null }[] = [];
  let latest = 0;

  const upstream: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if ((init?.method ?? 'GET') === 'GET' && init?.body !== undefined && init?.body !== null) {
      throw new TypeError('Request with GET/HEAD method cannot have body.');
    }
    requests.push({
      path: url.pathname,
      authorization: new Headers(init?.headers).get('authorization'),
    });
    const signal = init?.signal ?? new AbortController().signal;
    if (url.pathname === '/')
      return new Response(null, { status: 302, headers: { location: '/cn/new' } });
    if (url.pathname === '/cn/new') return new Response('<script src="/assets/index~a.js">');
    if (url.pathname === '/assets/index~a.js') return new Response(`"${WEB_TOKEN}"`);
    if (url.pathname === '/v1/storefronts/cn')
      return Response.json({
        data: [{ id: 'cn', attributes: { defaultLanguageTag: 'zh-Hans-CN' } }],
      });
    return answer(url, signal, init);
  };

  await new Promise<void>((ready, failed) => {
    const port = {
      postMessage: (message: { id: number }) => outbox.emit(String(message.id), message),
      on: (event: 'message', listener: (message: unknown) => void) => {
        inbox.on(event, listener);
        ready();
      },
    };
    serveApple(port, APP, state, upstream, FAKE_DPAPI).catch(failed);
  });

  return {
    state,
    requests,
    call(operation: string, input: unknown) {
      const id = ++latest;
      const outcome = new Promise<unknown>((resolve) => {
        outbox.once(String(id), resolve);
      });
      inbox.emit('message', { id, operation, input });
      return { outcome, cancel: () => inbox.emit('message', { id }) };
    },
  };
}

// 没有构建过程序时跳过：先运行 `node sources/build-package.mjs apple`
describe.skipIf(!existsSync(join(APP, 'apple.wasm')))('装载真实的 Apple 程序', () => {
  it('媒体范围只接收请求的字节数，拒绝超长响应时保留错误状态', async () => {
    let dropped = false;
    await program((url) => {
      if (url.pathname === '/correct') return new Response('abc', { status: 206 });
      if (url.pathname === '/busy') return new Response('rate limited', { status: 429 });
      if (url.pathname === '/long') return new Response('abcdef');
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(8));
          },
          cancel() {
            dropped = true;
          },
        }),
        { headers: { 'Content-Length': '50000000' } },
      );
    });
    const bridge = globalThis.appleBridge;
    if (!bridge) throw new Error('Worker 尚未就绪');
    const range = (path: string) =>
      new Promise((resolve) => {
        bridge.fetch(
          `https://aod-ssl.itunes.apple.com/${path}`,
          'GET',
          [['Range', 'bytes=4-6']],
          null,
          (status, _headers, data) =>
            resolve({ status, body: data && Buffer.from(data).toString() }),
        );
      });
    await expect(range('correct')).resolves.toEqual({ status: 206, body: 'abc' });
    await expect(range('long')).resolves.toEqual({ status: 200, body: '' });
    await expect(range('declared')).resolves.toEqual({ status: 200, body: '' });
    expect(dropped).toBe(true);
    await expect(range('busy')).resolves.toMatchObject({ status: 429 });
  });

  it('跟随网页的跳转取得令牌，中文关键词与结果原样往返', async () => {
    let term: string | null = '';
    const apple = await program((url) => {
      term = url.searchParams.get('term');
      return Response.json({
        results: { artist: { data: [{ id: '1', type: 'artists', attributes: { name: '王菲' } }] } },
      });
    });
    const { outcome } = apple.call('search', SEARCH);
    await expect(outcome).resolves.toMatchObject({
      data: { items: [{ id: '1', name: '王菲' }], nextOffset: null },
    });
    expect(term).toBe('王菲');
    expect(apple.requests.map(({ path }) => path)).toEqual([
      '/',
      '/cn/new',
      '/assets/index~a.js',
      '/v1/storefronts/cn',
      '/v1/catalog/cn/search',
    ]);
  });

  it('媒体站点的播放列表停滞时，两秒内能从备用连接取回清单', async () => {
    let stalled = false;
    const apple = await program((_url, signal) => {
      if (stalled)
        return new Response(
          '#EXTM3U\n' +
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="alac",NAME="Stereo",SAMPLE-RATE=48000,BIT-DEPTH=16\n' +
            '#EXT-X-STREAM-INF:BANDWIDTH=900000,CODECS="alac",AUDIO="alac"\nstereo.m3u8\n',
        );
      stalled = true;
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { outcome, cancel } = apple.call('variants', {
        manifest: 'https://mvod.itunes.apple.com/mv/audio.m3u8?lang=zh',
      });
      await vi.advanceTimersByTimeAsync(2000);
      cancel();
      await expect(outcome).resolves.toMatchObject({
        data: [{ sampleRate: 48000, bitDepth: 16 }],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('迟迟没有应答时另发一份，先答的算数，卡住的那份取消', async () => {
    const signals: AbortSignal[] = [];
    const apple = await program((_url, signal) => {
      signals.push(signal);
      return signals.length > 1
        ? Response.json({ results: {} })
        : new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason));
          });
    });
    await expect(apple.call('search', SEARCH).outcome).resolves.toMatchObject({
      data: { items: [] },
    });
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
  });

  it('GET 已收到一部分正文后停住时，用备用连接的完整结果恢复', async () => {
    let stalled = false;
    let released = false;
    const apple = await program((_url, signal) => {
      if (stalled) return Response.json({ results: {} });
      stalled = true;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from('{"results":'));
            signal.addEventListener('abort', () => {
              released = true;
              controller.error(signal.reason);
            });
          },
        }),
      );
    });
    const { outcome, cancel } = apple.call('search', SEARCH);
    const timer = setTimeout(cancel, 4000);
    try {
      await expect(outcome).resolves.toMatchObject({ data: { items: [] } });
      expect(released).toBe(true);
    } finally {
      clearTimeout(timer);
    }
  });

  it('备用 GET 先收到 503 时，保留正在恢复的正常响应', async () => {
    let resume: (() => void) | undefined;
    const apple = await program((_url, signal) => {
      if (resume) {
        setImmediate(resume);
        return new Response(null, { status: 503 });
      }
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from('{"results":'));
            resume = () => {
              if (signal.aborted) return;
              controller.enqueue(Buffer.from('{}}'));
              controller.close();
            };
            signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          },
        }),
      );
    });
    await expect(apple.call('search', SEARCH).outcome).resolves.toMatchObject({
      data: { items: [] },
    });
  });

  it('备用 GET 已报临时错误，原连接又只送来错误响应头时，及时结束等待', async () => {
    let reply: (() => void) | undefined;
    const apple = await program((_url, signal) => {
      if (reply) {
        setImmediate(reply);
        return new Response(null, { status: 503 });
      }
      return new Promise<Response>((resolve) => {
        reply = () => {
          const stream = new ReadableStream({
            start(controller) {
              signal.addEventListener('abort', () => controller.error(signal.reason), {
                once: true,
              });
            },
          });
          resolve(new Response(stream, { status: 502 }));
        };
      });
    });
    const { outcome, cancel } = apple.call('search', SEARCH);
    const timer = setTimeout(cancel, 4500);
    try {
      await expect(outcome).resolves.toMatchObject({ code: 'upstream-unavailable' });
    } finally {
      clearTimeout(timer);
    }
  });

  it('取消时中止上游请求，并答已取消', async () => {
    let aborted = false;
    let reached = () => {};
    const entered = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const apple = await program(
      (_url, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
          reached();
        }),
    );
    const { outcome, cancel } = apple.call('search', SEARCH);
    await entered;
    cancel();
    await expect(outcome).resolves.toMatchObject({ code: 'cancelled' });
    expect(aborted).toBe(true);
  });

  it.each<[string, Answer]>([
    ['连接失败', () => Promise.reject(new TypeError('fetch failed'))],
    ['应答过大', () => new Response(new Uint8Array(16 * 1024 * 1024 + 1))],
  ])('%s时答上游不可用', async (_name, answer) => {
    const apple = await program(answer);
    await expect(apple.call('search', SEARCH).outcome).resolves.toMatchObject({
      code: 'upstream-unavailable',
    });
  });

  it('识曲以 POST 发出指纹，不需要开发者令牌', async () => {
    let sent = '';
    const apple = await program(async (_url, _signal, init) => {
      sent = `${init?.method} ${await new Response(init?.body).text()}`;
      return Response.json({ matches: [] });
    });
    const pcm = Buffer.alloc(3 * 32_000);
    for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(((i * 7919) % 20_000) - 10_000, i);
    await expect(apple.call('recognize', { pcm: pcm.toString('base64') }).outcome).resolves.toEqual(
      { id: 1, data: null },
    );
    expect(sent).toMatch(/^POST \{.*"uri":"data:audio\/vnd\.shazam\.sig;base64,/);
    expect(apple.requests).toHaveLength(1);
    expect(apple.requests[0]?.authorization).toBeNull();
  });

  it('新取得的令牌存进状态目录，下次启动直接使用', async () => {
    // 查询失败时也要存
    const first = await program(() => new Response('', { status: 500 }));
    const path = join(first.state, TOKEN_FILE);
    await first.call('search', SEARCH).outcome;
    await vi.waitFor(() => expect(readFileSync(path, 'utf8')).toBe(WEB_TOKEN));

    const second = await program(NO_HITS, first.state);
    await expect(second.call('search', SEARCH).outcome).resolves.toHaveProperty('data');
    expect(second.requests).toEqual([
      { path: '/v1/storefronts/cn', authorization: `Bearer ${WEB_TOKEN}` },
      { path: '/v1/catalog/cn/search', authorization: `Bearer ${WEB_TOKEN}` },
    ]);
  });

  it('存下的内容损坏时重新取令牌并改写', async () => {
    const state = stateDirectory();
    const path = join(state, TOKEN_FILE);
    writeFileSync(path, '{"half":');
    const apple = await program(NO_HITS, state);
    await expect(apple.call('search', SEARCH).outcome).resolves.toHaveProperty('data');
    await vi.waitFor(() => expect(readFileSync(path, 'utf8')).toBe(WEB_TOKEN));
  });

  it('存下的令牌读不出时照常查询，不改动原来的内容', async () => {
    const state = stateDirectory();
    // 同名目录：读取以 EISDIR 失败
    mkdirSync(join(state, TOKEN_FILE));
    const apple = await program(NO_HITS, state);
    await expect(apple.call('search', SEARCH).outcome).resolves.toHaveProperty('data');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(existsSync(join(state, `${TOKEN_FILE}.tmp`))).toBe(false);
  });

  it('原生设备会话在沙盒 /native 目录下正常运行状态查询、2FA 会话失效与注销', async () => {
    const apple = await program(NO_HITS);
    await expect(apple.call('native-account', { refresh: true }).outcome).resolves.toMatchObject({
      data: { state: 'signed-out' },
    });
    await expect(
      apple.call('native-login-2fa', { loginId: 'absent', code: '123456' }).outcome,
    ).resolves.toMatchObject({
      data: { status: 'session-expired' },
    });
    await expect(
      apple.call('native-login-cancel', { loginId: 'absent' }).outcome,
    ).resolves.toMatchObject({
      data: { cancelled: false },
    });
    await expect(apple.call('native-logout', {}).outcome).resolves.toMatchObject({
      data: { state: 'signed-out' },
    });
  });

  it('无订阅账号在取词与起播遭拒时答 membership-required，失效令牌答 authentication', async () => {
    const validToken = '0.unsubscribed-token-0123456789==';
    const expiredToken = '0.expired-token-0123456789==';
    const apple = await program((url, _signal, init) => {
      const headers = new Headers(init?.headers);
      const token = headers.get('media-user-token');
      if (url.pathname === '/v1/me/storefront') {
        return token === validToken
          ? Response.json({
              data: [{ id: 'cn', attributes: { defaultLanguageTag: 'zh-Hans-CN' } }],
            })
          : new Response('{}', { status: 401 });
      }
      if (url.pathname === '/v1/catalog/cn/songs/535824738/syllable-lyrics')
        return new Response('{}', { status: 403 });
      if (url.pathname === '/WebObjects/MZPlay.woa/wa/webPlayback')
        return Response.json({ failureType: '2002' });
      return new Response('{}', { status: 404 });
    });

    await expect(
      apple.call('lyrics', { id: '535824738', token: validToken }).outcome,
    ).resolves.toMatchObject({ code: 'membership-required' });
    await expect(
      apple.call('audio-stream', { id: '535824738', quality: '320k', token: validToken }).outcome,
    ).resolves.toMatchObject({ code: 'membership-required' });
    await expect(
      apple.call('lyrics', { id: '535824738', token: expiredToken }).outcome,
    ).resolves.toMatchObject({ code: 'authentication' });
  });

  it('alac-repair 经真实 WASM 修复损坏的 ALAC 逃逸帧并补全干净终止位', async () => {
    const apple = await program(NO_HITS);
    const cookie = Buffer.alloc(24);
    cookie.writeUInt32BE(64, 0);
    cookie.writeUInt8(16, 5);
    cookie.writeUInt8(40, 6);
    cookie.writeUInt8(10, 7);
    cookie.writeUInt8(14, 8);
    cookie.writeUInt8(2, 9);
    cookie.writeUInt32BE(44100, 20);

    // 64 样本 16-bit 立体声 ALAC 逃逸帧：23 bit 帧头 + 2048 bit PCM + 3 bit END + 6 bit 零填充 = 260 字节
    const damaged = Buffer.alloc(260, 0x00);
    damaged[0] = 0x20;
    damaged[2] = 0x02;
    // 覆写最后 4 字节（破坏末样本低位、TYPE_END 与尾填充）
    damaged[256] = 0xde;
    damaged[257] = 0xad;
    damaged[258] = 0xbe;
    damaged[259] = 0xef;

    const first = (await apple.call('alac-repair', {
      cookie: cookie.toString('base64'),
      items: [{ packet: damaged.toString('base64') }],
    }).outcome) as { data?: { packets: string[]; repaired: number } };
    expect(first.data?.repaired).toBe(1);
    expect(first.data?.packets).toHaveLength(1);
    const fixedBytes = Buffer.from(first.data!.packets[0]!, 'base64');
    expect(fixedBytes.byteLength).toBe(damaged.byteLength);
    expect(fixedBytes.equals(damaged)).toBe(false);

    // 修复后的帧再次检查不应再触发修补
    const second = (await apple.call('alac-repair', {
      cookie: cookie.toString('base64'),
      items: [{ packet: fixedBytes.toString('base64') }],
    }).outcome) as { data?: { packets: string[]; repaired: number } };
    expect(second.data?.repaired).toBe(0);
  });

  it('真实 WASM 暴露 MV 操作校验并在歌曲详情中透传关联 mvId', async () => {
    const apple = await program((url) => {
      if (url.pathname === '/v1/catalog/cn/songs/535824738') {
        return Response.json({
          data: [{ id: '535824738', type: 'songs' }],
          resources: {
            songs: {
              '535824738': {
                id: '535824738',
                type: 'songs',
                attributes: { name: '晴天', playParams: { id: '535824738' } },
                relationships: {
                  'music-videos': { data: [{ id: '155667788', type: 'music-videos' }] },
                },
              },
            },
          },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const song = (await apple.call('details', {
      kind: 'songs',
      id: '535824738',
      storefront: 'cn',
    }).outcome) as { data?: { mvId?: string } };
    expect(song.data?.mvId).toBe('155667788');

    await expect(apple.call('mv-info', { id: 'bad' }).outcome).resolves.toMatchObject({
      code: 'invalid-request',
    });
    await expect(apple.call('mv-info', { id: '155667788' }).outcome).resolves.toMatchObject({
      code: 'authentication',
    });
    await expect(
      apple.call('mv-video-stream', { id: '155667788', tier: 1080 }).outcome,
    ).resolves.toMatchObject({
      code: 'authentication',
    });
  });
});
