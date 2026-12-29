// 只重签根清单，不重新构建，也不上传附件。两种改动各用一个选项：
//   --version <版本>：给已发布版本的主题候选补上首装包 package
//   --package <包名>.json（可给多次）：更新在线音乐模块目录，附件要先用 publish-component.mjs 发布
//
// 用法：
//   准备：node scripts/release/resign-root.mjs <改动> --key <keyId>=<私钥路径> --out <新目录>
//   推送：node scripts/release/resign-root.mjs [--version <版本>] --dir <准备时的目录>
//           --checkout <CNB 仓库的本地克隆目录> [--dry-run]
// 准备只读线上内容，写出 previous.json（当时的线上根清单）与 manifest.json（重签的根清单）
// 推送原样发布准备好的 manifest.json。令牌从环境变量 CNB_TOKEN 读；--dry-run 只做核对与只读查询

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { BUILT_IN_KEYS, ROOT_URL } from '../../src/update/contract.ts';
import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';
import { readZip } from '../../src/update/zipArchive.ts';
import { firstInstallIdentity } from './artifacts.mjs';
import { readComponentPackage } from '../../backend/music/componentInstall.ts';
import {
  REMOTE,
  checkLiveSerial,
  cnbGit,
  confirmPublic,
  downloadPublic,
  pushRoot,
  syncCheckout,
} from './cnb.mjs';
import { verifyPublishedComponent } from './component-artifacts.mjs';
import {
  downloadUrl,
  nextModulesPayload,
  nextPackagePayload,
  packageFile,
  packageName,
} from './manifests.mjs';
import { checkVectors, readSigners, signEnvelope } from './signing.mjs';

const { values } = parseArgs({
  options: {
    version: { type: 'string' },
    package: { type: 'string', multiple: true },
    key: { type: 'string', multiple: true },
    out: { type: 'string' },
    dir: { type: 'string' },
    checkout: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});
const version = values.version ?? '';
if (values.out && Boolean(version) === Boolean(values.package?.length))
  throw new Error('准备时 --version 与 --package 要给一种');

/**
 * 从新旧 payload 认出这次的改动：照它重算的 payload、要核对的附件与提交说明。没有改动时抛错
 * @param {string} previous @param {string} payload
 * @returns {{ expected: string, title: string,
 *   files: { name: string, url: string, size: number, sha256: string }[] }}
 */
function changeOf(previous, payload) {
  if (version) {
    const file = JSON.parse(payload).channels.stable.find(
      (/** @type {{ version?: unknown }} */ item) => item.version === version,
    )?.package;
    if (!file) throw new Error(`重签的根清单没有 ${version} 的 package`);
    return {
      expected: nextPackagePayload(previous, version, file),
      title: `v${version} 补首装包`,
      files: [{ ...file, name: packageName(version) }],
    };
  }
  const list = (/** @type {string} */ text) => /** @type {any[]} */ (JSON.parse(text).modules ?? []);
  const held = new Set(list(previous).map((item) => JSON.stringify(item)));
  const added = list(payload).filter((item) => !held.has(JSON.stringify(item)));
  if (!added.length) throw new Error('重签的根清单没有改动模块目录');
  const names = added.map((item) => `${item.name}-${item.version}`);
  return {
    expected: nextModulesPayload(previous, added),
    title: `模块目录 ${names.join('、')}`,
    files: added.map(({ url, size, sha256 }, at) => ({ name: names[at] ?? '', url, size, sha256 })),
  };
}

/**
 * 核对新旧两份根清单：两份都通过内置公钥验签，客户端接受旧清单之后仍接受新清单，
 * 新 payload 与照这次的改动从旧 payload 重算的结果逐字一致
 * @param {string} previous @param {string} manifest
 */
async function checkPair(previous, manifest) {
  const before = await acceptRoot(INITIAL_TRUST, previous, BUILT_IN_KEYS);
  if (before.kind !== 'accepted') throw new Error(`上一份根清单没有通过验签：${before.kind}`);
  const after = await acceptRoot(before.state, manifest, BUILT_IN_KEYS);
  if (after.kind !== 'accepted') throw new Error(`重签的根清单没有被客户端接受：${after.kind}`);
  /** @type {string} */
  const payload = JSON.parse(manifest).payload;
  const change = changeOf(JSON.parse(previous).payload, payload);
  if (change.expected !== payload) throw new Error('重签的根清单除这次的改动外还有别的改动');
  return { serial: after.payload.serial, title: change.title, files: change.files };
}

if (values.out) {
  const out = values.out;
  if (!values.key?.length) throw new Error('准备时需要至少一个 --key');
  if (existsSync(out)) throw new Error(`${out} 已存在，换一个目录`);
  await checkVectors();
  const signers = readSigners(values.key);
  const liveBytes = await downloadPublic(ROOT_URL);
  if (!liveBytes) throw new Error('线上还没有根清单');
  const previous = new TextDecoder().decode(liveBytes);
  // 先验过线上清单再签：分发仓库或网络链路被篡改时，不能给篡改过的内容签上根钥
  const live = await acceptRoot(INITIAL_TRUST, previous, BUILT_IN_KEYS);
  if (live.kind !== 'accepted') throw new Error(`线上根清单没有通过验签：${live.kind}`);
  /** @type {string} */
  const payload = JSON.parse(previous).payload;
  let next;
  if (version) {
    const candidate = live.payload.stable.find((item) => item.version === version);
    if (!candidate) throw new Error(`线上根清单里没有 ${version} 的候选`);
    const bytes = await downloadPublic(downloadUrl(version, packageName(version)));
    if (!bytes) throw new Error(`发行版上没有 ${packageName(version)}`);
    const unpacked = await readZip(bytes);
    if (!unpacked.ok) throw new Error(`客户端解不开首装包：${unpacked.problem}`);
    firstInstallIdentity(unpacked.files, version, candidate.releaseSha256);
    next = nextPackagePayload(payload, version, packageFile(version, bytes));
  } else {
    const descriptors = [];
    for (const path of values.package ?? []) {
      const text = readFileSync(path, 'utf8');
      const component = readComponentPackage(text, basename(path, '.json'));
      if (!component) throw new Error(`${path} 不是有效的包描述`);
      await verifyPublishedComponent(component);
      descriptors.push(JSON.parse(text));
    }
    next = nextModulesPayload(payload, descriptors);
  }
  const manifest = await signEnvelope(next, signers);
  const { serial, title } = await checkPair(previous, manifest);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'previous.json'), liveBytes);
  writeFileSync(join(out, 'manifest.json'), manifest);
  console.log(JSON.stringify({ title, serial, out }));
} else if (values.dir && values.checkout) {
  const dryRun = values['dry-run'];
  const token = process.env.CNB_TOKEN ?? '';
  if (!dryRun && !token) throw new Error('缺少环境变量 CNB_TOKEN');
  const step = (/** @type {string} */ message) =>
    console.log(`${dryRun ? '[干跑] ' : ''}${message}`);
  const previous = readFileSync(join(values.dir, 'previous.json'), 'utf8');
  const manifest = readFileSync(join(values.dir, 'manifest.json'), 'utf8');
  const { serial, title, files } = await checkPair(previous, manifest);
  step(`重签的根清单核对通过：序号 ${serial}，${title}`);
  const live = await checkLiveSerial(serial);
  if (!live || new TextDecoder().decode(live) !== previous)
    throw new Error('线上根清单已不是准备时的底稿，要重新准备');
  step(`线上根清单仍是准备时的序号 ${serial - 1}`);
  for (const { name, url, sha256 } of files) {
    if (!(await confirmPublic(url, sha256)))
      throw new Error(`匿名下载的 ${name} 与根清单不符或取不到，根清单不推`);
    step(`${name} 匿名下载核对通过`);
  }
  const git = cnbGit(token);
  if (!git(['ls-remote', '--heads', REMOTE, 'main']))
    throw new Error('CNB 分发仓库的 main 还没有提交');
  if (!dryRun) {
    syncCheckout(git, values.checkout, true);
    await pushRoot(git, values.checkout, manifest, `根清单：${title}，序号 ${serial}`, step);
  }
} else {
  throw new Error('准备要给 --out，推送要给 --dir 与 --checkout');
}
