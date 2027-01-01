import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startBackend, type BackendServer } from '../server.ts';
import {
  BACKEND_ORIGIN,
  readBackendDescriptor,
  readBackendDiagnostics,
} from '../../src/server/backendProtocol.ts';
import { captureConsole } from '../diagnostics.ts';
import { readCoverLookup } from '../../src/server/coverCacheProtocol.ts';
import { openListenHistory } from '../history/listenHistory.ts';
import { mirrorWorker } from '../../tests/fixtures/mirrorWorker.ts';
import { CHECK_FAILURE_HEADER } from '../../src/server/onlineAddress.ts';
import type { ProxySetting } from '../../src/server/networkProxyProtocol.ts';
import type { ProxyControl } from '../proxySetting.ts';

const servers: BackendServer[] = [];
const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) await server.close();
  for (const directory of directories.splice(0)) {
    const target = await realpath(directory);
    if (
      !target.startsWith((await realpath(tmpdir())) + sep) ||
      !basename(target).startsWith('theme-backend-')
    )
      throw new Error('临时目录超出清理范围');
    await rm(target, { recursive: true, force: true });
  }
});

async function start(prepare?: (directory: string) => Promise<void>, proxy?: ProxyControl) {
  const directory = await mkdtemp(join(tmpdir(), 'theme-backend-'));
  directories.push(directory);
  await prepare?.(directory);
  const identity = { version: '0.1.5', installId: randomUUID(), sessionId: randomUUID() };
  const server = await startBackend({
    mirrorWorker,
    ...identity,
    directory,
    launchId: randomUUID(),
    parentAlive: () => true,
    ...(proxy ? { proxy } : {}),
  });
  servers.push(server);
  const descriptor = server.descriptor;
  return {
    directory,
    identity,
    server,
    url: `http://127.0.0.1:${descriptor.port}`,
    headers: { Origin: BACKEND_ORIGIN, Authorization: `Bearer ${descriptor.token}` },
  };
}

describe('本地后端', () => {
  it('声谱图独立路由可容纳最大图，校验身份并保留普通分析的请求上限', async () => {
    const env = await start();
    const key = 'a'.repeat(64);
    const data = gzipSync(randomBytes(1280 * 2048 + 16)).toString('base64');
    const post = (path: string, body: unknown, headers: Record<string, string> = env.headers) =>
      fetch(env.url + path, { method: 'POST', headers, body: JSON.stringify(body) });
    expect((await post('/spectrogram/stats', {}, {})).status).toBe(403);
    expect((await post('/analysis/put', { key, data })).status).toBe(413);
    expect((await post('/spectrogram/put', { key, data })).status).toBe(200);
    const read = await post('/spectrogram/get', { key });
    expect(await read.json()).toEqual({ data });
    expect((await post('/spectrogram/put', { key, data: 'x'.repeat(3_700_000) })).status).toBe(413);
    expect((await post('/spectrogram/clear', {})).status).toBe(200);
    expect(await (await post('/spectrogram/stats', {})).json()).toEqual({ count: 0, bytes: 0 });
  });

  it('专辑查找记录经接口存取，不带令牌或格式不对时拒绝', async () => {
    const env = await start();
    const post = (action: string, body: unknown, headers: Record<string, string> = env.headers) =>
      fetch(`${env.url}/album-lookups/${action}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    expect((await post('page', { after: '' }, {})).status).toBe(403);
    expect((await post('put', { rows: [{ key: '', data: '1' }] })).status).toBe(400);
    expect((await post('put', { rows: [{ key: 'a', data: '1' }] })).status).toBe(200);
    expect(await (await post('page', { after: '' })).json()).toEqual({
      rows: [{ key: 'a', data: '1' }],
      next: null,
    });
  });

  it('插件接口复用来源与令牌验证，拒绝未知操作及无效请求', async () => {
    const env = await start();
    expect((await fetch(env.url + '/plugin/status', { method: 'POST' })).status).toBe(403);
    const status = await fetch(env.url + '/plugin/status', {
      method: 'POST',
      headers: env.headers,
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toBeNull();
    expect(
      (await fetch(env.url + '/plugin/execute-arbitrary', { method: 'POST', headers: env.headers }))
        .status,
    ).toBe(404);
    const invalid = await fetch(env.url + '/plugin/prepare', {
      method: 'POST',
      headers: env.headers,
      body: '{',
    });
    expect(invalid.status).toBe(400);
    expect(
      (
        await fetch(env.url + '/plugin/authorize', {
          method: 'POST',
          headers: env.headers,
          body: '{}',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(env.url + '/plugin/prepare', {
          method: 'POST',
          headers: env.headers,
          body: 'x'.repeat(3 * 1024 * 1024 + 1),
        })
      ).status,
    ).toBe(413);
  });
  it('磁盘空间接口要过来源与令牌验证，还没建的文件夹按上级算，读不出的答 null', async () => {
    const env = await start();
    const ask = async (body: string, headers: Record<string, string> = env.headers) =>
      fetch(env.url + '/disk/space', { method: 'POST', headers, body });
    expect((await ask('{}', {})).status).toBe(403);
    const made = await ask(JSON.stringify({ path: join(env.directory, '还没建', '下载') }));
    const volume = { total: expect.any(Number), free: expect.any(Number) };
    expect(await made.json()).toEqual({ target: volume, temp: volume });
    for (const path of ['下载', 7, undefined])
      expect(await (await ask(JSON.stringify({ path }))).json()).toMatchObject({ target: null });
    expect((await ask('{')).status).toBe(400);
  });
  it('网络代理接口要过来源与令牌验证，空请求只读，无效的设置拒收且不保存', async () => {
    let setting: ProxySetting = { mode: 'system', url: '' };
    const env = await start(undefined, {
      current: () => setting,
      save: async (next) => void (setting = next),
    });
    const post = (body: string, headers: Record<string, string> = env.headers) =>
      fetch(env.url + '/network/proxy', { method: 'POST', headers, body });
    expect((await post('{}', {})).status).toBe(403);
    expect(await (await post('{}')).json()).toEqual({ mode: 'system', url: '' });
    const custom = { mode: 'custom', url: '127.0.0.1:7890' };
    expect(await (await post(JSON.stringify(custom))).json()).toEqual(custom);
    expect((await post('{"mode":"custom","url":"socks5://127.0.0.1:1080"}')).status).toBe(400);
    expect((await post('{')).status).toBe(400);
    expect(setting).toEqual(custom);
  });
  it('媒体库镜像接口要过来源与令牌验证，镜像没建好时拒绝读取，请求体超过 8 MiB 拒收', async () => {
    const env = await start();
    expect((await fetch(env.url + '/library/status', { method: 'POST' })).status).toBe(403);
    const status = await fetch(env.url + '/library/status', {
      method: 'POST',
      headers: env.headers,
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ ready: false, count: 0 });
    const page = await fetch(env.url + '/library/page', {
      method: 'POST',
      headers: env.headers,
      body: JSON.stringify({ sort: 'title', descending: false, after: null, limit: 10 }),
    });
    expect(page.status).toBe(400);
    expect(await page.json()).toEqual({ error: '镜像还没有建好' });
    expect(
      (
        await fetch(env.url + '/library/apply', {
          method: 'POST',
          headers: env.headers,
          body: 'x'.repeat(8 * 1024 * 1024 + 1),
        })
      ).status,
    ).toBe(413);
  });
  it('收听记录：记录无效答 400，写库失败答 500', async () => {
    let file = '';
    const env = await start(async (directory) => {
      await mkdir(join(directory, 'state'));
      file = join(directory, 'state', 'listen-history.v1.sqlite');
      openListenHistory(file).close();
      await chmod(file, 0o444);
    });
    try {
      const add = (body: unknown) =>
        fetch(env.url + '/history/add', {
          method: 'POST',
          headers: env.headers,
          body: JSON.stringify(body),
        });
      expect((await add({ at: 0 })).status).toBe(400);
      const entry = {
        at: 1000,
        track: { kind: 'online', ref: { platform: 'wy', id: '1' } },
        title: '',
        artists: [],
        album: '',
        duration: 0,
        source: null,
      };
      expect((await add(entry)).status).toBe(500);
    } finally {
      await chmod(file, 0o666);
    }
  });

  it('关闭请求完整送回应答后结束监听', async () => {
    const env = await start();
    const response = await fetch(env.url + '/shutdown', { method: 'POST', headers: env.headers });
    expect(await response.json()).toEqual({ success: true });
    await env.server.close();
    await expect(fetch(env.url + '/health', { headers: env.headers })).rejects.toThrow();
  });
  it('重启后先绑上次的端口，被占用时另选并记下新端口', async () => {
    const env = await start();
    const first = env.server.descriptor.port;
    const restart = async () => {
      const server = await startBackend({
        mirrorWorker,
        ...env.identity,
        directory: env.directory,
        launchId: randomUUID(),
        parentAlive: () => true,
      });
      servers.push(server);
      return server.descriptor.port;
    };
    await env.server.close();
    expect(await restart()).toBe(first);
    const occupied = await restart();
    expect(occupied).not.toBe(first);
    const record = await readFile(join(env.directory, 'state', 'backend-port.v1.json'), 'utf8');
    expect(JSON.parse(record)).toEqual({ port: occupied });
  });
  it('发布身份与端口，健康应答不泄露令牌', async () => {
    const env = await start();
    const text = await readFile(
      join(env.directory, 'state', `backend-${env.identity.sessionId}.json`),
      'utf8',
    );
    expect(readBackendDescriptor(JSON.parse(text), env.identity)).toEqual(env.server.descriptor);
    const response = await fetch(env.url + '/health', { headers: env.headers });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(BACKEND_ORIGIN);
    const value: unknown = await response.json();
    expect(value).toMatchObject({ ...env.identity, protocol: 1, pid: process.pid });
    expect(value).not.toHaveProperty('token');
  });

  it('运行日志取现状要令牌：答系统盘与留下的控制台警告、错误', async () => {
    const env = await start();
    const target: Pick<Console, 'warn' | 'error'> = { warn: () => {}, error: () => {} };
    captureConsole(target);
    target.error('来源包 x 没有加载');
    const post = (headers: Record<string, string>) =>
      fetch(env.url + '/diagnostics', { method: 'POST', headers, body: '{}' });
    expect((await post({})).status).toBe(403);
    const response = await post(env.headers);
    expect(response.status).toBe(200);
    const value = readBackendDiagnostics(await response.json());
    expect(value?.systemDrive).toBe(process.env['SystemDrive'] ?? null);
    expect(value?.lines.at(-1)).toMatch(/ ERROR 来源包 x 没有加载$/);
  });

  it('拒绝缺少令牌、其他网页来源与未知路径', async () => {
    const env = await start();
    expect((await fetch(env.url + '/health')).status).toBe(403);
    expect(
      (
        await fetch(env.url + '/health', {
          headers: { ...env.headers, Origin: 'https://example.com' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(env.url + '/health', {
          headers: { ...env.headers, Authorization: 'Bearer invalid' },
        })
      ).status,
    ).toBe(403);
    expect((await fetch(env.url + '/execute', { headers: env.headers })).status).toBe(404);
  });

  it('起播前的核对只让主题页面读到失败码', async () => {
    const env = await start();
    const url = env.url + '/music/stream/am/1.m4a?q=320k&hold=check';
    const page = await fetch(url, { method: 'HEAD', headers: { Origin: BACKEND_ORIGIN } });
    expect(page.status).toBe(502);
    expect(page.headers.get('access-control-allow-origin')).toBe(BACKEND_ORIGIN);
    expect(page.headers.get('access-control-expose-headers')).toBe(CHECK_FAILURE_HEADER);
    expect(page.headers.get(CHECK_FAILURE_HEADER)).toBeTruthy();
    const other = await fetch(url, { method: 'HEAD', headers: { Origin: 'https://example.com' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('视频路由不要令牌头，只认主题页面的来源，并对它答 CORS 许可', async () => {
    const env = await start();
    const path = '/music/video/bl/BV1PPYk6jEQr_41871804935.mp4';
    expect((await fetch(env.url + path)).status).toBe(403);
    const other = await fetch(env.url + path, { headers: { Origin: 'https://example.com' } });
    expect(other.status).toBe(403);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    // 来源对了才交给视频路由；没带地址里的令牌，路由答 404
    const page = await fetch(env.url + path, { headers: { Origin: BACKEND_ORIGIN } });
    expect(page.status).toBe(404);
    expect(page.headers.get('access-control-allow-origin')).toBe(BACKEND_ORIGIN);
  });

  it('封面缩略图：存取要令牌；图片路由凭地址里的读钥给 <img> 读，带来源时只认主题页面', async () => {
    const env = await start();
    const key = 'fb2k://artwork/?path=C%3A%5Ca.flac&type=front&maxSize=384';
    const post = (action: string, body: unknown, headers: Record<string, string> = env.headers) =>
      fetch(`${env.url}/covers/${action}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    expect((await post('lookup', { keys: [key] }, {})).status).toBe(403);
    const data = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const stored = await post('put', {
      key,
      etag: '"e1"',
      type: 'image/jpeg',
      data: data.toString('base64'),
    });
    expect(stored.status).toBe(200);
    const reply = readCoverLookup(await (await post('lookup', { keys: [key] })).json());
    expect(reply?.hits).toHaveLength(1);
    const path = `/covers/thumb/${String(reply!.hits[0]!.id)}?k=${reply!.read}`;
    const image = await fetch(env.url + path);
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/jpeg');
    // 不带来源的应答也要声明随来源变化，浏览器才不会拿它答带来源的取色请求
    expect(image.headers.get('vary')).toBe('Origin');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(data);
    expect((await fetch(env.url + path.replace(/k=\w+/, `k=${'0'.repeat(32)}`))).status).toBe(403);
    const other = await fetch(env.url + path, { headers: { Origin: 'https://example.com' } });
    expect(other.status).toBe(403);
    const page = await fetch(env.url + path, { headers: { Origin: BACKEND_ORIGIN } });
    expect(page.headers.get('access-control-allow-origin')).toBe(BACKEND_ORIGIN);
    expect((await post('drop', { key })).status).toBe(200);
    expect((await fetch(env.url + path)).status).toBe(404);
    expect((await post('put', { key: 'https://example.com/a.jpg', etag: '"e"' })).status).toBe(400);
  });

  it('手动联调：额外来源与定死令牌可用，主题来源不受影响，其余来源仍被拒', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'theme-backend-'));
    directories.push(directory);
    const identity = { version: '0.1.5', installId: randomUUID(), sessionId: randomUUID() };
    const token = randomBytes(32).toString('hex');
    const manual = await startBackend({
      mirrorWorker,
      ...identity,
      directory,
      launchId: randomUUID(),
      parentAlive: () => true,
      extraOrigins: ['http://localhost:5190'],
      token,
    });
    servers.push(manual);
    expect(manual.descriptor.token).toBe(token);
    const url = `http://127.0.0.1:${manual.descriptor.port}`;
    const dev = { Origin: 'http://localhost:5190', Authorization: `Bearer ${token}` };
    const preflight = await fetch(`${url}/health`, { method: 'OPTIONS', headers: dev });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5190');
    const health = await fetch(`${url}/health`, { headers: dev });
    expect(health.status).toBe(200);
    expect(health.headers.get('access-control-allow-origin')).toBe('http://localhost:5190');
    expect(
      (
        await fetch(`${url}/health`, {
          headers: { Origin: BACKEND_ORIGIN, Authorization: `Bearer ${token}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/health`, {
          headers: { Origin: 'http://localhost:5190', Authorization: 'Bearer invalid' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${url}/health`, {
          headers: { Origin: 'https://example.com', Authorization: `Bearer ${token}` },
        })
      ).status,
    ).toBe(403);
  });

  it('关闭旧服务不会删除新进程接管的描述文件', async () => {
    const env = await start();
    const path = join(env.directory, 'state', `backend-${env.identity.sessionId}.json`);
    const replacement = { ...env.server.descriptor, launchId: randomUUID() };
    await writeFile(path, JSON.stringify(replacement));
    await env.server.close();
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(replacement);
    await expect(
      readFile(join(env.directory, 'state', `backend-run-${env.server.descriptor.launchId}.json`)),
    ).rejects.toThrow();
  });

  it('宿主仍在运行时，即使页面长时间没有心跳也不结束服务', async () => {
    const env = await start();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000);
    await new Promise<void>((resolve) => setTimeout(resolve, 1200));
    const response = await fetch(env.url + '/health', { headers: env.headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject(env.identity);
  });

  it('同一页面的两个启动分别持有描述，旧服务关闭后新服务仍可连接', async () => {
    const env = await start();
    const replacement = await startBackend({
      mirrorWorker,
      ...env.identity,
      directory: env.directory,
      launchId: randomUUID(),
      parentAlive: () => true,
    });
    servers.push(replacement);
    await env.server.close();
    const path = join(
      env.directory,
      'state',
      `backend-run-${replacement.descriptor.launchId}.json`,
    );
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(replacement.descriptor);
    const response = await fetch(`http://127.0.0.1:${replacement.descriptor.port}/health`, {
      headers: { Origin: BACKEND_ORIGIN, Authorization: `Bearer ${replacement.descriptor.token}` },
    });
    expect(response.status).toBe(200);
  });

  it('只响应本次启动的停止标记', async () => {
    const env = await start();
    await writeFile(
      join(env.directory, 'state', `backend-stop-${env.server.descriptor.launchId}.json`),
      '{}',
    );
    await expect
      .poll(
        async () => {
          try {
            await fetch(env.url + '/health', { headers: env.headers });
            return false;
          } catch {
            return true;
          }
        },
        { timeout: 3000 },
      )
      .toBe(true);
  });

  it('卸载在进程里加载过的网易云：答复前删掉运行描述与定位记录，答复发出后自行关闭', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'theme-backend-'));
    directories.push(directory);
    // 仿造的网易云来源包：搜索答空结果，搜过一次就算上游库进了后端进程
    const component = join(directory, 'components', 'ncm-1.0.0');
    await mkdir(component, { recursive: true });
    await writeFile(join(component, 'installed.json'), '{}');
    await writeFile(
      join(component, 'source.json'),
      JSON.stringify({ name: 'ncm', version: '1.0.0', protocol: 1 }),
    );
    await writeFile(
      join(component, 'index.cjs'),
      `exports.start = async () => {
        let used = false;
        const capabilities = {
          search: ['track'], tracks: false, lists: [], artistAlbums: false,
          discover: [], discoverAreas: [], login: false, qualities: ['128k'],
        };
        return {
          platforms: () => [{ platform: 'wy', capabilities, account: null }],
          resident: () => used,
          search: async () => {
            used = true;
            return { items: [], nextCursor: null, total: 0, discardedCount: 0 };
          },
          resolve: async () => Promise.reject(new Error('不取地址')),
          dispose: async () => {},
        };
      };`,
    );
    const sessionId = randomUUID();
    const launchId = randomUUID();
    const server = await startBackend({
      mirrorWorker,
      version: '0.1.5',
      installId: randomUUID(),
      sessionId,
      launchId,
      directory,
      parentAlive: () => true,
      packages: [
        {
          name: 'ncm',
          version: '1.0.0',
          protocol: 1,
          platforms: ['wy'],
          url: 'https://cnb.example.test/ncm-1.0.0.zip',
          size: 1,
          sha256: '0'.repeat(64),
          unpackedSize: 1,
          licenses: [],
        },
      ],
    });
    servers.push(server);
    const url = `http://127.0.0.1:${server.descriptor.port}`;
    const post = async (path: string, body: unknown) =>
      (
        await fetch(url + path, {
          method: 'POST',
          headers: { Origin: BACKEND_ORIGIN, Authorization: `Bearer ${server.descriptor.token}` },
          body: JSON.stringify(body),
        })
      ).json();
    const search = { platform: 'wy', kind: 'track', query: '曲目', cursor: null };
    expect(await post('/music/search', search)).toMatchObject({ success: true });
    const state = join(directory, 'state');
    expect(existsSync(join(state, `backend-${sessionId}.json`))).toBe(true);
    expect(
      await post('/music/uninstall', { component: 'ncm', favorites: false, sources: false }),
    ).toMatchObject({ data: { failed: null, restart: true } });
    expect(existsSync(join(state, `backend-run-${launchId}.json`))).toBe(false);
    expect(existsSync(join(state, `backend-${sessionId}.json`))).toBe(false);
    await vi.waitFor(() => expect(fetch(`${url}/health`)).rejects.toThrow());
  });
});
