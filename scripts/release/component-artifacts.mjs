// 组件附件的核对：发布前核对本地写出的附件目录，发布主题前核对已公开的附件

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readComponentPackage } from '../../backend/music/componentInstall.ts';
import { downloadPublic } from './cnb.mjs';
import { DOWNLOAD_BASE } from './manifests.mjs';

/** @param {Uint8Array} bytes */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * 核对组件附件目录（sources/build-package.mjs 带 --out 时写出）：描述有效，zip 的大小与哈希和描述一致，
 * 地址指向这个版本的附件；描述文件为 `<组件名>.json`，标签为 `<组件名>-<版本>`
 * @param {string} directory @param {string} name
 */
export function verifyComponentArtifacts(directory, name) {
  const descriptor = new Uint8Array(readFileSync(join(directory, `${name}.json`)));
  const component = readComponentPackage(new TextDecoder().decode(descriptor), name);
  if (!component) throw new Error('组件描述无效');
  const tag = `${name}-${component.version}`;
  const file = `${tag}.zip`;
  const bytes = new Uint8Array(readFileSync(join(directory, file)));
  if (
    component.url !== `${DOWNLOAD_BASE}/${tag}/${file}` ||
    component.size !== bytes.length ||
    component.sha256 !== sha256(bytes)
  )
    throw new Error('组件附件与描述不符');
  return {
    tag,
    component,
    descriptor,
    /** @type {import('./artifacts.mjs').Asset[]} */
    assets: [{ name: file, bytes, sha256: component.sha256 }],
  };
}

/** 发布主题前匿名取回组件附件，核对大小与哈希 @param {import('../../backend/music/componentInstall.ts').ComponentPackage} component */
export async function verifyPublishedComponent(component) {
  const bytes = await downloadPublic(component.url);
  if (!bytes || bytes.length !== component.size || sha256(bytes) !== component.sha256)
    throw new Error(`公开的组件附件不可用或校验失败：${component.url}`);
}
