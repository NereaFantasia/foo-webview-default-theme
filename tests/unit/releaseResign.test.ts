import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DOWNLOAD_BASE,
  candidateOf,
  downloadUrl,
  releaseManifest,
} from '../../scripts/release/manifests.mjs';
import { publicSpki, signEnvelope } from '../../scripts/release/signing.mjs';
import { zipEntries } from '../../scripts/release/zip.mjs';
import { NIGHTLY_ROOT_URL, ROOT_URL } from '../../src/update/contract.ts';
import type { PublishedKey } from '../../src/update/contract.ts';
import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';

const mocks = vi.hoisted(() => ({
  args: [] as string[],
  keys: [] as PublishedKey[],
  nightlyKeys: [] as PublishedKey[],
  git: vi.fn(),
}));
vi.mock('node:child_process', () => ({ spawnSync: mocks.git }));
vi.mock('node:util', async (original) => {
  const module = await original<typeof import('node:util')>();
  return {
    ...module,
    parseArgs: (options: Parameters<typeof module.parseArgs>[0]) =>
      module.parseArgs({ ...options, args: mocks.args }),
  };
});
// 内置公钥换成测试钥，测试才能签出被脚本接受的根清单
vi.mock('../../src/update/contract.ts', async (original) => ({
  ...(await original<typeof import('../../src/update/contract.ts')>()),
  BUILT_IN_KEYS: mocks.keys,
  NIGHTLY_KEYS: mocks.nightlyKeys,
}));

const REMOTE = 'https://cnb.cool/foo-ui-webview2/default-theme.git';
const PACKAGE_URL = downloadUrl('0.4.1', 'foo-webview-default-theme-0.4.1.zip');
const RELEASE_SHA = 'c'.repeat(64);
const text = (value: string) => new TextEncoder().encode(value);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const pem = () =>
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();
const ROOT_PEM = pem();
mocks.keys.push({ keyId: '2026a', spki: publicSpki(ROOT_PEM) });
const NIGHTLY_PEM = pem();
mocks.nightlyKeys.push({ keyId: 'n1', spki: publicSpki(NIGHTLY_PEM) });

const input = (version: string) => ({
  version,
  upgradeFrom: '>=0.1.0',
  plugin: '2.2.0',
  loader: 1,
  notes: {},
  zip: { size: 1, sha256: 'a'.repeat(64) },
});
const PAYLOAD = JSON.stringify({
  format: 1,
  serial: 10,
  minUpdater: 1,
  channels: {
    stable: [
      candidateOf(releaseManifest(input('0.4.1')), RELEASE_SHA),
      candidateOf(releaseManifest(input('0.4.0')), 'd'.repeat(64)),
    ],
  },
  changelog: { url: downloadUrl('0.4.1', 'changelog.json'), size: 10, sha256: 'e'.repeat(64) },
});
const sign = (payload: string, privateKeyPem = ROOT_PEM) =>
  signEnvelope(payload, [{ keyId: '2026a', privateKeyPem }]);

/** 0.4.1 的首装包：版本指针与安装标记指向它，标记记着发行清单的哈希 */
function firstInstall(releaseSha256 = RELEASE_SHA) {
  const index = text('<!doctype html>');
  const pointer = { schema: 1, frontend: { version: { v: '0.4.1', dir: '0.4.1' } } };
  const installed = {
    schema: 1,
    version: '0.4.1',
    releaseSha256,
    files: { 'index.html': sha256(index) },
  };
  return new Uint8Array(
    zipEntries([
      { path: 'index.html', bytes: text('引导页') },
      { path: 'current.json', bytes: text(JSON.stringify(pointer)) },
      { path: 'fe/0.4.1/index.html', bytes: index },
      { path: 'fe/0.4.1/installed.json', bytes: text(JSON.stringify(installed)) },
    ]),
  );
}

let work = '';
let out = '';
let checkout = '';
let served = { root: '', package: new Uint8Array() };
let calls: string[] = [];

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), 'resign-'));
  out = join(work, 'out');
  checkout = join(work, 'cnb');
  mkdirSync(join(checkout, '.git'), { recursive: true });
  writeFileSync(join(work, 'root.pem'), ROOT_PEM);
  writeFileSync(join(work, 'stranger.pem'), pem());
  served = { root: await sign(PAYLOAD), package: firstInstall() };
  calls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? 'GET'} ${url}`);
    if (url === ROOT_URL) return new Response(served.root);
    if (url === PACKAGE_URL) return new Response(served.package);
    return new Response(null, { status: 404 });
  });
  mocks.git.mockReset();
  mocks.git.mockImplementation((_command: string, args: string[]) => {
    if (args[0] === 'push') served.root = readFileSync(join(checkout, 'manifest.json'), 'utf8');
    return {
      status: 0,
      stderr: '',
      stdout: args[0] === 'remote' ? REMOTE : args[0] === 'ls-remote' ? 'abc\trefs/heads/main' : '',
    };
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function runWith(...args: string[]) {
  mocks.args = args;
  vi.resetModules();
  await import('../../scripts/release/resign-root.mjs');
}
const run = (...args: string[]) => runWith('--version', '0.4.1', ...args);
const prepare = (key = 'root.pem') => run('--key', `2026a=${join(work, key)}`, '--out', out);
const push = (...args: string[]) => run('--dir', out, '--checkout', checkout, ...args);
function gitArgs(): string[][] {
  return mocks.git.mock.calls.map((call) => call[1]);
}

describe('只重签根清单', () => {
  it('准备：只给 0.4.1 加上与首装包一致的 package，序号加一，客户端能接在线上清单之后', async () => {
    const live = served.root;
    await prepare();
    expect(readFileSync(join(out, 'previous.json'), 'utf8')).toBe(live);
    const manifest = readFileSync(join(out, 'manifest.json'), 'utf8');
    const before = await acceptRoot(INITIAL_TRUST, live, mocks.keys);
    if (before.kind !== 'accepted') throw new Error('线上根清单没有被接受');
    expect(await acceptRoot(before.state, manifest, mocks.keys)).toMatchObject({
      kind: 'accepted',
      payload: { serial: 11, stable: before.payload.stable },
    });
    const stable = JSON.parse(JSON.parse(manifest).payload).channels.stable;
    expect(stable[0].package).toEqual({
      url: PACKAGE_URL,
      size: served.package.length,
      sha256: sha256(served.package),
    });
    expect(stable[1]).not.toHaveProperty('package');
    expect(calls).toEqual([`GET ${ROOT_URL}`, `GET ${PACKAGE_URL}`]);
  });

  it('签名钥不是内置的、线上清单验不过或首装包不属于这个候选时，不写任何产物', async () => {
    await expect(prepare('stranger.pem')).rejects.toThrow('不是主题内置的公钥');
    expect(calls).toEqual([]);
    served.root = await sign(PAYLOAD, readFileSync(join(work, 'stranger.pem'), 'utf8'));
    await expect(prepare()).rejects.toThrow('线上根清单没有通过验签');
    expect(calls).toEqual([`GET ${ROOT_URL}`]);
    served = { root: await sign(PAYLOAD), package: firstInstall('f'.repeat(64)) };
    await expect(prepare()).rejects.toThrow('缺少发行身份');
    expect(existsSync(out)).toBe(false);
  });

  it('推送干跑只做核对与只读查询，不动本地克隆', async () => {
    await prepare();
    mocks.git.mockClear();
    calls = [];
    await push('--dry-run');
    expect(gitArgs()).toEqual([['ls-remote', '--heads', REMOTE, 'main']]);
    expect(calls).toEqual([`GET ${ROOT_URL}`, `GET ${PACKAGE_URL}`]);
    expect(existsSync(join(checkout, 'manifest.json'))).toBe(false);
  });

  it('线上根清单在准备之后换过时不推', async () => {
    await prepare();
    vi.stubEnv('CNB_TOKEN', 'local-test-token');
    // 同一份 payload 重签一次，序号不变而字节不同
    served.root = await sign(PAYLOAD);
    await expect(push()).rejects.toThrow('已不是准备时的底稿');
    served.root = readFileSync(join(out, 'manifest.json'), 'utf8');
    await expect(push()).rejects.toThrow('序号应为线上 11 加一');
    expect(mocks.git).not.toHaveBeenCalled();
  });

  it('正式推送原样发布准备好的根清单，线上读到同样的字节才结束', async () => {
    await prepare();
    vi.stubEnv('CNB_TOKEN', 'local-test-token');
    await push();
    const manifest = readFileSync(join(out, 'manifest.json'), 'utf8');
    expect(readFileSync(join(checkout, 'manifest.json'), 'utf8')).toBe(manifest);
    expect(served.root).toBe(manifest);
    expect(gitArgs().filter((args) => args[0] === 'add' || args[0] === 'push')).toEqual([
      ['add', 'manifest.json'],
      ['push', 'origin', 'main'],
    ]);
  });
});

describe('更新模块目录', () => {
  const MODULE = text('来源包');
  const url = `${DOWNLOAD_BASE}/qq-0.1.1/qq-0.1.1.zip`;
  const descriptor = {
    format: 1,
    name: 'qq',
    version: '0.1.1',
    protocol: 1,
    platforms: ['tx'],
    url,
    size: MODULE.length,
    sha256: sha256(MODULE),
    unpackedSize: 20,
    licenses: ['MIT'],
  };
  const prepareModule = () => {
    writeFileSync(join(work, 'qq.json'), JSON.stringify(descriptor));
    const key = `2026a=${join(work, 'root.pem')}`;
    return runWith('--package', join(work, 'qq.json'), '--key', key, '--out', out);
  };
  const pushModule = () => runWith('--dir', out, '--checkout', checkout);
  let published: Uint8Array<ArrayBuffer> | null = null;
  beforeEach(() => {
    published = MODULE;
    const serve = globalThis.fetch;
    vi.stubGlobal('fetch', async (target: string, init?: RequestInit) =>
      target === url
        ? new Response(published, { status: published ? 200 : 404 })
        : serve(target, init),
    );
    vi.stubEnv('CNB_TOKEN', 'local-test-token');
  });

  it('附件公开后才准备；推送的根清单只多出这个模块，主题候选不变', async () => {
    published = null;
    await expect(prepareModule()).rejects.toThrow('组件附件不可用');
    expect(existsSync(out)).toBe(false);
    published = MODULE;
    await prepareModule();
    await pushModule();
    const payload = JSON.parse(JSON.parse(served.root).payload);
    expect(payload).toEqual({ ...JSON.parse(PAYLOAD), serial: 11, modules: [descriptor] });
  });

  it('准备之后附件取不到或被换掉时不推', async () => {
    await prepareModule();
    published = text('别的内容');
    // 匿名核对隔几秒重试一次，等的时间略过
    vi.stubGlobal('setTimeout', (retry: () => void) => queueMicrotask(retry));
    await expect(pushModule()).rejects.toThrow('匿名下载的 qq-0.1.1 与根清单不符');
    expect(gitArgs().some((args) => args[0] === 'push')).toBe(false);
  });

  it('准备时改首装包与改模块目录只能选一种', async () => {
    await expect(runWith('--out', out)).rejects.toThrow('要给一种');
    await expect(run('--package', 'qq.json', '--out', out)).rejects.toThrow('要给一种');
  });
});

describe('撤回版本与吊销公钥', () => {
  const key = () => ['--key', `2026a=${join(work, 'root.pem')}`];
  const NIGHTLY = '0.4.2026123001';
  const nightlyPayload = JSON.stringify({
    format: 1,
    serial: 3,
    minUpdater: 1,
    channels: { stable: [candidateOf(releaseManifest(input(NIGHTLY)), RELEASE_SHA)] },
  });

  it('正式版的清单撤回一版并吊销每日构建的公钥，推送后其余内容不变', async () => {
    vi.stubEnv('CNB_TOKEN', 'local-test-token');
    await runWith('--revoke', '0.4.1', '--revoke-key', 'n1', ...key(), '--out', out);
    await runWith('--dir', out, '--checkout', checkout);
    expect(JSON.parse(JSON.parse(served.root).payload)).toEqual({
      ...JSON.parse(PAYLOAD),
      serial: 11,
      revoked: ['0.4.1'],
      revokedKeys: ['n1'],
    });
  });

  it('写错的公钥名、会让清单自己失信的吊销都不写产物', async () => {
    await expect(runWith('--revoke-key', 'n2', ...key(), '--out', out)).rejects.toThrow('没有名为');
    await expect(runWith('--revoke-key', '2026a', ...key(), '--out', out)).rejects.toThrow(
      '没有被客户端接受',
    );
    expect(existsSync(out)).toBe(false);
  });

  it('每日构建的清单用它自己的钥与分支撤回，不碰正式版；不能在这里吊销公钥', async () => {
    writeFileSync(join(work, 'nightly.pem'), NIGHTLY_PEM);
    const nightlyKey = ['--key', `n1=${join(work, 'nightly.pem')}`];
    let live = await signEnvelope(nightlyPayload, [{ keyId: 'n1', privateKeyPem: NIGHTLY_PEM }]);
    vi.stubGlobal('fetch', async (url: string) => {
      if (url !== NIGHTLY_ROOT_URL) throw new Error(`没有预期这次请求：${url}`);
      return new Response(live);
    });
    mocks.git.mockImplementation((_command: string, args: string[]) => {
      if (args[0] === 'push') live = readFileSync(join(checkout, 'manifest.json'), 'utf8');
      return { status: 0, stderr: '', stdout: args[0] === 'remote' ? REMOTE : 'abc' };
    });
    // 本地克隆没有未提交的改动
    const answer = mocks.git.getMockImplementation();
    mocks.git.mockImplementation((command: string, args: string[]) =>
      args[0] === 'status' ? { status: 0, stderr: '', stdout: '' } : answer?.(command, args),
    );
    vi.stubEnv('CNB_TOKEN', 'local-test-token');
    await expect(
      runWith('--nightly', '--revoke-key', 'n1', ...nightlyKey, '--out', out),
    ).rejects.toThrow('只能撤回版本');
    await runWith('--nightly', '--revoke', NIGHTLY, ...nightlyKey, '--out', out);
    await runWith('--nightly', '--dir', out, '--checkout', checkout);
    expect(JSON.parse(JSON.parse(live).payload)).toMatchObject({ serial: 4, revoked: [NIGHTLY] });
    expect(gitArgs()).toContainEqual(['checkout', '-B', 'nightly', 'origin/nightly']);
    expect(gitArgs().filter((args) => args[0] === 'push')).toEqual([['push', 'origin', 'nightly']]);
  });
});
