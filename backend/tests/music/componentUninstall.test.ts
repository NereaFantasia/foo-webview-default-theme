import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPONENT_MARKER, componentDirectory } from '../../music/componentInstall.ts';
import { startMusicService } from '../../music/musicService.ts';
import { openTrackStore } from '../../music/trackStore.ts';
import { zipForRelease } from '../../../scripts/release/zip.mjs';

const DIRECTORIES: string[] = [];
/** 先于删目录执行：曲目库开着、lxserver 子进程在跑时 Windows 删不掉 */
const CLOSERS: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of CLOSERS.splice(0)) await close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});

/** 假的网易云来源包：搜索交给测试给的函数，搜过一次就算上游库进了后端进程 */
const NCM_PACKAGE = `
exports.start = async () => {
  let used = false;
  const capabilities = {
    search: ['track'], tracks: true, lists: [], artistAlbums: false,
    discover: [], discoverAreas: [], login: false, qualities: ['128k'],
  };
  return {
    platforms: () => [{ platform: 'wy', capabilities, account: null }],
    status: () => ({ ncm: used ? 'loaded' : 'installed' }),
    resident: () => used,
    search(input, signal) {
      used = true;
      return globalThis.uninstallSearch(input, signal);
    },
    tracks: async () => [],
    resolve: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
    dispose: async () => {},
  };
};
`;

type Search = (input: unknown, signal: AbortSignal) => Promise<unknown>;
const found: Search = async () => ({
  items: [track('wy', '7')],
  nextCursor: null,
  total: 1,
  discardedCount: 0,
});

/** 不理会撤销、等测试放行才答的搜索：卸载要等它结束才开始删 */
function stuck() {
  let release = () => {};
  let started = false;
  let aborted = false;
  const search: Search = (input, signal) => {
    started = true;
    // 像真实来源那样监听：合并出来的信号没人监听时，Node 24.16 会在回收内存后丢掉撤销
    signal.addEventListener('abort', () => (aborted = true));
    return new Promise((resolve) => {
      release = () => resolve(found(input, signal));
    });
  };
  return {
    search,
    release: () => release(),
    started: () => vi.waitFor(() => expect(started).toBe(true), 5000),
    /** 卸载已经开始：它撤销了这次搜索 */
    aborted: () => aborted,
  };
}

/**
 * 假的 lxserver 来源包：总是提供 LX 的四个平台，状态目录里有自建连接时报告它，管理路由 `lx` 写下自建连接；
 * 导入的音源在状态目录的 `server/data/users/source`，停包时记一次
 */
const LX_PACKAGE = `
const fs = require('node:fs');
const path = require('node:path');
exports.start = async (context) => {
  const configured = () => fs.existsSync(path.join(context.stateDirectory, 'music-source.v1.json'));
  const capabilities = {
    search: ['track'], tracks: false, lists: [], artistAlbums: false,
    discover: [], discoverAreas: [], login: false, qualities: ['128k'],
  };
  return {
    fallback: true,
    retained: path.join('server', 'data', 'users', 'source'),
    platforms: () => ['tx', 'kw', 'kg', 'mg'].map((platform) => ({ platform, capabilities, account: null })),
    status: () => ({
      lx: 'ready',
      lxServer: configured() ? { url: 'http://127.0.0.1:9/', username: null, hasToken: false } : null,
      lxHosted: !configured(),
    }),
    actions: {
      lx: {
        run: async () =>
          fs.writeFileSync(path.join(context.stateDirectory, 'music-source.v1.json'), '{}'),
      },
    },
    search: async () => ({ items: [], nextCursor: null, total: 0, discardedCount: 0 }),
    resolve: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
    dispose: async () => {
      globalThis.lxDisposed = (globalThis.lxDisposed ?? 0) + 1;
    },
  };
};
`;

/** 包的文件：包说明与入口 */
const packageFiles = (name: string, entry: string) => [
  {
    path: 'source.json',
    bytes: new TextEncoder().encode(JSON.stringify({ name, version: '1.0.0', protocol: 1 })),
  },
  { path: 'index.cjs', bytes: new TextEncoder().encode(entry) },
];

const track = (platform: string, id = '1') => ({
  ref: { platform, id },
  title: `曲目 ${id}`,
  subtitle: null,
  artists: [],
  album: null,
  durationMs: 1000,
  artwork: null,
  qualities: ['128k'],
  access: null,
});

/** 目录下全部文件的相对路径，用 `/` 分隔；目录不在时为空 */
async function files(directory: string): Promise<string[]> {
  if (!existsSync(directory)) return [];
  const paths = await readdir(directory, { recursive: true });
  return paths
    .filter((path) => statSync(join(directory, path)).isFile())
    .map((path) => path.split(sep).join('/'))
    .sort();
}

async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

interface Setup {
  /** 两个组件开始时已经装好 */
  readonly installed?: boolean;
  /** 带安装器；没有时组件目录是现成给的，像开发时那样 */
  readonly installers?: boolean;
  readonly search?: Search;
  readonly ncmFetch?: typeof fetch;
  readonly favorites?: string;
  /** 自建 lxserver 的连接 */
  readonly lxSource?: boolean;
}

/**
 * 装好网易云与 lxserver 两个来源包的后端：网易云包的状态目录里有登录信息；lxserver 包的状态目录里
 * 有曲目目录、托管程序的配置、日志、设备信息与一份导入的音源；后端状态目录里有网易云与 QQ 的收藏和缓存行
 */
async function setup(options: Setup = {}) {
  const root = await mkdtemp(join(tmpdir(), 'theme-uninstall-'));
  DIRECTORIES.push(root);
  const state = join(root, 'state');
  const components = join(root, 'components');
  const lxState = join(state, 'sources', 'lxserver');
  const describe = async (name: 'ncm' | 'lxserver', version: string, entry: string) => {
    const list = packageFiles(name, entry);
    const zip = await zipForRelease(list);
    const component = {
      name,
      version,
      protocol: 1,
      platforms: name === 'ncm' ? (['wy'] as const) : (['kw'] as const),
      url: `https://cnb.example.test/${name}-${version}.zip`,
      size: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex'),
      unpackedSize: list.reduce((total, file) => total + file.bytes.length, 0),
      licenses: ['MIT'],
    };
    const directory = componentDirectory(components, name, version);
    if (options.installed ?? true) {
      for (const file of list)
        await write(join(directory, file.path), new TextDecoder().decode(file.bytes));
      await write(join(directory, COMPONENT_MARKER), '{}');
    }
    return { zip, component, directory };
  };
  const ncm = await describe('ncm', '1.0.0', NCM_PACKAGE);
  const lx = await describe('lxserver', '1.0.0', LX_PACKAGE);

  Object.assign(globalThis, { uninstallSearch: options.search ?? found, lxDisposed: 0 });
  await write(
    join(state, 'sources', 'ncm', 'music-netease.v1.json'),
    JSON.stringify({ schema: 1, cookie: 'MUSIC_U=1', nickname: '听众', unblock: true }),
  );
  await write(join(lxState, 'music-catalog.v1.json'), '{}');
  if (options.lxSource)
    await write(
      join(lxState, 'music-source.v1.json'),
      JSON.stringify({ schema: 1, url: 'http://127.0.0.1:9/' }),
    );
  const entries = ['wy', 'tx'].map((platform) => ({
    kind: 'track',
    item: track(platform),
    addedAt: 1,
  }));
  await write(
    join(state, 'music-favorites.v1.json'),
    options.favorites ?? JSON.stringify({ schema: 1, entries }),
  );
  const database = join(state, 'music-tracks.v1.sqlite');
  const seed = openTrackStore(database);
  seed.put('wy', [['1', null]]);
  seed.put('tx', [['1', null]]);
  seed.close();
  for (const path of [
    'config.json',
    'logs/app.log',
    'data/serverInfo.json',
    'data/users/_open/list/default.json',
    'data/users/source/_open/sources.json',
    'data/users/source/_open/source.js',
  ])
    await write(join(lxState, 'server', path), '{}');

  const retire = vi.fn(async () => {});
  const exit = vi.fn();
  const installers = options.installers ?? true;
  const music = await startMusicService(state, {
    ...(installers
      ? {
          packages: {
            components,
            descriptors: [ncm.component, lx.component],
            fetch:
              options.ncmFetch ??
              (async (input) =>
                new Response(String(input).includes('lxserver') ? lx.zip : ncm.zip)),
          },
        }
      : { sourceDirectories: [ncm.directory, lx.directory] }),
    retire,
    exit,
  });
  /** 交给服务的请求路径，按到达先后 */
  const arrived: string[] = [];
  /** 应答已关闭（发完或页面断开）的请求路径 */
  const closed: string[] = [];
  const server = createServer((request, response) => {
    response.once('close', () => closed.push(request.url ?? ''));
    void music.handle(request, response);
    arrived.push(request.url ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  CLOSERS.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await music.dispose();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  const call = async (path: string, body: unknown = {}, signal?: AbortSignal): Promise<unknown> =>
    (
      await fetch(`http://127.0.0.1:${address.port}${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      })
    ).json();
  return {
    state,
    lxState,
    retire,
    exit,
    arrived,
    closed,
    call,
    ncmDirectory: ncm.directory,
    ncmSettings: join(state, 'sources', 'ncm', 'music-netease.v1.json'),
    lxDirectory: lx.directory,
    uninstall: (component: string, favorites = false, sources = false) =>
      call('/music/uninstall', { component, favorites, sources }),
    /** 曲目缓存里的行，按键排序 */
    rows(): string[] {
      const db = new DatabaseSync(database, { readOnly: true });
      try {
        return db
          .prepare('SELECT key FROM tracks ORDER BY key')
          .all()
          .map((row) => String(row.key));
      } finally {
        db.close();
      }
    },
    /** 收藏的曲目：平台、ID、收藏时间，新到旧 */
    favorites: () => call('/music/favorites-keys'),
  };
}

const WY = ['wy', '1', 1];
const TX = ['tx', '1', 1];
/** 网易云的搜索请求：搜过一次，网易云包就算进了后端进程 */
const SEARCH = { platform: 'wy', kind: 'track', query: '曲目', cursor: null };
const LX_DATA_SOURCES = [
  'server/data/users/source/_open/source.js',
  'server/data/users/source/_open/sources.json',
];

describe('卸载在线音乐组件', () => {
  it('网易云：删包目录、包的状态目录与网易云的缓存行；收藏与 lxserver 的文件不动，没加载过时不重启', async () => {
    const env = await setup();
    expect(await env.uninstall('ncm', false, true)).toMatchObject({
      success: true,
      data: { failed: null, restart: false },
    });
    expect(existsSync(env.ncmDirectory)).toBe(false);
    expect(existsSync(join(env.state, 'sources', 'ncm'))).toBe(false);
    expect(env.rows()).toEqual(['tx:1']);
    expect(await env.favorites()).toMatchObject({ data: { track: [TX, WY] } });
    expect(existsSync(env.lxDirectory)).toBe(true);
    expect(await files(env.lxState)).toHaveLength(7);
    expect(await env.call('/music/status')).toMatchObject({
      data: { platforms: ['tx', 'kw', 'kg', 'mg'], ncm: 'missing', unblock: false },
    });
    expect(await env.call('/music/components')).toMatchObject({
      data: [
        { name: 'ncm', phase: 'missing' },
        { name: 'lxserver', phase: 'installed' },
      ],
    });
    expect(env.retire).not.toHaveBeenCalled();
    expect(env.exit).not.toHaveBeenCalled();
  });

  it('网易云加载过时答重启，答复发出后退出；勾了收藏时只删网易云的收藏', async () => {
    const env = await setup();
    const search = { platform: 'wy', kind: 'track', query: '曲目', cursor: null };
    expect(await env.call('/music/search', search)).toMatchObject({ success: true });
    expect(await env.uninstall('ncm', true)).toMatchObject({
      data: { failed: null, restart: true },
    });
    expect(env.retire).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(env.exit).toHaveBeenCalledOnce());
    expect(await env.favorites()).toMatchObject({ data: { track: [TX] } });
    expect(env.rows()).toEqual(['tx:1']);
  });

  it('lxserver：先停包，再删包目录与包的状态目录，包声明保留的导入音源留着；网易云的文件不动', async () => {
    const env = await setup();
    expect(await env.uninstall('lxserver', false, false)).toMatchObject({
      data: { failed: null, restart: false },
    });
    expect(Reflect.get(globalThis, 'lxDisposed')).toBe(1);
    expect(existsSync(env.lxDirectory)).toBe(false);
    expect(await files(env.lxState)).toEqual(LX_DATA_SOURCES);
    expect(env.rows()).toEqual(['wy:1']);
    expect(await env.favorites()).toMatchObject({ data: { track: [TX, WY] } });
    expect(existsSync(env.ncmSettings)).toBe(true);
    expect(await env.call('/music/status')).toMatchObject({
      data: { platforms: ['wy'], ncm: 'installed', lx: 'unconfigured', lxHosted: false },
    });
    expect(await env.call('/music/components')).toMatchObject({
      data: [
        { name: 'ncm', phase: 'installed' },
        { name: 'lxserver', phase: 'missing' },
      ],
    });
  });

  it('lxserver：自建的连接一并删掉；勾了音源时删整个状态目录，勾了收藏时删它提供的平台的收藏', async () => {
    const env = await setup({ lxSource: true });
    expect(await env.call('/music/status')).toMatchObject({
      data: { lxServer: { url: 'http://127.0.0.1:9/' } },
    });
    expect(await env.uninstall('lxserver', true, true)).toMatchObject({
      data: { failed: null, restart: false },
    });
    expect(existsSync(env.lxState)).toBe(false);
    expect(await env.favorites()).toMatchObject({ data: { track: [WY] } });
    expect(await env.call('/music/status')).toMatchObject({
      data: { lx: 'unconfigured', lxServer: null },
    });
  });

  it('收藏读不出时停在 favorites，之前删掉的不恢复', async () => {
    const env = await setup({ favorites: '不是 JSON' });
    expect(await env.uninstall('ncm', true)).toMatchObject({
      data: { failed: 'favorites', restart: false },
    });
    expect(existsSync(env.ncmDirectory)).toBe(false);
    expect(existsSync(env.ncmSettings)).toBe(false);
    expect(await readFile(join(env.state, 'music-favorites.v1.json'), 'utf8')).toBe('不是 JSON');
  });

  it('组件正在下载时答停在 stop，什么都不删', async () => {
    const env = await setup({
      installed: false,
      ncmFetch: (_input, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    });
    expect(await env.call('/music/install', { name: 'ncm' })).toMatchObject({
      data: { phase: 'downloading' },
    });
    expect(await env.uninstall('ncm', true)).toMatchObject({
      data: { failed: 'stop', restart: false },
    });
    expect(existsSync(env.ncmSettings)).toBe(true);
    expect(env.rows()).toEqual(['tx:1', 'wy:1']);
    expect(await env.favorites()).toMatchObject({ data: { track: [TX, WY] } });
  });

  it('卸载后能重新下载安装，没勾删除的收藏还在', async () => {
    const env = await setup();
    await env.uninstall('ncm');
    await env.uninstall('lxserver');
    expect(await env.call('/music/status')).toMatchObject({ data: { platforms: [] } });
    await env.call('/music/install', { name: 'ncm' });
    await env.call('/music/install', { name: 'lxserver' });
    await vi.waitFor(async () =>
      expect(await env.call('/music/components')).toMatchObject({
        data: [
          { name: 'ncm', phase: 'installed' },
          { name: 'lxserver', phase: 'installed' },
        ],
      }),
    );
    expect(await env.call('/music/status')).toMatchObject({
      data: { platforms: ['wy', 'tx', 'kw', 'kg', 'mg'], ncm: 'installed', lx: 'ready' },
    });
    expect(await env.favorites()).toMatchObject({ data: { track: [TX, WY] } });
  });

  it('卸载开始时撤销在途的请求，它们不会把删掉的缓存行写回来', async () => {
    let release = () => {};
    const slow = vi.fn<Search>(
      (input, signal) =>
        new Promise((resolve, reject) => {
          release = () => resolve(found(input, signal));
          signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('撤销'), { code: 'cancelled' })),
          );
        }),
    );
    const env = await setup({ search: slow });
    const search = { platform: 'wy', kind: 'track', query: '曲目', cursor: null };
    const searching = env.call('/music/search', search);
    await vi.waitFor(() => expect(slow).toHaveBeenCalled());
    expect(await env.uninstall('ncm')).toMatchObject({ data: { failed: null, restart: true } });
    release();
    expect(await searching).toMatchObject({ success: false, error: { code: 'cancelled' } });
    expect(env.rows()).toEqual(['tx:1']);
  });

  it('卸载期间到达的包管理请求等卸载做完再找包，卸载掉的包不再被调用', async () => {
    const held = stuck();
    const env = await setup({ search: held.search });
    const searching = env.call('/music/search', SEARCH);
    await held.started();
    const uninstalling = env.uninstall('lxserver');
    await vi.waitFor(() => expect(held.aborted()).toBe(true));
    const acting = env.call('/music/lx', {});
    await vi.waitFor(() => expect(env.arrived).toContain('/music/lx'));
    held.release();
    expect(await uninstalling).toMatchObject({ data: { failed: null } });
    expect(await acting).toMatchObject({ success: false, error: { code: 'not-installed' } });
    expect(existsSync(join(env.lxState, 'music-source.v1.json'))).toBe(false);
    await searching;
  });

  it('要重启时页面已经断开，卸载做完后照样关闭后端', async () => {
    const held = stuck();
    const env = await setup({ search: held.search });
    const searching = env.call('/music/search', SEARCH);
    await held.started();
    const page = new AbortController();
    const uninstalling = env
      .call('/music/uninstall', { component: 'ncm', favorites: false, sources: false }, page.signal)
      .catch(() => null);
    await vi.waitFor(() => expect(held.aborted()).toBe(true));
    page.abort();
    await vi.waitFor(() => expect(env.closed).toContain('/music/uninstall'));
    held.release();
    await vi.waitFor(() => expect(env.retire).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(env.exit).toHaveBeenCalledOnce());
    await Promise.all([uninstalling, searching]);
  });

  it('组件目录现成给的与没有登记的包不能卸载；请求体不对时答请求无效', async () => {
    const env = await setup({ installers: false });
    for (const component of ['ncm', 'lxserver', 'qq'])
      expect(await env.uninstall(component)).toMatchObject({ error: { code: 'unsupported' } });
    expect(existsSync(env.ncmDirectory)).toBe(true);
    expect(existsSync(env.ncmSettings)).toBe(true);
    for (const body of [
      { component: '../ncm', favorites: false, sources: false },
      { component: 'ncm', favorites: false },
      { component: 'ncm', favorites: false, sources: false, more: 1 },
    ])
      expect(await env.call('/music/uninstall', body)).toMatchObject({
        error: { code: 'invalid-request' },
      });
  });
});
