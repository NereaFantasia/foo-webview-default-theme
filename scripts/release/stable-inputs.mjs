// 从线上正式版取运行时与来源包的描述，供每日构建沿用同一批附件

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { componentPackage, readComponentPackage } from '../../backend/music/componentInstall.ts';
import { MUSIC_SOURCE_PROTOCOL } from '../../src/server/musicSource.ts';
import { compareVersions } from '../../src/update/contract.ts';
import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';
import { readZip } from '../../src/update/zipArchive.ts';
import { sha256 } from './artifacts.mjs';
import { downloadPublic } from './cnb.mjs';
import { STABLE } from './targets.mjs';

const decode = (/** @type {Uint8Array} */ bytes) => new TextDecoder().decode(bytes);

/** @param {string} url @param {string} expected 清单里记的哈希 */
async function verified(url, expected) {
  const bytes = await downloadPublic(url);
  if (!bytes || sha256(bytes) !== expected) throw new Error(`取不到 ${url}，或内容与清单不符`);
  return bytes;
}

/** @typedef {{ version: string, protocol: number, text: string }} PublishedPackage `text` 是包描述的原文 */

/**
 * 把 `runtime.json` 写进目录，答它的路径与线上各包的描述。来源包以最高正式版后端里登记的为准，
 * 正式版清单的模块目录或 `nightly` 里有更新的就换成那一份
 * @param {string} directory
 * @param {readonly unknown[]} [nightly] 线上每日构建清单里的模块目录
 * @returns {Promise<{ runtime: string, packages: Map<string, PublishedPackage> }>}
 */
export async function stableInputs(directory, nightly = []) {
  const root = await downloadPublic(STABLE.rootUrl);
  if (!root) throw new Error('线上还没有正式版的根清单');
  const live = await acceptRoot(INITIAL_TRUST, decode(root), STABLE.keys);
  if (live.kind !== 'accepted') throw new Error(`线上根清单没有通过验签：${live.kind}`);
  const [latest] = live.payload.stable
    .filter((item) => !live.payload.revoked.includes(item.version))
    .sort((a, b) => compareVersions(b.version, a.version) ?? 0);
  if (!latest) throw new Error('线上根清单里没有可用的正式版');
  const { components } = JSON.parse(decode(await verified(latest.release, latest.releaseSha256)));
  if (!components.runtime || !components.backend)
    throw new Error(`正式版 ${latest.version} 不带本地服务`);
  const runtime = await verified(components.runtime.url, components.runtime.sha256);
  const backend = await readZip(await verified(components.backend.url, components.backend.sha256));
  if (!backend.ok) throw new Error(`正式版 ${latest.version} 的后端包解不开：${backend.problem}`);

  /** @type {Map<string, PublishedPackage>} */
  const packages = new Map();
  for (const file of backend.files) {
    const name = /^([a-z]{2,16})\.json$/.exec(file.path)?.[1];
    const found = name && readComponentPackage(decode(file.bytes), name);
    if (name && found)
      packages.set(name, {
        version: found.version,
        protocol: found.protocol,
        text: decode(file.bytes),
      });
  }
  for (const item of [...live.payload.modules, ...nightly]) {
    const found = componentPackage(item);
    if (!found || found.protocol !== MUSIC_SOURCE_PROTOCOL) continue;
    const held = packages.get(found.name);
    if (
      !held ||
      held.protocol !== MUSIC_SOURCE_PROTOCOL ||
      compareVersions(found.version, held.version) === 1
    )
      packages.set(found.name, {
        version: found.version,
        protocol: found.protocol,
        text: JSON.stringify(item, null, 2) + '\n',
      });
  }

  mkdirSync(directory, { recursive: true });
  const path = join(directory, 'runtime.json');
  writeFileSync(path, runtime);
  return { runtime: path, packages };
}
