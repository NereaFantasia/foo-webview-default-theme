import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NIGHTLY_KEYS, NIGHTLY_ROOT_URL, ROOT_URL } from '../../src/update/contract.ts';
import { candidateOf, nextRootPayload, releaseManifest } from '../../scripts/release/manifests.mjs';
import { runtimeArtifacts } from '../../scripts/release/runtime-artifacts.mjs';

const mocks = vi.hoisted(() => ({
  args: [] as string[],
  git: vi.fn(),
  write: vi.fn(),
  copy: vi.fn(),
  verify: vi.fn(),
  verifyPlugin: vi.fn(),
}));
vi.mock('../../scripts/release/plugin-artifacts.mjs', () => ({
  verifyPluginArtifacts: mocks.verifyPlugin,
}));
vi.mock('node:child_process', () => ({ spawnSync: mocks.git }));
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  existsSync: () => false,
  writeFileSync: mocks.write,
  copyFileSync: mocks.copy,
}));
vi.mock('node:util', async (original) => {
  const module = await original<typeof import('node:util')>();
  return {
    ...module,
    parseArgs: (options: Parameters<typeof module.parseArgs>[0]) =>
      module.parseArgs({ ...options, args: mocks.args }),
  };
});
vi.mock('../../scripts/release/artifacts.mjs', () => ({
  verifyArtifacts: mocks.verify,
  sha256: (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'),
}));

const REPO = 'foo-ui-webview2/default-theme';
const REMOTE = `https://cnb.cool/${REPO}.git`;
const REMOTE_MAIN = '389824ea7a0d622f3d1158e5c4db65ec9d173a57\trefs/heads/main';
const CNB_README = readFileSync(
  new URL('../../scripts/release/cnb-readme.md', import.meta.url),
  'utf8',
);
const PROBE_TAG = 'probe-20261004';
const themeOf = (version: string, plugin: string) =>
  candidateOf(
    releaseManifest({
      version,
      upgradeFrom: '>=0.1.0',
      plugin,
      loader: 1,
      notes: {},
      zip: { size: 1, sha256: 'a'.repeat(64) },
    }),
    'b'.repeat(64),
  );
const FIRST = nextRootPayload(null, themeOf('0.1.0', '2.0.0'));
const MANIFEST = JSON.stringify({ payload: FIRST, signatures: [] });
const ASSETS = ['release.json', 'fe-0.1.0.zip', 'foo-webview-default-theme-0.1.0.zip'].map(
  (name) => {
    const bytes = new TextEncoder().encode(name);
    return { name, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
  },
);

interface NetworkCall {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

function network(
  options: {
    rootStatus?: number;
    downloadStatus?: number;
    existingStable?: boolean;
    runtime?: Map<string, Uint8Array>;
    components?: Map<string, Uint8Array>;
    image?: Uint8Array<ArrayBuffer>;
  } = {},
) {
  const calls: NetworkCall[] = [];
  const events: string[] = [];
  mocks.write.mockImplementation((path: string) => {
    events.push(`write:${path}`);
  });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.includes('/releases/download/rt-node-')) {
      const bytes = options.runtime?.get(url);
      events.push(`runtime-download:${url.split('/').pop()}`);
      return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
    }
    if (/\/releases\/download\/(?:ncm|lxserver)-/.test(url)) {
      const bytes = options.components?.get(url);
      events.push(`component-download:${url.split('/').pop()}`);
      return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
    }
    if (url === ROOT_URL || url === NIGHTLY_ROOT_URL)
      return events.some((event) => event.endsWith('manifest.json'))
        ? new Response(MANIFEST)
        : new Response(null, { status: options.rootStatus ?? 404 });
    if (url.includes('/-/releases/tags/'))
      return options.existingStable
        ? Response.json({ id: 'r1', tag_name: PROBE_TAG, prerelease: false, assets: [] })
        : new Response(null, { status: 404 });
    if (url.endsWith('/-/releases') && method === 'POST')
      return Response.json({ id: 'r1' }, { status: 201 });
    if (url.endsWith('/asset-upload-url'))
      return Response.json(
        {
          upload_url: 'https://upload.example/asset',
          verify_url: '/-/releases/r1/asset-upload-confirmation/token/file',
        },
        { status: 201 },
      );
    if (url.startsWith('https://upload.example/') || url.includes('/asset-upload-confirmation/'))
      return new Response(null, { status: 200 });
    if (url.includes('/download/changelog-images/')) {
      events.push('download:image');
      return new Response(options.image ?? null, { status: options.image ? 200 : 404 });
    }
    const asset = ASSETS.find((item) => url.endsWith(`/${item.name}`));
    if (asset && url.includes('/-/releases/download/')) {
      events.push(`download:${asset.name}`);
      return new Response(asset.bytes, { status: options.downloadStatus ?? 200 });
    }
    throw new Error(`没有预期这次请求：${method} ${url}`);
  });
  return { calls, events };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('CNB_TOKEN', 'local-test-token');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  mocks.args = ['--dir', 'artifacts', '--checkout', 'cnb-checkout'];
  mocks.verify.mockResolvedValue({
    version: '0.1.0',
    tag: 'v0.1.0',
    serial: 1,
    manifest: MANIFEST,
    notes: {},
    assets: ASSETS,
  });
  mocks.git.mockImplementation((_command: string, args: string[]) => ({
    status: 0,
    stderr: '',
    stdout: args[0] === 'remote' ? REMOTE : '',
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function command() {
  await import('../../scripts/release/publish-cnb.mjs');
}
function gitArgs(): string[][] {
  return mocks.git.mock.calls.map((call) => call[1]);
}

describe('CNB 发布命令', () => {
  it.each([true, false])(
    '更新内容的图片传到单独的发行版，公开取得到（%s）才推根清单',
    async (reachable) => {
      const bytes = new TextEncoder().encode('image');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      mocks.verify.mockResolvedValue({
        ...(await mocks.verify()),
        images: [{ name: 'one.webp', bytes, sha256 }],
      });
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => {
        queueMicrotask(run);
        return 0;
      }) as never);
      const { calls, events } = network({ image: reachable ? bytes : undefined });
      if (reachable) await command();
      else await expect(command()).rejects.toThrow('匿名下载图片 one.webp');
      const releases = calls.filter(
        (call) => call.method === 'POST' && call.url.endsWith('/-/releases'),
      );
      expect(releases.map(({ body }) => body)).toEqual([
        expect.objectContaining({ tag_name: 'v0.1.0' }),
        expect.objectContaining({ tag_name: 'changelog-images', make_latest: 'false' }),
      ]);
      expect(events.some((event) => event.endsWith('manifest.json'))).toBe(reachable);
    },
  );

  it.each(['runtime.json', 'node.part000', 'LICENSE', null])(
    '公共运行时附件 %s 缺失时不推进根清单，完整时才能发布',
    async (missing) => {
      const node = new Uint8Array([1, 2, 3]);
      const built = runtimeArtifacts({
        version: '24.16.0',
        arch: 'x64',
        node,
        license: new Uint8Array([4]),
        source: {
          url: 'https://nodejs.org/dist/v24.16.0/win-x64/node.exe',
          size: node.length,
          sha256: createHash('sha256').update(node).digest('hex'),
        },
      });
      const base = `https://cnb.cool/${REPO}/-/releases/download/${built.tag}`;
      const manifest = built.assets.find((asset) => asset.name === 'runtime.json');
      if (!manifest) throw new Error('缺少运行时清单');
      const runtime = new Map(
        built.assets
          .filter((asset) => asset.name !== missing)
          .map((asset) => [`${base}/${asset.name}`, asset.bytes]),
      );
      mocks.verify.mockResolvedValueOnce({
        version: '0.1.0',
        tag: 'v0.1.0',
        serial: 1,
        manifest: MANIFEST,
        notes: {},
        assets: ASSETS,
        runtime: {
          url: `${base}/runtime.json`,
          size: manifest.bytes.length,
          sha256: createHash('sha256').update(manifest.bytes).digest('hex'),
        },
      });
      const { events } = network({ runtime });
      if (missing) {
        await expect(command()).rejects.toThrow('公开运行时');
        expect(mocks.write).not.toHaveBeenCalled();
        expect(mocks.git).not.toHaveBeenCalled();
      } else {
        await expect(command()).resolves.toBeUndefined();
        const written = events.findIndex((event) => event.endsWith('manifest.json'));
        expect(written).toBeGreaterThan(-1);
        expect(
          events.slice(0, written).filter((event) => event.startsWith('runtime-download:')),
        ).toEqual([
          'runtime-download:runtime.json',
          'runtime-download:node.part000',
          'runtime-download:LICENSE',
        ]);
      }
    },
  );
  it.each(['ncm', 'lxserver', null])(
    '组件附件 %s 取不到时不推进根清单，两个组件都对上才发布',
    async (missing) => {
      const base = `https://cnb.cool/${REPO}/-/releases/download`;
      const zips = new Map([
        ['ncm', new Uint8Array([1])],
        ['lxserver', new Uint8Array([2])],
      ]);
      const components = Object.fromEntries(
        [...zips].map(([name, bytes]) => [
          name,
          {
            version: '1.0.0',
            url: `${base}/${name}-1.0.0/${name}-1.0.0.zip`,
            size: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            unpackedSize: 1,
            licenses: ['MIT'],
          },
        ]),
      );
      mocks.verify.mockResolvedValueOnce({
        version: '0.1.0',
        tag: 'v0.1.0',
        serial: 1,
        manifest: MANIFEST,
        notes: {},
        assets: ASSETS,
        components,
      });
      const { events } = network({
        components: new Map(
          [...zips]
            .filter(([name]) => name !== missing)
            .map(([name, bytes]) => [`${base}/${name}-1.0.0/${name}-1.0.0.zip`, bytes]),
        ),
      });
      if (missing) {
        await expect(command()).rejects.toThrow(
          `公开的组件附件不可用或校验失败：${base}/${missing}-`,
        );
        expect(mocks.write).not.toHaveBeenCalled();
        expect(mocks.git).not.toHaveBeenCalled();
      } else {
        await expect(command()).resolves.toBeUndefined();
        const written = events.findIndex((event) => event.endsWith('manifest.json'));
        expect(written).toBeGreaterThan(-1);
        expect(
          events.slice(0, written).filter((event) => event.startsWith('component-download:')),
        ).toEqual(['component-download:ncm-1.0.0.zip', 'component-download:lxserver-1.0.0.zip']);
      }
    },
  );
  it('探测只创建独立预发布与附件，空仓库只推说明和许可，不读取或写入根清单', async () => {
    mocks.args.push('--probe', PROBE_TAG);
    const { calls, events } = network();
    await expect(command()).resolves.toBeUndefined();
    expect(
      calls.find((call) => call.url.endsWith('/-/releases') && call.method === 'POST')?.body,
    ).toMatchObject({ tag_name: PROBE_TAG, prerelease: true, make_latest: 'false' });
    expect(calls.some((call) => call.url === ROOT_URL)).toBe(false);
    expect(
      calls.filter((call) => call.url.includes('/-/releases/download/')).map((call) => call.url),
    ).toEqual(
      ASSETS.map(
        (item) => `https://cnb.cool/${REPO}/-/releases/download/${PROBE_TAG}/${item.name}`,
      ),
    );
    expect(events.filter((event) => event.startsWith('write:'))).toHaveLength(1);
    expect(events.some((event) => event.endsWith('manifest.json'))).toBe(false);
    expect(gitArgs().filter((args) => args[0] === 'push')).toEqual([['push', 'origin', 'main']]);
    expect(gitArgs().filter((args) => args[0] === 'add')).toEqual([
      ['add', 'README.md', 'LICENSE'],
    ]);
  });

  it('仓库已有提交时照样写 README 与许可，内容没变就不提交、不推送', async () => {
    mocks.args.push('--probe', PROBE_TAG);
    mocks.git.mockImplementation((_command: string, args: string[]) => ({
      status: 0,
      stderr: '',
      stdout: args[0] === 'remote' ? REMOTE : args[0] === 'ls-remote' ? REMOTE_MAIN : '',
    }));
    network();
    await expect(command()).resolves.toBeUndefined();
    expect(mocks.write).toHaveBeenCalledWith(expect.stringMatching(/README\.md$/), CNB_README);
    expect(mocks.copy).toHaveBeenCalledTimes(1);
    expect(gitArgs().filter((args) => args.includes('commit'))).toEqual([]);
    expect(gitArgs().filter((args) => args[0] === 'push')).toEqual([]);
  });

  it('仓库已有提交而 README 或许可有变化时，先提交推送再建发行版', async () => {
    mocks.args.push('--probe', PROBE_TAG);
    const { calls } = network();
    let statusReads = 0;
    let releaseBeforePush: boolean | null = null;
    mocks.git.mockImplementation((_command: string, args: string[]) => {
      if (args[0] === 'push')
        releaseBeforePush = calls.some(
          (call) => call.url.endsWith('/-/releases') && call.method === 'POST',
        );
      // 第一次读状态是克隆是否干净，第二次是写入说明之后。
      const changed = args[0] === 'status' && ++statusReads > 1;
      return {
        status: 0,
        stderr: '',
        stdout:
          args[0] === 'remote'
            ? REMOTE
            : args[0] === 'ls-remote'
              ? REMOTE_MAIN
              : changed
                ? 'M  README.md'
                : '',
      };
    });
    await expect(command()).resolves.toBeUndefined();
    expect(gitArgs().filter((args) => args.includes('commit'))).toHaveLength(1);
    expect(gitArgs().filter((args) => args[0] === 'push')).toEqual([['push', 'origin', 'main']]);
    expect(releaseBeforePush).toBe(false);
  });

  it('有旧版本更新不到新版时，在写 CNB 之前停下', async () => {
    const payload = nextRootPayload(FIRST, themeOf('0.2.0', '2.4.0'));
    const verified: object = await mocks.verify();
    mocks.verify.mockResolvedValue({ ...verified, manifest: JSON.stringify({ payload }) });
    const { calls } = network();
    await expect(command()).rejects.toThrow('有旧版本更新不到最新版');
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
    expect(mocks.git).not.toHaveBeenCalled();
  });

  it.each([false, true])('干跑不写文件、不上传、不推送（探测=%s）', async (probe) => {
    mocks.args.push('--dry-run');
    if (probe) mocks.args.push('--probe', PROBE_TAG);
    const { calls } = network();
    await expect(command()).resolves.toBeUndefined();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(gitArgs()).toEqual([['ls-remote', '--heads', REMOTE, 'main']]);
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it.each(['v0.1.0', '', 'probe-../main'])(
    '非法探测标签 %s 在联网和 Git 操作前拒绝',
    async (tag) => {
      mocks.args.push('--probe', tag);
      const { calls } = network();
      await expect(command()).rejects.toThrow('探测标签');
      expect(calls).toEqual([]);
      expect(mocks.git).not.toHaveBeenCalled();
      expect(mocks.verify).not.toHaveBeenCalled();
    },
  );

  it('已有正式发行版占用探测标签时不上传或写入', async () => {
    mocks.args.push('--probe', PROBE_TAG);
    const { calls } = network({ existingStable: true });
    await expect(command()).rejects.toThrow('普通发行版占用');
    expect(mocks.write).not.toHaveBeenCalled();
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it('线上根清单读取失败时停止，不能按首次发布上传', async () => {
    const { calls } = network({ rootStatus: 503 });
    await expect(command()).rejects.toThrow('HTTP 503');
    expect(calls.map((call) => call.url)).toEqual([ROOT_URL]);
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.git).not.toHaveBeenCalled();
  });

  it('正式发布在所有附件匿名核对成功之后才写根清单', async () => {
    const { calls, events } = network();
    await expect(command()).resolves.toBeUndefined();
    const written = events.findIndex((event) => event.endsWith('manifest.json'));
    expect(written).toBeGreaterThan(-1);
    expect(events.slice(0, written).filter((event) => event.startsWith('download:'))).toEqual(
      ASSETS.map((item) => `download:${item.name}`),
    );
    expect(
      calls.find((call) => call.url.endsWith('/-/releases') && call.method === 'POST')?.body,
    ).toMatchObject({ tag_name: 'v0.1.0', prerelease: false, make_latest: 'true' });
    expect(gitArgs().filter((args) => args[0] === 'push')).toHaveLength(2);
  });

  it('每日构建标为预发布，清单推到自己的分支，不读写 main 与正式版清单', async () => {
    mocks.args.push('--nightly');
    const { calls } = network();
    await expect(command()).resolves.toBeUndefined();
    expect(mocks.verify).toHaveBeenCalledWith('artifacts', NIGHTLY_KEYS);
    expect(
      calls.find((call) => call.url.endsWith('/-/releases') && call.method === 'POST')?.body,
    ).toMatchObject({ prerelease: true, make_latest: 'false' });
    expect(calls.some((call) => call.url === ROOT_URL)).toBe(false);
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(gitArgs().filter((args) => args[0] === 'push' || args[0] === 'switch')).toEqual([
      ['switch', '--orphan', 'nightly'],
      ['push', 'origin', 'nightly'],
    ]);
    expect(gitArgs().flat()).not.toContain('main');
  });

  it('组件的每日构建按自己的渠道核对，也只写每日构建的分支', async () => {
    mocks.args.push('--nightly', '--plugin');
    const tag = 'plugin-2.5.0-nightly.2026123101-win-x64';
    mocks.verifyPlugin.mockResolvedValue({ ...(await mocks.verify()), tag });
    const { calls } = network();
    await expect(command()).resolves.toBeUndefined();
    expect(mocks.verifyPlugin).toHaveBeenCalledWith(
      'artifacts',
      expect.objectContaining({ nightly: true }),
    );
    expect(
      calls.find((call) => call.url.endsWith('/-/releases') && call.method === 'POST')?.body,
    ).toMatchObject({ tag_name: tag, prerelease: true });
    expect(gitArgs().filter((args) => args[0] === 'push')).toEqual([['push', 'origin', 'nightly']]);
  });

  it('线上已有每日构建的分支时接着它提交', async () => {
    mocks.args.push('--nightly');
    network();
    mocks.git.mockImplementation((_command: string, args: string[]) => ({
      status: 0,
      stderr: '',
      stdout:
        args[0] === 'remote' ? REMOTE : args[0] === 'ls-remote' ? 'abc\trefs/heads/nightly' : '',
    }));
    await expect(command()).resolves.toBeUndefined();
    expect(gitArgs()).toContainEqual(['checkout', '-B', 'nightly', 'origin/nightly']);
  });

  it('匿名下载失败时保留已传附件，根清单不写也不推', async () => {
    const { calls, events } = network({ downloadStatus: 503 });
    await expect(command()).rejects.toThrow('HTTP 503');
    expect(events.some((event) => event.endsWith('manifest.json'))).toBe(false);
    expect(gitArgs().filter((args) => args[0] === 'push')).toHaveLength(1);
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
  });
});
