import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  candidateOf,
  downloadUrl,
  mergedModules,
  nextModulesPayload,
  nextPackagePayload,
  nextRevokedPayload,
  nextRootPayload,
  packageFile,
  releaseManifest,
} from '../../scripts/release/manifests.mjs';
import { publishedKey, rootSigner, signRoot } from '../fixtures/rootSigning.ts';
import { readRelease, readRootPayload } from '../../src/update/contract.ts';
import { selectRelease } from '../../src/update/releaseSelection.ts';
import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';

const SHA = 'a'.repeat(64);
const input = (version: string) => ({
  version,
  upgradeFrom: '>=0.1.0',
  plugin: '2.0.0',
  loader: 1,
  notes: { 'zh-CN': '说明' },
  zip: { size: 100, sha256: SHA },
});
const temporary: string[] = [];
afterEach(() => {
  for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('发行清单与根清单', () => {
  it('发行清单与候选被客户端读懂，三项要求两边一致', () => {
    const release = releaseManifest(input('0.2.0'));
    expect(release.components.frontend.url).toBe(
      'https://cnb.cool/foo-ui-webview2/default-theme/-/releases/download/v0.2.0/fe-0.2.0.zip',
    );
    expect(release.requires).toEqual({ foo_ui_webview2: '>=2.0.0' });
    const candidate = candidateOf(release, SHA);
    expect(candidate.release).toMatch(/\/v0\.2\.0\/release\.json$/);
    expect(readRelease(JSON.stringify(release), { ...candidate, stone: false })).not.toBeNull();
    expect(candidateOf(release, SHA, true)).toMatchObject({ stone: true });
  });

  it('第一份根清单从序号 1 开始；之后序号加一，同版本候选换掉，其余字段保留', () => {
    const first = nextRootPayload(null, candidateOf(releaseManifest(input('0.1.0')), SHA));
    expect(JSON.parse(first)).toMatchObject({ format: 1, serial: 1, minUpdater: 1 });
    const previous = JSON.stringify({
      ...JSON.parse(first),
      revoked: ['0.0.9'],
      keys: [{ keyId: 'k2', spki: 'AAAA' }],
      later: true,
    });
    const next = JSON.parse(
      nextRootPayload(previous, candidateOf(releaseManifest(input('0.1.0')), 'b'.repeat(64))),
    );
    expect(next).toMatchObject({ serial: 2, revoked: ['0.0.9'], later: true });
    expect(next.channels.stable).toHaveLength(1);
    expect(next.channels.stable[0].releaseSha256).toBe('b'.repeat(64));
    expect(() => nextRootPayload('{"format":2}', {})).toThrow('读不懂');
  });

  it('限定候选数时只留最新的几个', () => {
    const versions = Array.from({ length: 5 }, (_, index) => `0.5.202612300${index + 1}`);
    let payload: string | null = null;
    for (const version of versions)
      payload = nextRootPayload(
        payload,
        candidateOf(releaseManifest(input(version)), SHA),
        null,
        3,
      );
    const reading = readRootPayload(payload ?? '');
    expect(reading.kind === 'ok' && reading.payload.stable.map((item) => item.version)).toEqual(
      versions.slice(2).reverse(),
    );
  });

  it('撤回版本与吊销公钥只改对应的两项和序号，并累计保留；没有的版本与重复撤回都拒绝', () => {
    const base = nextRootPayload(null, candidateOf(releaseManifest(input('0.2.0')), SHA));
    const both = nextRootPayload(base, candidateOf(releaseManifest(input('0.3.0')), SHA));
    const once = nextRevokedPayload(both, ['0.3.0'], []);
    expect(JSON.parse(once)).toEqual({ ...JSON.parse(both), serial: 3, revoked: ['0.3.0'] });
    const twice = nextRevokedPayload(once, ['0.2.0'], ['n1']);
    expect(JSON.parse(twice)).toEqual({
      ...JSON.parse(both),
      serial: 4,
      revoked: ['0.3.0', '0.2.0'],
      revokedKeys: ['n1'],
    });
    expect(() => nextRevokedPayload(both, ['0.9.0'], [])).toThrow('没有 0.9.0 的候选');
    expect(() => nextRevokedPayload(once, ['0.3.0'], [])).toThrow('已经撤回');
    expect(() => nextRevokedPayload(twice, [], ['n1'])).toThrow('已经撤回');
  });

  it('给了模块目录就整份换掉，不给时沿用上一份', () => {
    const module = { name: 'qq', version: '0.1.2026123001' };
    const first = nextRootPayload(
      null,
      candidateOf(releaseManifest(input('0.1.0')), SHA),
      null,
      15,
      [module],
    );
    expect(JSON.parse(first)).toMatchObject({ modules: [module] });
    const kept = nextRootPayload(first, candidateOf(releaseManifest(input('0.1.1')), SHA));
    expect(JSON.parse(kept)).toMatchObject({ serial: 2, modules: [module] });
    const cleared = nextRootPayload(
      kept,
      candidateOf(releaseManifest(input('0.1.2')), SHA),
      null,
      15,
      [],
    );
    expect(JSON.parse(cleared)).toMatchObject({ serial: 3, modules: [] });
  });

  it('根清单的更新日志换成这一版的附件，不给时去掉上一份留下的', () => {
    const file = (version: string, sha256: string) => ({
      url: downloadUrl(version, 'changelog.json'),
      size: 10,
      sha256,
    });
    const first = nextRootPayload(
      null,
      candidateOf(releaseManifest(input('0.1.0')), SHA),
      file('0.1.0', SHA),
    );
    expect(readRootPayload(first)).toMatchObject({
      kind: 'ok',
      payload: { changelog: file('0.1.0', SHA) },
    });
    const second = candidateOf(releaseManifest(input('0.2.0')), SHA);
    const replaced = JSON.parse(nextRootPayload(first, second, file('0.2.0', 'b'.repeat(64))));
    expect(replaced.changelog).toEqual(file('0.2.0', 'b'.repeat(64)));
    expect(JSON.parse(nextRootPayload(first, second))).not.toHaveProperty('changelog');
  });

  it('签名后的根清单让 0.1.0 的客户端选中新版本', async () => {
    const signer = await rootSigner('k1');
    const release = releaseManifest(input('0.2.0'));
    const candidate = candidateOf(release, SHA);
    const decision = await acceptRoot(
      INITIAL_TRUST,
      await signRoot(nextRootPayload(null, candidate), [signer]),
      [publishedKey(signer)],
    );
    expect(decision.kind).toBe('accepted');
    if (decision.kind !== 'accepted') return;
    expect(
      selectRelease(decision.payload.stable, {
        current: '0.1.0',
        plugin: '2.0.0',
        loader: 1,
        revoked: [],
        failed: [],
      }),
    ).toMatchObject({ kind: 'install', latest: '0.2.0' });
    expect(readRootPayload(nextRootPayload(null, candidate)).kind).toBe('ok');
  });

  it('签名钥不是主题内置的公钥时发版脚本直接失败，不写任何分发物', () => {
    const work = mkdtempSync(join(tmpdir(), 'release-'));
    temporary.push(work);
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    writeFileSync(join(work, 'key.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const script = fileURLToPath(
      new URL('../../scripts/release/build-release.mjs', import.meta.url),
    );
    const result = spawnSync(
      process.execPath,
      [
        script,
        '--out',
        join(work, 'out'),
        '--key',
        `stranger=${join(work, 'key.pem')}`,
        '--skip-build',
      ],
      { encoding: 'utf8' },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('不是主题内置的公钥');
    expect(existsSync(join(work, 'out'))).toBe(false);
  });

  it('首装包的 package 记地址、字节数与小写哈希；空包不收', () => {
    const bytes = new TextEncoder().encode('首装包');
    expect(packageFile('0.4.1', bytes)).toEqual({
      url: 'https://cnb.cool/foo-ui-webview2/default-theme/-/releases/download/v0.4.1/foo-webview-default-theme-0.4.1.zip',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    expect(() => packageFile('0.4.1', new Uint8Array())).toThrow('64 MiB');
  });
});

describe('给已发布的候选补 package', () => {
  const file = (version: string) => packageFile(version, new TextEncoder().encode(version));
  const live = JSON.stringify({
    format: 1,
    serial: 10,
    minUpdater: 1,
    channels: {
      stable: [
        candidateOf(releaseManifest(input('0.4.1')), SHA),
        candidateOf(releaseManifest(input('0.4.0')), 'b'.repeat(64)),
      ],
    },
    revoked: [],
    changelog: { url: downloadUrl('0.4.1', 'changelog.json'), size: 10, sha256: SHA },
    plugins: [
      {
        version: '2.3.0',
        arch: 'x64',
        url: 'https://cnb.example.test/plugin.json',
        size: 10,
        sha256: SHA,
      },
    ],
  });

  it('只给指定候选加 package、序号加一，主题客户端读到的内容不变', () => {
    const next = nextPackagePayload(live, '0.4.1', file('0.4.1'));
    const before = JSON.parse(live);
    before.serial = 11;
    before.channels.stable[0].package = file('0.4.1');
    expect(next).toBe(JSON.stringify(before));
    const [old, now] = [readRootPayload(live), readRootPayload(next)];
    if (old.kind !== 'ok' || now.kind !== 'ok') throw new Error('根清单读不懂');
    expect({ ...now.payload, serial: 10 }).toEqual(old.payload);
  });

  it('候选不存在、已有 package、地址不是这一版的首装包或底稿不是紧凑 JSON 时拒绝', () => {
    expect(() => nextPackagePayload(live, '0.3.0', file('0.3.0'))).toThrow('没有可用的 0.3.0');
    const filled = nextPackagePayload(live, '0.4.1', file('0.4.1'));
    expect(() => nextPackagePayload(filled, '0.4.1', file('0.4.1'))).toThrow('已经有 package');
    expect(() => nextPackagePayload(live, '0.4.0', file('0.4.1'))).toThrow('地址');
    expect(() =>
      nextPackagePayload(JSON.stringify(JSON.parse(live), null, 2), '0.4.1', file('0.4.1')),
    ).toThrow('紧凑');
  });
});

describe('更新模块目录', () => {
  const module = (name: string, version: string, protocol = 1) => ({
    format: 1,
    name,
    version,
    protocol,
    platforms: ['tx'],
    url: `https://cnb.example.test/${name}-${version}.zip`,
    size: 10,
    sha256: SHA,
    unpackedSize: 20,
    licenses: ['MIT'],
  });
  const live = nextRootPayload(null, candidateOf(releaseManifest(input('0.5.0')), SHA));
  const modulesOf = (payload: string) => JSON.parse(payload).modules;

  it('加进目录或换成新版本，序号加一，其余内容不变；协议版本不同的并存', () => {
    const first = nextModulesPayload(live, [module('qq', '0.1.0'), module('ncm', '1.0.0')]);
    expect(modulesOf(first)).toEqual([module('ncm', '1.0.0'), module('qq', '0.1.0')]);
    expect({ ...JSON.parse(first), serial: 1, modules: undefined }).toEqual(JSON.parse(live));
    const second = nextModulesPayload(first, [module('qq', '0.1.1'), module('ncm', '2.0.0', 2)]);
    expect(JSON.parse(second).serial).toBe(3);
    expect(modulesOf(second)).toEqual([
      module('ncm', '1.0.0'),
      module('ncm', '2.0.0', 2),
      module('qq', '0.1.1'),
    ]);
  });

  it('发布主题时合并模块目录：同一个包留版本高的，协议版本不同的并存', () => {
    const listed = nextModulesPayload(live, [
      module('apple', '0.1.1'),
      module('ncm', '1.0.0'),
      module('qq', '0.2.0'),
    ]);
    const offered = [module('ncm', '1.1.0'), module('ncm', '2.0.0', 2), module('qq', '0.1.0')];
    expect(mergedModules(listed, offered)).toEqual([
      module('apple', '0.1.1'),
      module('ncm', '1.1.0'),
      module('ncm', '2.0.0', 2),
      module('qq', '0.2.0'),
    ]);
    expect(mergedModules(null, [module('qq', '0.1.0')])).toEqual([module('qq', '0.1.0')]);
  });

  it('之后发布主题时目录留着', () => {
    const listed = nextModulesPayload(live, [module('qq', '0.1.0')]);
    const released = nextRootPayload(listed, candidateOf(releaseManifest(input('0.5.1')), SHA));
    expect(modulesOf(released)).toEqual([module('qq', '0.1.0')]);
  });

  it('版本不高于目录里的、描述读不懂时拒绝', () => {
    const listed = nextModulesPayload(live, [module('qq', '0.1.1')]);
    for (const version of ['0.1.1', '0.1.0'])
      expect(() => nextModulesPayload(listed, [module('qq', version)])).toThrow('不高于');
    expect(() => nextModulesPayload(live, [{ name: 'qq' }])).toThrow('读不懂');
  });
});
