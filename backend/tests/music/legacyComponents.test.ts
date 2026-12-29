import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPONENT_MARKER } from '../../music/componentInstall.ts';
import { startMusicService } from '../../music/musicService.ts';
import { zipForRelease } from '../../../scripts/release/zip.mjs';

// `cp` 缺省用真实实现，个别用例换成中途失败的复制
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, cp: vi.fn(actual.cp) };
});

const DIRECTORIES: string[] = [];
const CLOSERS: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.mocked(cp).mockReset();
  for (const close of CLOSERS.splice(0)) await close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});

/** 目录下全部文件的相对路径，用 `/` 分隔，按路径排序 */
async function files(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1))
    .map((path) => path.split(sep).join('/'))
    .sort();
}

/** 仿造的来源包：提供一个平台，各方法都答空 */
const entry = (platform: string) => `
exports.start = async () => ({
  platforms: () => [{
    platform: ${JSON.stringify(platform)},
    capabilities: {
      search: ['track'], tracks: false, lists: [], artistAlbums: false,
      discover: [], discoverAreas: [], login: false, qualities: ['128k'],
    },
    account: null,
  }],
  search: async () => ({ items: [], nextCursor: null, total: 0, discardedCount: 0 }),
  resolve: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
  dispose: async () => {},
});
`;

async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

async function descriptor(name: 'ncm' | 'lxserver', platform: string) {
  const encode = (text: string) => new TextEncoder().encode(text);
  const zip = await zipForRelease([
    { path: 'source.json', bytes: encode(JSON.stringify({ name, version: '1.0.0', protocol: 1 })) },
    { path: 'index.cjs', bytes: encode(entry(platform)) },
  ]);
  return {
    zip,
    component: {
      name,
      version: '1.0.0',
      protocol: 1,
      platforms: [platform === 'wy' ? ('wy' as const) : ('kw' as const)],
      url: `https://cnb.example.test/${name}-1.0.0.zip`,
      size: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex'),
      unpackedSize: zip.length,
      licenses: ['MIT'],
    },
  };
}

/**
 * 后端目录：state/ 是后端状态目录，components/ 放组件，lxserver/ 是旧的托管数据目录。
 * `prepare` 是字符串时在那个已有的后端目录上再启动一次
 */
async function backend(prepare: ((root: string) => Promise<void>) | string) {
  let root: string;
  if (typeof prepare === 'string') root = prepare;
  else {
    root = await mkdtemp(join(tmpdir(), 'theme-legacy-'));
    DIRECTORIES.push(root);
    await mkdir(join(root, 'state'), { recursive: true });
    await prepare(root);
  }
  const ncm = await descriptor('ncm', 'wy');
  const lx = await descriptor('lxserver', 'kw');
  const fetch = vi.fn(
    async (input: string | URL | Request) =>
      new Response(String(input).includes('lxserver') ? lx.zip : ncm.zip),
  );
  const music = await startMusicService(join(root, 'state'), {
    packages: {
      components: join(root, 'components'),
      descriptors: [ncm.component, lx.component],
      fetch,
      legacyLxData: join(root, 'lxserver'),
    },
  });
  const server = createServer((request, response) => void music.handle(request, response));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await music.dispose();
  };
  CLOSERS.push(close);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  const call = async (path: string, body?: unknown): Promise<unknown> =>
    (
      await globalThis.fetch(`http://127.0.0.1:${address.port}${path}`, {
        method: 'POST',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    ).json();
  return { root, call, fetch, close };
}

describe('旧组件换成来源包', () => {
  it('有旧网易云组件时复制登录信息进包的状态目录，下载新包，装好后加载并删掉旧组件目录', async () => {
    const old = (root: string) => join(root, 'components', 'ncm-4.41.1');
    const env = await backend(async (root) => {
      await write(join(old(root), COMPONENT_MARKER), '{}');
      await write(join(old(root), 'package.json'), '{}');
      await write(
        join(root, 'state', 'music-netease.v1.json'),
        '{"schema":1,"cookie":"MUSIC_U=1"}',
      );
    });
    expect(
      await readFile(join(env.root, 'state', 'sources', 'ncm', 'music-netease.v1.json'), 'utf8'),
    ).toContain('MUSIC_U=1');
    expect(existsSync(join(env.root, 'state', 'music-netease.v1.json'))).toBe(true);
    await vi.waitFor(async () =>
      expect(await env.call('/music/status')).toMatchObject({ data: { platforms: ['wy'] } }),
    );
    await vi.waitFor(() => expect(existsSync(old(env.root))).toBe(false));
    expect(env.fetch).toHaveBeenCalledTimes(1);
  });

  it('只存过自建 lxserver 连接也换：连接、曲目目录与旧托管数据目录复制进 lxserver 包的状态目录', async () => {
    const env = await backend(async (root) => {
      await write(
        join(root, 'state', 'music-source.v1.json'),
        '{"schema":1,"url":"http://nas.test/"}',
      );
      await write(join(root, 'state', 'music-catalog.v1.json'), '{}');
      await write(join(root, 'lxserver', 'data', 'users', 'source', '_open', 'source.js'), 'js');
    });
    const target = join(env.root, 'state', 'sources', 'lxserver');
    expect(await readFile(join(target, 'music-source.v1.json'), 'utf8')).toContain('nas.test');
    expect(existsSync(join(target, 'music-catalog.v1.json'))).toBe(true);
    expect(
      existsSync(join(target, 'server', 'data', 'users', 'source', '_open', 'source.js')),
    ).toBe(true);
    expect(existsSync(join(env.root, 'lxserver'))).toBe(true);
    await vi.waitFor(async () =>
      expect(await env.call('/music/status')).toMatchObject({ data: { platforms: ['kw'] } }),
    );
  });

  it('没有旧组件与旧连接时什么都不下载；新包已装好时只删旧组件目录，包的状态目录里已有的文件不覆盖', async () => {
    const plain = await backend(async () => {});
    expect(plain.fetch).not.toHaveBeenCalled();
    expect(await plain.call('/music/status')).toMatchObject({ data: { platforms: [] } });

    const old = (root: string) => join(root, 'components', 'ncm-4.41.1');
    const env = await backend(async (root) => {
      await write(join(old(root), COMPONENT_MARKER), '{}');
      const fresh = join(root, 'components', 'ncm-1.0.0');
      const manifest = JSON.stringify({ name: 'ncm', version: '1.0.0', protocol: 1 });
      await write(join(fresh, 'source.json'), manifest);
      await write(join(fresh, 'index.cjs'), entry('wy'));
      await write(join(fresh, COMPONENT_MARKER), '{}');
      await write(join(root, 'state', 'music-netease.v1.json'), 'old');
      await write(join(root, 'state', 'sources', 'ncm', 'music-netease.v1.json'), 'new');
    });
    expect(env.fetch).not.toHaveBeenCalled();
    expect(existsSync(old(env.root))).toBe(false);
    expect(
      await readFile(join(env.root, 'state', 'sources', 'ncm', 'music-netease.v1.json'), 'utf8'),
    ).toBe('new');
    expect(await env.call('/music/status')).toMatchObject({ data: { platforms: ['wy'] } });
  });

  it('开发时直接加载的包也拿到复制过来的旧状态，没有描述时不下载、不删旧组件目录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'theme-legacy-'));
    DIRECTORIES.push(root);
    const old = join(root, 'components', 'ncm-4.41.1');
    await write(join(old, COMPONENT_MARKER), '{}');
    await write(join(root, 'state', 'music-netease.v1.json'), '{"schema":1}');
    const music = await startMusicService(join(root, 'state'), {
      packages: { components: join(root, 'components'), descriptors: [] },
    });
    CLOSERS.push(() => music.dispose());
    expect(existsSync(join(root, 'state', 'sources', 'ncm', 'music-netease.v1.json'))).toBe(true);
    expect(existsSync(old)).toBe(true);
  });

  it('卸载换过包的组件时删掉旧状态，下次启动不再复制、不再下载；没勾删除音源时旧托管数据里导入的音源留着', async () => {
    const first = await backend(async (root) => {
      await write(join(root, 'components', 'ncm-4.41.1', COMPONENT_MARKER), '{}');
      await write(
        join(root, 'state', 'music-netease.v1.json'),
        '{"schema":1,"cookie":"MUSIC_U=1"}',
      );
      await write(join(root, 'state', 'ncm', 'anonymous_token'), 'token');
      await write(join(root, 'state', 'music-source.v1.json'), '{"schema":1,"url":"http://nas/"}');
      await write(join(root, 'state', 'music-catalog.v1.json'), '{}');
      await write(join(root, 'lxserver', 'config.json'), '{}');
      await write(join(root, 'lxserver', 'data', 'users', 'source', '_open', 'source.js'), 'js');
    });
    await vi.waitFor(async () =>
      expect(await first.call('/music/status')).toMatchObject({
        data: { platforms: ['wy', 'kw'] },
      }),
    );
    for (const component of ['ncm', 'lxserver'])
      expect(
        await first.call('/music/uninstall', { component, favorites: false, sources: false }),
      ).toMatchObject({ data: { failed: null } });
    const state = join(first.root, 'state');
    for (const path of ['music-netease.v1.json', 'ncm', 'music-source.v1.json'])
      expect(existsSync(join(state, path))).toBe(false);
    expect(await files(join(first.root, 'lxserver'))).toEqual([
      'data/users/source/_open/source.js',
    ]);
    await first.close();

    const second = await backend(first.root);
    expect(second.fetch).not.toHaveBeenCalled();
    expect(existsSync(join(state, 'sources', 'lxserver', 'music-source.v1.json'))).toBe(false);
    expect(await second.call('/music/status')).toMatchObject({ data: { platforms: [] } });
  });

  it('复制旧托管数据中途失败时不留半份，下次启动重新复制完整', async () => {
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(cp).mockImplementation(async (from, to, options) => {
      if (!String(from).endsWith(`${sep}lxserver`)) return actual.cp(from, to, options);
      await actual.cp(join(String(from), 'config.json'), join(String(to), 'config.json'));
      throw new Error('磁盘已满');
    });
    const first = await backend(async (root) => {
      await write(join(root, 'state', 'music-source.v1.json'), '{"schema":1,"url":"http://nas/"}');
      await write(join(root, 'lxserver', 'config.json'), '{}');
      await write(join(root, 'lxserver', 'data', 'users', 'source', '_open', 'source.js'), 'js');
    });
    const target = join(first.root, 'state', 'sources', 'lxserver');
    expect(await files(target)).toEqual(['music-source.v1.json']);
    await first.close();

    vi.mocked(cp).mockReset();
    await backend(first.root);
    expect(await files(target)).toEqual([
      'music-source.v1.json',
      'server/config.json',
      'server/data/users/source/_open/source.js',
    ]);
  });
});
