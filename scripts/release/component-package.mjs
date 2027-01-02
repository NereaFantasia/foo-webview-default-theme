// 来源包的发布附件：附件里带哪些文件、包描述怎么写。打包发布与装进本地模板共用，两边得到同样的附件与描述

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { LX_PLATFORMS } from '../../src/server/musicLxSources.ts';
import { MUSIC_SOURCE_PROTOCOL } from '../../src/server/musicSource.ts';
import { DOWNLOAD_BASE } from './manifests.mjs';
import { zipForRelease } from './zip.mjs';

/** 各来源包提供的平台，不提供在线音乐的为空；不在表里的包不打附件 @type {Readonly<Record<string, readonly string[]>>} */
export const COMPONENT_PLATFORMS = {
  ncm: ['wy'],
  lxserver: LX_PLATFORMS,
  qq: ['tx'],
  kugou: ['kg'],
  bilibili: ['bl'],
  apple: ['am'],
  beats: [],
};

const DROP = /(^|\/)(test|tests|__tests__|docs?|examples?)(\/|$)|\.(md|markdown|d\.[mc]?ts|map)$/i;
const LICENSE = /(^|\/)(licen[cs]e|copying|notice)[^/]*$/i;
/** npm 自己的文件，运行用不到 */
const NPM_FILES = /(^|\/)node_modules\/\.(bin\/|package-lock\.json$)/;
const PACKAGE = /(^|\/)node_modules\/(@[^/]+\/)?[^/]+\/package\.json$/;

/** 目录下全部文件，`/` 分隔的相对路径，按路径排序 @param {string} directory */
function filesOf(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

/** @param {Record<string, unknown>} metadata @returns {string[]} */
function licensesOf(metadata) {
  const value = metadata.license ?? metadata.licenses;
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((item) => (typeof item === 'object' && item !== null && 'type' in item ? item.type : item))
    .filter((item) => typeof item === 'string' && item.trim() !== '');
}

/**
 * 把构建好的包目录打成发布附件 `<名字>-<版本>.zip` 与包描述。附件去掉测试、文档、类型声明与 npm 的附带文件，许可证文本保留
 * @param {string} directory 构建好的包目录
 * @param {string} name
 * @param {string} version
 * @param {Record<string, unknown>} own 包自身的 package.json，取它声明的许可证
 */
export async function packComponent(directory, name, version, own) {
  const platforms = COMPONENT_PLATFORMS[name];
  if (!platforms) throw new Error(`来源包 ${name} 没有登记平台`);
  const all = filesOf(directory);
  const packages = all
    .filter((path) => PACKAGE.test(path) || path === 'app/package.json')
    .map((path) => JSON.parse(readFileSync(join(directory, path), 'utf8')));
  const files = all
    .filter((path) => !NPM_FILES.test(path) && (!DROP.test(path) || LICENSE.test(path)))
    .map((path) => ({ path, bytes: new Uint8Array(readFileSync(join(directory, path))) }));
  const bytes = await zipForRelease(files);
  const tag = `${name}-${version}`;
  const file = `${tag}.zip`;
  const descriptor = {
    format: 1,
    name,
    version,
    protocol: MUSIC_SOURCE_PROTOCOL,
    platforms,
    url: `${DOWNLOAD_BASE}/${tag}/${file}`,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    unpackedSize: files.reduce((total, item) => total + item.bytes.length, 0),
    licenses: [...new Set([own, ...packages].flatMap(licensesOf))].sort(),
  };
  return { tag, file, bytes, files, descriptor };
}
