// 发行清单与根清单构建逻辑
//
// 契约说明：数据规格严格遵循 src/update/contract.ts；
// 生成后调用客户端解析器双向核验，确保向前兼容

import { createHash } from 'node:crypto';
import { componentPackage } from '../../backend/music/componentInstall.ts';
import {
  compareVersions,
  readRelease,
  readRootPayload,
  releaseFile,
} from '../../src/update/contract.ts';

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 发行附件的地址前缀，与根清单地址同一个仓库。 */
export const DOWNLOAD_BASE = 'https://cnb.cool/foo-ui-webview2/default-theme/-/releases/download';

/** 组件引导页下载首装包的字节上限 */
const PACKAGE_LIMIT = 64 * 1024 * 1024;

/**
 * 首装包的文件名。它的根目录是引导入口与版本指针，可以直接装成模板
 * @param {string} version
 */
export function packageName(version) {
  return `foo-webview-default-theme-${version}.zip`;
}

/**
 * 根清单候选里的 `package`：组件引导页凭它下载首装包，按大小与哈希核对后装成模板
 * @param {string} version @param {Uint8Array} bytes 首装包的字节
 */
export function packageFile(version, bytes) {
  const file = {
    url: downloadUrl(version, packageName(version)),
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  if (!releaseFile(file, PACKAGE_LIMIT))
    throw new Error('首装包为空或超过 64 MiB，组件引导页不会下载');
  return file;
}

/**
 * @typedef {{ version: string, upgradeFrom: string, plugin: string, loader: number,
 *   notes: Record<string, string>, zip: { size: number, sha256: string },
 *   backend?: import('../../src/update/backendManifest.ts').BackendManifest }} ReleaseInput
 */

/** @param {string} version @param {string} file */
export function downloadUrl(version, file) {
  return `${DOWNLOAD_BASE}/v${version}/${file}`;
}

/** @param {ReleaseInput} input */
export function releaseManifest(input) {
  return {
    format: 1,
    version: input.version,
    upgradeFrom: input.upgradeFrom,
    requires: { foo_ui_webview2: `>=${input.plugin}` },
    requiresLoader: input.loader,
    notes: input.notes,
    components: {
      ...(input.backend ? { backend: input.backend.backend, runtime: input.backend.runtime } : {}),
      frontend: {
        url: downloadUrl(input.version, `fe-${input.version}.zip`),
        size: input.zip.size,
        sha256: input.zip.sha256,
      },
    },
  };
}

/**
 * 构造根清单候选版本项；同步依赖版本约束并经客户端规则反解校验
 * @param {ReturnType<typeof releaseManifest>} release
 * @param {string} releaseSha256
 * @param {boolean} [stone]
 */
export function candidateOf(release, releaseSha256, stone = false) {
  const candidate = {
    version: release.version,
    upgradeFrom: release.upgradeFrom,
    requires: release.requires,
    requiresLoader: release.requiresLoader,
    release: downloadUrl(release.version, 'release.json'),
    releaseSha256,
    ...(stone ? { stone: true } : {}),
  };
  const parsed = readRelease(JSON.stringify(release), { ...candidate, stone });
  if (!parsed) throw new Error('客户端读不懂生成的发行清单');
  return candidate;
}

/**
 * 生成递增序号的下一版根清单负载
 *
 * 替换同版本稳定通道候选，保留现有密钥与撤回列表，原子更新日志元数据
 * @param {string | null} previous 上一份根清单的 payload 文本
 * @param {Record<string, unknown>} candidate
 * @param {{ url: string, size: number, sha256: string } | null} [changelog]
 * @param {number} [keep] 最多留几个候选，新的在前
 * @param {readonly unknown[]} [modules] 换掉整份模块目录的包描述；不给时沿用上一份
 */
export function nextRootPayload(
  previous,
  candidate,
  changelog = null,
  keep = Infinity,
  modules,
) {
  /** @type {Record<string, unknown>} */
  let base = { format: 1, serial: 0, minUpdater: 1, channels: { stable: [] } };
  if (previous !== null) {
    const reading = readRootPayload(previous);
    if (reading.kind !== 'ok') throw new Error('上一份根清单读不懂');
    base = JSON.parse(previous);
  }
  const channels = record(base.channels) ? base.channels : {};
  const stable = Array.isArray(channels.stable) ? channels.stable : [];
  const kept = { ...base };
  delete kept.changelog;
  const payload = JSON.stringify({
    ...kept,
    serial: Number(base.serial) + 1,
    channels: {
      ...channels,
      stable: [
        candidate,
        ...stable.filter((item) => !(record(item) && item.version === candidate.version)),
      ].slice(0, keep),
    },
    ...(changelog ? { changelog } : {}),
    ...(modules ? { modules } : {}),
  });
  const reading = readRootPayload(payload);
  if (
    reading.kind !== 'ok' ||
    !reading.payload.stable.some((item) => item.version === candidate.version)
  )
    throw new Error('客户端读不懂生成的根清单');
  if (changelog && reading.payload.changelog?.sha256 !== changelog.sha256)
    throw new Error('客户端读不懂根清单里的更新日志附件');
  return payload;
}

/**
 * 列出两份 JSON 值不同的路径，数组下标也按键处理
 * @param {unknown} a @param {unknown} b @returns {string[]}
 */
function jsonDiff(a, b, path = '') {
  const container = (/** @type {unknown} */ value) => typeof value === 'object' && value !== null;
  if (container(a) && container(b) && Array.isArray(a) === Array.isArray(b)) {
    const left = /** @type {Record<string, unknown>} */ (a);
    const right = /** @type {Record<string, unknown>} */ (b);
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...keys].flatMap((key) =>
      jsonDiff(left[key], right[key], path ? `${path}.${key}` : key),
    );
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [path];
}

/**
 * 打开线上的清单作底稿。底稿须能原样序列化，新旧文本的差别才只来自这次的改动
 * @param {string} previous payload 文本
 */
function openPayload(previous) {
  const reading = readRootPayload(previous);
  if (reading.kind !== 'ok') throw new Error('上一份根清单读不懂');
  /** @type {Record<string, unknown>} */
  const base = JSON.parse(previous);
  if (JSON.stringify(base) !== previous)
    throw new Error('上一份根清单不是紧凑的 JSON 序列化结果');
  return { base, read: reading.payload };
}

/**
 * 撤回版本或吊销公钥，序号加一，其余内容原样保留
 * @param {string} previous 线上根清单的 payload 文本
 * @param {readonly string[]} versions 要撤回的版本，须在候选里
 * @param {readonly string[]} keyIds 要吊销的公钥
 */
export function nextRevokedPayload(previous, versions, keyIds) {
  const { base, read } = openPayload(previous);
  const unknown = versions.find((version) => !read.stable.some((item) => item.version === version));
  if (unknown) throw new Error(`根清单里没有 ${unknown} 的候选`);
  const repeated = [...versions, ...keyIds].find(
    (item) => read.revoked.includes(item) || read.revokedKeys.includes(item),
  );
  if (repeated) throw new Error(`${repeated} 已经撤回`);
  const payload = JSON.stringify({
    ...base,
    serial: read.serial + 1,
    ...(versions.length ? { revoked: [...read.revoked, ...versions] } : {}),
    ...(keyIds.length ? { revokedKeys: [...read.revokedKeys, ...keyIds] } : {}),
  });
  const next = readRootPayload(payload);
  if (
    next.kind !== 'ok' ||
    !versions.every((version) => next.payload.revoked.includes(version)) ||
    !keyIds.every((keyId) => next.payload.revokedKeys.includes(keyId))
  )
    throw new Error('客户端读不懂生成的根清单');
  return payload;
}

/**
 * 给已发布的主题候选补上 `package`，序号加一，其余内容原样保留
 *
 * 生成后逐项比对新旧 payload，除序号与这个候选的 `package` 之外还有不同时失败
 * @param {string} previous 线上根清单的 payload 文本
 * @param {string} version
 * @param {ReturnType<typeof packageFile>} file
 */
export function nextPackagePayload(previous, version, file) {
  const { base, read } = openPayload(previous);
  const channels = record(base.channels) ? base.channels : {};
  const stable = Array.isArray(channels.stable) ? channels.stable : [];
  const index = stable.findIndex((item) => record(item) && item.version === version);
  const target = stable[index];
  if (!record(target) || !read.stable.some((item) => item.version === version))
    throw new Error(`根清单的稳定通道里没有可用的 ${version} 候选`);
  if (Object.hasOwn(target, 'package')) throw new Error(`${version} 的候选已经有 package`);
  if (file.url !== downloadUrl(version, packageName(version)))
    throw new Error(`package 的地址不是 ${version} 的首装包`);
  const payload = JSON.stringify({
    ...base,
    serial: read.serial + 1,
    channels: {
      ...channels,
      stable: stable.map((item, at) => (at === index ? { ...target, package: file } : item)),
    },
  });
  const changed = jsonDiff(base, JSON.parse(payload));
  if (changed.join('、') !== ['serial', `channels.stable.${index}.package`].join('、'))
    throw new Error(`新旧根清单的差别超出序号与 package：${changed.join('、')}`);
  const next = readRootPayload(payload);
  if (
    next.kind !== 'ok' ||
    JSON.stringify(next.payload.stable) !== JSON.stringify(read.stable)
  )
    throw new Error('客户端读出的候选与上一份不同');
  return payload;
}

/**
 * 合并模块目录：同一个包、同一个协议版本留版本高的一项
 * @param {string | null} previous 上一份根清单的 payload 文本
 * @param {readonly { name: string, protocol: number, version: string }[]} descriptors
 */
export function mergedModules(previous, descriptors) {
  const held = previous === null ? [] : (JSON.parse(previous).modules ?? []);
  /** @type {Map<string, { name: string, protocol: number, version: string }>} */
  const modules = new Map();
  for (const item of [...held, ...descriptors]) {
    const key = `${item.name} ${item.protocol}`;
    const other = modules.get(key);
    if (!other || compareVersions(item.version, other.version) !== -1) modules.set(key, item);
  }
  return [...modules].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, item]) => item);
}

/**
 * 更新根清单里的在线音乐模块目录，序号加一，其余内容原样保留
 *
 * 同一个包、同一个协议版本只留最新的一项；协议版本不同的并存，旧主题的后端仍能取到它认得的那份
 * @param {string} previous 线上根清单的 payload 文本
 * @param {readonly unknown[]} descriptors 要加进目录的包描述
 */
export function nextModulesPayload(previous, descriptors) {
  const { base, read } = openPayload(previous);
  if (JSON.stringify(base.modules ?? []) !== JSON.stringify(read.modules))
    throw new Error('上一份模块目录无法合并');
  /** @param {unknown} item */
  const entry = (item) => {
    const found = componentPackage(item);
    if (!found) throw new Error('目录里有客户端读不懂的包描述');
    return { item, ...found, key: `${found.name} ${found.protocol}` };
  };
  const modules = new Map(read.modules.map(entry).map((held) => [held.key, held]));
  for (const next of descriptors.map(entry)) {
    const held = modules.get(next.key);
    if (held && compareVersions(next.version, held.version) !== 1)
      throw new Error(`${next.name} ${next.version} 不高于目录里的 ${held.version}`);
    modules.set(next.key, next);
  }
  const listed = [...modules.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const payload = JSON.stringify({
    ...base,
    serial: read.serial + 1,
    modules: listed.map(({ item }) => item),
  });
  const next = readRootPayload(payload);
  if (next.kind !== 'ok' || next.payload.modules.length !== listed.length)
    throw new Error('客户端读不懂生成的模块目录');
  return payload;
}
