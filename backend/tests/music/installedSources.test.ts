import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publicSpki, signEnvelope } from '../../../scripts/release/signing.mjs';
import { zipForRelease } from '../../../scripts/release/zip.mjs';
import { INITIAL_TRUST, acceptRoot } from '../../../src/update/rootTrust.ts';
import { COMPONENT_MARKER } from '../../music/componentInstall.ts';
import { startInstalledSources } from '../../music/installedSources.ts';
import type { LoadedSource } from '../../music/sourcePackages.ts';

const PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
const KEYS = [{ keyId: 'test', spki: publicSpki(PRIVATE_KEY) }];
const encode = (text: string) => new TextEncoder().encode(text);

/** 来源对象带上版本，用例据此认出加载的是哪一版；`broken` 的包启动时抛错 */
const entryOf = (version: string, broken: boolean) => `
module.exports.start = async () => {
  ${broken ? "throw new Error('启动失败');" : ''}
  return { version: '${version}', platforms: () => [], search() {}, resolve() {}, async dispose() {} };
};`;

async function published(name: string, version: string, { broken = false, protocol = 1 } = {}) {
  const zip = await zipForRelease([
    { path: 'source.json', bytes: encode(JSON.stringify({ name, version, protocol })) },
    { path: 'index.cjs', bytes: encode(entryOf(version, broken)) },
  ]);
  const url = `https://cnb.example.test/${name}-${version}.zip`;
  served.set(url, zip);
  return {
    format: 1,
    name,
    version,
    protocol,
    platforms: ['tx' as const],
    url,
    size: zip.length,
    sha256: createHash('sha256').update(zip).digest('hex'),
    unpackedSize: zip.length,
    licenses: ['MIT'],
  };
}
type Descriptor = Awaited<ReturnType<typeof published>>;

const served = new Map<string, Uint8Array<ArrayBuffer>>();
let root = '';
let state = '';
let components = '';
let running: { dispose(): void }[] = [];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'theme-sources-'));
  state = join(root, 'state');
  components = join(root, 'components');
  await mkdir(state);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  for (const service of running) service.dispose();
  running = [];
  served.clear();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

/** 启动一次后端的安装部分；`descriptors` 是随后端发布的描述 */
async function start(descriptors: readonly Descriptor[]) {
  const packages: LoadedSource[] = [];
  const fetch = vi.fn(async (url: string | URL | Request) => new Response(served.get(String(url))));
  const service = await startInstalledSources({
    state,
    states: join(state, 'sources'),
    hooks: { invalidate() {}, probe: async () => 200 },
    directories: [],
    bundled: { components, descriptors, fetch, keys: KEYS },
    packages,
  });
  running.push(service);
  return {
    service,
    fetch,
    /** 正在运行的那一版 */
    loaded: () => packages.map(({ name, source }) => `${name} ${Reflect.get(source, 'version')}`),
    entry: (name: string) => service.components().find((item) => item.name === name),
    async install(name: string) {
      service.install(name);
      await vi.waitFor(() => {
        const found = service.components().find((item) => item.name === name);
        const phase = (found?.update ?? found)?.phase;
        if (phase === 'downloading' || phase === 'installing') throw new Error('还在装');
        if (!found?.update && packages.length === 0) throw new Error('还没加载');
      });
    },
  };
}

const signed = (serial: number, modules: unknown) =>
  signEnvelope(
    JSON.stringify({ format: 1, serial, minUpdater: 1, channels: { stable: [] }, modules }),
    [{ keyId: 'test', privateKeyPem: PRIVATE_KEY }],
  );
/** 更新器先接受根清单并存下信任集，页面随后才把原文交给后端 */
async function trusted(text: string): Promise<string> {
  const decision = await acceptRoot(INITIAL_TRUST, text, KEYS);
  if (decision.kind !== 'accepted') throw new Error('根清单未通过');
  await writeFile(
    join(state, 'update-state.json'),
    JSON.stringify({ schema: 1, trust: decision.state, failures: {} }),
  );
  return text;
}
const directory = (name: string, version: string) => join(components, `${name}-${version}`);

describe('线上模块目录', () => {
  it('根清单里新增的模块不升主题也能装，重启后不等联网仍列得出', async () => {
    const backend = await start([await published('ncm', '1.0.0')]);
    expect(backend.entry('qq')).toBeUndefined();
    const catalog = await trusted(await signed(5, [await published('qq', '0.1.0')]));
    await backend.service.accept(catalog);
    expect(backend.entry('qq')).toMatchObject({ phase: 'missing', package: { version: '0.1.0' } });
    await backend.install('qq');
    expect(backend.loaded()).toEqual(['qq 0.1.0']);
    expect(backend.entry('qq')).toMatchObject({ phase: 'installed', installed: '0.1.0' });

    const again = await start([await published('ncm', '1.0.0')]);
    expect(again.loaded()).toEqual(['qq 0.1.0']);
    expect(again.service.components().map((item) => item.name)).toEqual(['ncm', 'qq']);
  });

  it('同名的取版本最高的一项；协议版本不符、平台不认识与格式不对的不收', async () => {
    const backend = await start([await published('ncm', '1.0.0'), await published('qq', '0.3.0')]);
    const catalog = [
      await published('ncm', '1.0.1'),
      await published('ncm', '2.0.0', { protocol: 2 }),
      await published('qq', '0.2.0'),
      { ...(await published('kugou', '0.1.0')), platforms: ['zz'] },
      { name: 'bilibili' },
      null,
    ];
    await backend.service.accept(await trusted(await signed(5, catalog)));
    expect(backend.service.components().map((item) => [item.name, item.package?.version])).toEqual([
      ['ncm', '1.0.1'],
      ['qq', '0.3.0'],
    ]);
  });

  it('签名验不过、序号更旧或还没有信任集时拒收，目录不变', async () => {
    const backend = await start([]);
    const catalog = await signed(5, [await published('qq', '0.1.0')]);
    await expect(backend.service.accept(catalog)).rejects.toMatchObject({
      code: 'invalid-request',
    });
    await trusted(await signed(6, []));
    await expect(backend.service.accept(catalog)).rejects.toMatchObject({
      code: 'invalid-request',
    });
    await expect(backend.service.accept('{}')).rejects.toMatchObject({ code: 'invalid-request' });
    expect(backend.service.components()).toEqual([]);
    expect(existsSync(join(state, 'music-modules.v1.json'))).toBe(false);
  });

  it('存下的目录损坏或读不出时只用随后端发布的描述，不改写它', async () => {
    const file = join(state, 'music-modules.v1.json');
    await writeFile(file, '{"schema":1,"modules":[');
    const corrupt = await start([await published('ncm', '1.0.0')]);
    expect(corrupt.service.components().map((item) => item.name)).toEqual(['ncm']);
    expect(await readFile(file, 'utf8')).toBe('{"schema":1,"modules":[');
    // 同名目录占着，读取报的不是文件不存在
    await rm(file);
    await mkdir(file);
    const unreadable = await start([await published('ncm', '1.0.0')]);
    expect(unreadable.service.components().map((item) => item.name)).toEqual(['ncm']);
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});

describe('更新已装的模块', () => {
  it('新版本装在旁边，正在用的不换；重启后换上并删掉旧目录', async () => {
    const old = await published('qq', '0.1.0');
    const backend = await start([old]);
    await backend.install('qq');
    await backend.service.accept(await trusted(await signed(5, [await published('qq', '0.1.1')])));
    expect(backend.entry('qq')).toMatchObject({
      phase: 'installed',
      installed: '0.1.0',
      update: { phase: 'missing', package: { version: '0.1.1' } },
    });
    await backend.install('qq');
    expect(backend.entry('qq')).toMatchObject({
      installed: '0.1.0',
      update: { phase: 'installed' },
    });
    expect(backend.loaded()).toEqual(['qq 0.1.0']);

    const again = await start([old]);
    expect(again.loaded()).toEqual(['qq 0.1.1']);
    expect(again.entry('qq')).toMatchObject({ installed: '0.1.1', update: null });
    await vi.waitFor(() => expect(existsSync(directory('qq', '0.1.0'))).toBe(false));
  });

  it('描述比已装的旧时照用已装的，也不下载旧版本', async () => {
    const backend = await start([await published('qq', '0.1.1')]);
    await backend.install('qq');
    const again = await start([await published('qq', '0.1.0')]);
    expect(again.loaded()).toEqual(['qq 0.1.1']);
    expect(again.entry('qq')).toMatchObject({ installed: '0.1.1', update: null });
    again.service.install('qq');
    expect(again.fetch).not.toHaveBeenCalled();
  });

  it('新版本加载不了时退回旧版本并写明；重试会重新下载', async () => {
    const backend = await start([await published('qq', '0.1.0')]);
    await backend.install('qq');
    const broken = await published('qq', '0.1.1', { broken: true });
    await (await start([broken])).install('qq');

    const again = await start([broken]);
    expect(again.loaded()).toEqual(['qq 0.1.0']);
    expect(again.entry('qq')).toMatchObject({
      installed: '0.1.0',
      update: { phase: 'installed', failure: 'load', package: { version: '0.1.1' } },
    });
    expect(existsSync(directory('qq', '0.1.0'))).toBe(true);
    await again.install('qq');
    expect(again.fetch).toHaveBeenCalledTimes(1);
    expect(again.entry('qq')).toMatchObject({ update: { phase: 'installed', failure: null } });
  });

  it('唯一的版本缺了文件时按没装列出并写明原因，重试重新下载后可用', async () => {
    const only = await published('qq', '0.1.0');
    const installed = directory('qq', '0.1.0');
    await mkdir(installed, { recursive: true });
    await writeFile(join(installed, COMPONENT_MARKER), '{}');
    await writeFile(
      join(installed, 'source.json'),
      JSON.stringify({ name: 'qq', version: '0.1.0', protocol: 1 }),
    );

    const backend = await start([only]);
    expect(backend.entry('qq')).toMatchObject({
      phase: 'missing',
      failure: 'load',
      installed: null,
    });
    expect(backend.fetch).not.toHaveBeenCalled();
    await backend.install('qq');
    expect(backend.loaded()).toEqual(['qq 0.1.0']);
    expect(backend.entry('qq')).toMatchObject({
      phase: 'installed',
      failure: null,
      installed: '0.1.0',
    });
  });

  it('新包加载不了时留着旧组件，重启不重新下载；卸载后回到没装', async () => {
    const legacy = directory('ncm', '4.41.1');
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, COMPONENT_MARKER), '{}');
    const broken = await published('ncm', '1.0.0', { broken: true });
    const failed = { phase: 'missing', failure: 'load', installed: null };
    const backend = await start([broken]);
    await vi.waitFor(() => expect(backend.entry('ncm')).toMatchObject(failed));
    expect(existsSync(legacy)).toBe(true);

    const again = await start([broken]);
    expect(again.entry('ncm')).toMatchObject(failed);
    expect(again.fetch).not.toHaveBeenCalled();
    await again.service.installer('ncm')?.remove();
    expect(again.entry('ncm')).toMatchObject({ phase: 'missing', failure: null });
  });

  it('卸载删掉所有版本；目录里已没有这个模块时也能卸载', async () => {
    await (await start([await published('qq', '0.1.0')])).install('qq');
    await (await start([await published('qq', '0.1.1')])).install('qq');
    await rm(join(directory('qq', '0.1.0'), COMPONENT_MARKER));
    const orphan = await start([]);
    expect(orphan.loaded()).toEqual(['qq 0.1.1']);
    await orphan.service.installer('qq')?.remove();
    expect(existsSync(directory('qq', '0.1.1'))).toBe(false);
    expect(orphan.service.installer('qq')).toBeNull();
    expect(orphan.service.installer('ncm')).toBeNull();
  });
});
