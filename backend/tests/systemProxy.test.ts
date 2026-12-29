import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { Worker } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createProxyFetch,
  installSystemProxy,
  isProxyBypassed,
  parseWindowsProxyOutput,
  proxyUrlFor,
  readEnvProxyConfig,
  readSystemProxyConfig,
  toNoProxyList,
  type ProxyConfig,
} from '../systemProxy.ts';

const SERVERS: http.Server[] = [];

afterEach(async () => {
  await Promise.all(
    SERVERS.splice(0).map(
      (server) => new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  );
});

async function startProxy(
  onHttp: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  onConnect?: (req: http.IncomingMessage, socket: import('node:stream').Duplex) => void,
): Promise<URL> {
  const server = http.createServer(onHttp);
  if (onConnect) server.on('connect', onConnect);
  SERVERS.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return new URL(`http://127.0.0.1:${port}`);
}

describe('系统代理配置解析', () => {
  it('解析 Windows 共享代理与按协议分拆代理，关闭时答 null', () => {
    const shared = parseWindowsProxyOutput(`
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    127.0.0.1:10808
    ProxyOverride    REG_SZ    localhost;127.*;*.corp.test;<local>
`);
    expect(shared?.http?.href).toBe('http://127.0.0.1:10808/');
    expect(shared?.https?.href).toBe('http://127.0.0.1:10808/');
    expect(shared?.bypass).toEqual(['localhost', '127.*', '*.corp.test', '<local>']);

    const perScheme = parseWindowsProxyOutput(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080
`);
    expect(perScheme?.http?.href).toBe('http://127.0.0.1:8080/');
    expect(perScheme?.https?.href).toBe('http://127.0.0.1:8443/');

    expect(
      parseWindowsProxyOutput(`
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    127.0.0.1:10808
`),
    ).toBeNull();
  });

  it('绕过规则始终放行回环，并支持 <local>、通配符与后缀匹配', () => {
    const bypass = ['192.168.*', '*.corp.test', '.internal.example', '<local>'];
    expect(isProxyBypassed('localhost', [])).toBe(true);
    expect(isProxyBypassed('127.0.0.1', [])).toBe(true);
    expect(isProxyBypassed('::1', [])).toBe(true);
    expect(isProxyBypassed('intranet', bypass)).toBe(true);
    expect(isProxyBypassed('192.168.1.9', bypass)).toBe(true);
    expect(isProxyBypassed('api.corp.test', bypass)).toBe(true);
    expect(isProxyBypassed('a.internal.example', bypass)).toBe(true);
    expect(isProxyBypassed('music.apple.com', bypass)).toBe(false);
    expect(toNoProxyList(bypass)).toBe('localhost,127.0.0.1,::1,.corp.test,.internal.example');
  });

  it('环境变量优先于 Windows 注册表', async () => {
    const queryWin = vi.fn(async () => ({
      http: new URL('http://127.0.0.1:10808'),
      https: new URL('http://127.0.0.1:10808'),
      bypass: [],
    }));
    const env = { HTTPS_PROXY: 'http://127.0.0.1:7890', NO_PROXY: 'example.org' };
    const cfg = await readSystemProxyConfig(env, 'win32', queryWin);
    expect(cfg.https?.href).toBe('http://127.0.0.1:7890/');
    expect(cfg.http).toBeNull();
    expect(queryWin).not.toHaveBeenCalled();
    expect(proxyUrlFor(new URL('https://example.org/a'), cfg)).toBeNull();
    expect(proxyUrlFor(new URL('https://music.apple.com/a'), cfg)?.href).toBe(
      'http://127.0.0.1:7890/',
    );
    expect(readEnvProxyConfig({})).toBeNull();
  });
});

describe('代理 fetch 转发', () => {
  it('经代理转发 HTTP 请求、解压 gzip 并支持重定向模式；回环直连不经代理', async () => {
    const seen: string[] = [];
    const proxy = await startProxy((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      if (req.url === 'http://example.test/redir') {
        res.writeHead(302, { Location: 'http://example.test/final' });
        res.end();
        return;
      }
      const zipped = gzipSync(Buffer.from('hello-proxy'));
      res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Type': 'text/plain' });
      res.end(zipped);
    });

    const base = vi.fn<typeof fetch>(async () => new Response('direct'));
    const config: ProxyConfig = { http: proxy, https: proxy, bypass: [] };
    const proxyFetch = createProxyFetch(base, async () => config);

    // 1. 回环地址走 baseFetch，不进代理
    const local = await proxyFetch('http://127.0.0.1:51234/ping');
    expect(await local.text()).toBe('direct');
    expect(base).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);

    // 2. redirect: manual 保留 302
    const manual = await proxyFetch('http://example.test/redir', { redirect: 'manual' });
    expect(manual.status).toBe(302);
    expect(manual.headers.get('location')).toBe('http://example.test/final');

    // 3. redirect: follow 跟随并自动解压 gzip
    const followed = await proxyFetch('http://example.test/redir');
    expect(followed.status).toBe(200);
    expect(await followed.text()).toBe('hello-proxy');
    expect(followed.headers.get('content-encoding')).toBeNull();
    expect(seen).toEqual([
      'GET http://example.test/redir',
      'GET http://example.test/redir',
      'GET http://example.test/final',
    ]);
  });

  it('HTTPS 目标经代理发起 CONNECT 隧道并附带代理鉴权头', async () => {
    const connects: { url: string | undefined; auth: string | undefined }[] = [];
    const proxy = await startProxy(
      (_req, res) => {
        res.writeHead(404);
        res.end();
      },
      (req, socket) => {
        connects.push({ url: req.url, auth: req.headers['proxy-authorization'] });
        socket.write('HTTP/1.1 502 TunnelTested\r\n\r\n');
        socket.end();
      },
    );
    proxy.username = 'u';
    proxy.password = 'p';
    const proxyFetch = createProxyFetch(fetch, async () => ({
      http: proxy,
      https: proxy,
      bypass: [],
    }));
    await expect(proxyFetch('https://music.apple.com/v1/test')).rejects.toThrow(/502/);
    expect(connects).toEqual([
      {
        url: 'music.apple.com:443',
        auth: `Basic ${Buffer.from('u:p').toString('base64')}`,
      },
    ]);
  });

  it('同一目标并发打开时，正在建立的隧道也计入代理的连接上限', async () => {
    let busy = 0;
    const proxy = await startProxy(
      (_req, res) => res.end(),
      (_req, socket) => {
        if (busy >= 8) {
          socket.end('HTTP/1.1 429 Too Many Connections\r\n\r\n');
          return;
        }
        busy += 1;
        setTimeout(() => {
          busy -= 1;
          socket.end('HTTP/1.1 502 Unavailable\r\n\r\n');
        }, 40);
      },
    );
    const request = createProxyFetch(fetch, async () => ({ http: null, https: proxy, bypass: [] }));
    const results = await Promise.allSettled(
      Array.from({ length: 24 }, (_, index) => request(`https://audio.invalid/${index}`)),
    );
    for (const result of results)
      expect(result).toMatchObject({
        status: 'rejected',
        reason: { message: expect.stringContaining('502') },
      });
  });

  it('取消等待 CONNECT 的播放请求时立即释放代理连接', async () => {
    const held = new Set<import('node:stream').Duplex>();
    const proxy = await startProxy(
      (_req, res) => res.end(),
      (_req, socket) => {
        held.add(socket);
        socket.on('end', () => socket.destroy());
        socket.on('close', () => held.delete(socket));
        socket.resume();
      },
    );
    const request = createProxyFetch(fetch, async () => ({ http: null, https: proxy, bypass: [] }));
    const stop = new AbortController();
    const reading = request('https://audio.invalid/stalled', { signal: stop.signal });
    try {
      await vi.waitFor(() => expect(held.size).toBe(1));
      stop.abort();
      await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => expect(held.size).toBe(0));
    } finally {
      for (const socket of held) socket.destroy();
    }
  });

  it('代理请求已经失败后再收到连接重置，后端仍能处理下一条请求', async () => {
    const proxy = await startProxy(
      (_req, res) => res.end('ok'),
      (_req, socket) => socket.end('HTTP/1.1 502 Unavailable\r\n\r\n'),
    );
    const request = createProxyFetch(fetch, async () => ({
      http: proxy,
      https: proxy,
      bypass: [],
    }));
    const reads: http.ClientRequest[] = [];
    const created = (event: unknown) => {
      if (typeof event !== 'object' || !event || !('request' in event)) return;
      const client = event.request;
      if (client instanceof http.ClientRequest && client.path === '/interrupted')
        reads.push(client);
    };
    subscribe('http.client.request.created', created);
    try {
      await expect(request('https://audio.invalid/interrupted')).rejects.toThrow(/502/);
      const client = reads[0];
      if (!client) throw new Error('没有收到请求创建事件');
      // 取消建连时，Node 还可能在给请求分配套接字的下一轮报告连接重置
      client.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
      expect(await (await request('http://audio.invalid/next')).text()).toBe('ok');
    } finally {
      unsubscribe('http.client.request.created', created);
    }
  });

  it('配置到期时并发分片共用一次刷新，避免争用系统代理设置', async () => {
    const proxy = await startProxy((_req, res) => res.end('ok'));
    let refreshing = false;
    const guard = await installSystemProxy({}, 'win32', async () => {
      if (refreshing) throw new Error('注册表查询繁忙');
      refreshing = true;
      await new Promise<void>((resolve) => setImmediate(resolve));
      refreshing = false;
      return { http: proxy, https: proxy, bypass: [] };
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    try {
      const reads = Array.from({ length: 8 }, (_, i) =>
        fetch(`http://audio.invalid/${i}`).then((answer) => answer.text()),
      );
      expect(await Promise.all(reads)).toEqual(Array(8).fill('ok'));
    } finally {
      clock.mockRestore();
      guard.restore();
    }
  });

  it('installSystemProxy 同步 Windows 代理到环境供子 Worker 继承，且不覆盖已有环境变量', async () => {
    const env: NodeJS.ProcessEnv = {};
    const guard = await installSystemProxy(env, 'win32', async () => ({
      http: new URL('http://127.0.0.1:10808'),
      https: new URL('http://127.0.0.1:10808'),
      bypass: ['localhost', '<local>', '*.corp.test'],
    }));
    try {
      expect(env.HTTP_PROXY).toBe('http://127.0.0.1:10808/');
      expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:10808/');
      expect(env.NO_PROXY).toBe('localhost,127.0.0.1,::1,.corp.test');
    } finally {
      guard.restore();
    }

    const explicit: NodeJS.ProcessEnv = { HTTPS_PROXY: 'http://127.0.0.1:9999' };
    const guard2 = await installSystemProxy(explicit, 'win32', async () => ({
      http: new URL('http://127.0.0.1:10808'),
      https: new URL('http://127.0.0.1:10808'),
      bypass: [],
    }));
    try {
      expect(explicit.HTTPS_PROXY).toBe('http://127.0.0.1:9999');
      expect(explicit.HTTP_PROXY).toBeUndefined();
    } finally {
      guard2.restore();
    }
  });

  it('换成自定义或不使用代理后，请求与环境变量随即照新的走；换回跟随系统时恢复原来的环境变量', async () => {
    const seen: string[] = [];
    const custom = await startProxy((req, res) => {
      seen.push(req.url ?? '');
      res.end('custom');
    });
    const given = { HTTPS_PROXY: 'http://127.0.0.1:9999', ALL_PROXY: 'http://127.0.0.1:9998' };
    const env: NodeJS.ProcessEnv = { ...given };
    const guard = await installSystemProxy(env, 'win32', async () => null);
    try {
      await guard.use({ mode: 'custom', url: custom.host });
      expect(await (await fetch('http://audio.invalid/a')).text()).toBe('custom');
      expect(seen).toEqual(['http://audio.invalid/a']);
      expect(env).toEqual({
        HTTP_PROXY: custom.href,
        HTTPS_PROXY: custom.href,
        NO_PROXY: 'localhost,127.0.0.1,::1',
      });

      await guard.use({ mode: 'direct', url: custom.host });
      expect(env).toEqual({});
      await expect(fetch('http://audio.invalid/b')).rejects.toThrow();
      expect(seen).toHaveLength(1);

      await guard.use({ mode: 'system', url: custom.host });
      expect(env).toEqual(given);
    } finally {
      guard.restore();
    }
  });

  it('无直连路由时仅通过系统代理可达，主线程 fetch 与启用环境代理的子 Worker 均走代理', async () => {
    const seenHttp: string[] = [];
    const seenConnect: string[] = [];
    const origin = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`tunnel:${req.headers.host}${req.url}`);
    });
    SERVERS.push(origin);
    await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve));
    const { port: originPort } = origin.address() as AddressInfo;

    const proxy = await startProxy(
      (req, res) => {
        seenHttp.push(`${req.method} ${req.url}`);
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('proxy-only-ok');
      },
      (req, socket) => {
        seenConnect.push(req.url ?? '');
        if (req.url === 'apple-proxy-only.invalid:80') {
          const upstream = net.connect(originPort, '127.0.0.1', () => {
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            upstream.pipe(socket);
            socket.pipe(upstream);
          });
          upstream.on('error', () => socket.destroy());
          socket.on('error', () => upstream.destroy());
          return;
        }
        socket.write('HTTP/1.1 502 ProxyConnectVerified\r\n\r\n');
        socket.end();
      },
    );

    // .invalid 为 RFC 2606 保留域名，无直连解析路径，仅经代理才能收到应答
    const directOnly = createProxyFetch(fetch, async () => ({
      http: null,
      https: null,
      bypass: [],
    }));
    await expect(directOnly('http://apple-proxy-only.invalid/direct')).rejects.toThrow();

    const viaProxy = createProxyFetch(fetch, async () => ({
      http: proxy,
      https: proxy,
      bypass: [],
    }));
    const mainRes = await viaProxy('http://apple-proxy-only.invalid/main');
    expect(mainRes.status).toBe(200);
    expect(await mainRes.text()).toBe('proxy-only-ok');

    const runWorker = (env: NodeJS.ProcessEnv, execArgv: string[], targetUrl: string) =>
      new Promise<{ ok: boolean; text?: string; error?: string }>((resolve, reject) => {
        const worker = new Worker(
          `const { parentPort, workerData } = require('node:worker_threads');
           fetch(workerData.url)
             .then(async (res) => ({ ok: true, text: await res.text() }))
             .catch((err) => ({ ok: false, error: String(err && err.cause ? err.cause : err) }))
             .then((out) => parentPort.postMessage(out));`,
          { eval: true, execArgv, env, workerData: { url: targetUrl } },
        );
        worker.once('message', resolve);
        worker.once('error', reject);
      });

    // 关闭环境代理时子 Worker 直连必败
    const bareWorker = await runWorker({}, [], 'http://apple-proxy-only.invalid/worker-direct');
    expect(bareWorker.ok).toBe(false);

    // 由 installSystemProxy 写入环境并用 --use-env-proxy 启动后，HTTP 与 HTTPS CONNECT 均经本地代理
    const workerEnv: NodeJS.ProcessEnv = {};
    const guard = await installSystemProxy(workerEnv, 'win32', async () => ({
      http: proxy,
      https: proxy,
      bypass: [],
    }));
    try {
      const httpWorker = await runWorker(
        workerEnv,
        ['--use-env-proxy'],
        'http://apple-proxy-only.invalid/worker-http',
      );
      expect(httpWorker).toEqual({ ok: true, text: 'tunnel:apple-proxy-only.invalid/worker-http' });

      const httpsWorker = await runWorker(
        workerEnv,
        ['--use-env-proxy'],
        'https://apple-proxy-only.invalid/worker-https',
      );
      expect(httpsWorker.ok).toBe(false);
    } finally {
      guard.restore();
    }

    expect(seenHttp).toEqual(['GET http://apple-proxy-only.invalid/main']);
    expect(seenConnect).toEqual(['apple-proxy-only.invalid:80', 'apple-proxy-only.invalid:443']);
  });

  it('代理响应体在读取中中止或连接提前断开时及时拒绝，不永久挂起', async () => {
    const proxy = await startProxy((req, res) => {
      if (req.url === 'http://example.test/stall') {
        res.writeHead(206, { 'Content-Length': '1000000' });
        res.write(Buffer.alloc(1024, 1));
        return;
      }
      if (req.url === 'http://example.test/stall-gzip') {
        res.writeHead(200, { 'Content-Encoding': 'gzip' });
        res.write(gzipSync(Buffer.alloc(512, 2)).subarray(0, 12));
        return;
      }
      if (req.url === 'http://example.test/truncate') {
        res.writeHead(206, { 'Content-Length': '1000000' });
        res.write(Buffer.alloc(1024, 3));
        setTimeout(() => res.socket?.destroy(), 30);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const proxyFetch = createProxyFetch(fetch, async () => ({
      http: proxy,
      https: proxy,
      bypass: [],
    }));

    const abortRaw = new AbortController();
    const rawRes = await proxyFetch('http://example.test/stall', { signal: abortRaw.signal });
    setTimeout(() => abortRaw.abort(), 30);
    await expect(rawRes.arrayBuffer()).rejects.toThrow();

    const abortGzip = new AbortController();
    const gzipRes = await proxyFetch('http://example.test/stall-gzip', {
      signal: abortGzip.signal,
    });
    setTimeout(() => abortGzip.abort(), 30);
    await expect(gzipRes.arrayBuffer()).rejects.toThrow();

    const truncRes = await proxyFetch('http://example.test/truncate');
    await expect(truncRes.arrayBuffer()).rejects.toThrow();
  });
});
