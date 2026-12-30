import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { candidateOf, downloadUrl, releaseManifest } from '../../scripts/release/manifests.mjs';
import { publicSpki, signEnvelope } from '../../scripts/release/signing.mjs';
import { stableInputs } from '../../scripts/release/stable-inputs.mjs';
import { zipEntries } from '../../scripts/release/zip.mjs';
import { ROOT_URL, type PublishedKey } from '../../src/update/contract.ts';

const mocks = vi.hoisted(() => ({ keys: [] as PublishedKey[] }));
vi.mock('../../src/update/contract.ts', async (original) => ({
  ...(await original<typeof import('../../src/update/contract.ts')>()),
  BUILT_IN_KEYS: mocks.keys,
}));

const PEM = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
mocks.keys.push({ keyId: 'k1', spki: publicSpki(PEM) });
const text = (value: string) => new TextEncoder().encode(value);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const RUNTIME = text('{"runtime":true}');
const descriptor = (name: string, version: string, protocol = 1) => ({
  format: 1,
  name,
  version,
  protocol,
  platforms: ['wy'],
  url: `https://cnb.example.test/${name}-${version}.zip`,
  size: 1,
  sha256: 'b'.repeat(64),
  unpackedSize: 1,
  licenses: ['MIT'],
});

let work = '';
const served = new Map<string, Uint8Array>();
beforeEach(() => {
  work = join(mkdtempSync(join(tmpdir(), 'inputs-')), 'input');
  served.clear();
  vi.stubGlobal('fetch', async (url: string) => {
    const bytes = served.get(url);
    return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
  });
});
afterEach(() => {
  rmSync(join(work, '..'), { recursive: true, force: true });
  vi.unstubAllGlobals();
});

/** 线上有 0.4.0 与 0.5.0 两个正式版，后端包里各带一份来源包描述 */
async function publish(bundled: object[], fields: Record<string, unknown> = {}) {
  const candidates = [];
  for (const version of ['0.4.0', '0.5.0']) {
    const files = version === '0.5.0' ? bundled : [descriptor('ncm', '0.0.1')];
    const zip = new Uint8Array(
      zipEntries(
        files.map((item) => ({
          path: `${String(Reflect.get(item, 'name'))}.json`,
          bytes: text(JSON.stringify(item)),
        })),
      ),
    );
    const backend = {
      format: 1 as const,
      version,
      protocol: 1 as const,
      backend: {
        url: downloadUrl(version, `be-${version}.zip`),
        size: zip.length,
        sha256: sha256(zip),
      },
      runtime: {
        url: 'https://cnb.example.test/runtime.json',
        size: RUNTIME.length,
        sha256: sha256(RUNTIME),
      },
    };
    const release = releaseManifest({
      version,
      upgradeFrom: '>=0.1.0',
      plugin: '2.4.0',
      loader: 1,
      notes: {},
      zip: { size: 1, sha256: 'a'.repeat(64) },
      backend,
    });
    const bytes = text(JSON.stringify(release));
    const candidate = candidateOf(release, sha256(bytes));
    candidates.push(candidate);
    served.set(candidate.release, bytes);
    served.set(backend.backend.url, zip);
    served.set(backend.runtime.url, RUNTIME);
  }
  const payload = { format: 1, serial: 1, minUpdater: 1, channels: { stable: candidates } };
  served.set(
    ROOT_URL,
    text(
      await signEnvelope(JSON.stringify({ ...payload, ...fields }), [
        { keyId: 'k1', privateKeyPem: PEM },
      ]),
    ),
  );
}
const versions = async (nightly?: object[]) =>
  [...(await stableInputs(work, nightly)).packages].map(
    ([name, item]) => `${name} ${item.version}`,
  );

it('取最高正式版的运行时与来源包描述；模块目录里有更新的用那一份', async () => {
  await publish([descriptor('ncm', '1.0.0'), descriptor('qq', '0.2.0')], {
    modules: [
      descriptor('ncm', '1.1.0'),
      descriptor('qq', '0.1.0'),
      descriptor('kugou', '0.1.0', 9),
    ],
  });
  const inputs = await stableInputs(work);
  expect(readFileSync(inputs.runtime)).toEqual(Buffer.from(RUNTIME));
  expect(JSON.parse(inputs.packages.get('ncm')?.text ?? '')).toEqual(descriptor('ncm', '1.1.0'));
  expect(await versions()).toEqual(['ncm 1.1.0', 'qq 0.2.0']);
  // 上一个每日构建发过的包接着用，正式版已有更高的不用
  expect(
    await versions([descriptor('ncm', '1.0.2026123001'), descriptor('qq', '0.2.2026123001')]),
  ).toEqual(['ncm 1.1.0', 'qq 0.2.2026123001']);
});

it('撤回的正式版不用', async () => {
  await publish([descriptor('ncm', '1.0.0')], { revoked: ['0.5.0'] });
  expect(await versions()).toEqual(['ncm 0.0.1']);
});

it('附件与清单不符时停下，不写文件', async () => {
  await publish([descriptor('ncm', '1.0.0')]);
  served.set('https://cnb.example.test/runtime.json', text('{}'));
  await expect(stableInputs(work)).rejects.toThrow('内容与清单不符');
  expect(existsSync(work)).toBe(false);
});
