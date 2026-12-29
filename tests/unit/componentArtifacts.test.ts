import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyComponentArtifacts } from '../../scripts/release/component-artifacts.mjs';
import { DOWNLOAD_BASE } from '../../scripts/release/manifests.mjs';
import { zipForRelease } from '../../scripts/release/zip.mjs';

const temporary: string[] = [];
afterEach(() => {
  for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
});

/** 照构建脚本写出的样子放一份附件与描述 */
async function artifacts(
  name: 'ncm' | 'lxserver' | 'apple',
  platforms: readonly string[] = ['wy'],
  licenses: readonly string[] = ['MIT'],
) {
  const bytes = await zipForRelease([{ path: 'index.cjs', bytes: new Uint8Array([10]) }]);
  const tag = `${name}-1.0.0`;
  const descriptor = {
    format: 1,
    name,
    version: '1.0.0',
    protocol: 1,
    platforms,
    url: `${DOWNLOAD_BASE}/${tag}/${tag}.zip`,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    unpackedSize: 1,
    licenses,
  };
  const out = mkdtempSync(join(tmpdir(), 'theme-component-artifacts-'));
  temporary.push(out);
  writeFileSync(join(out, `${tag}.zip`), bytes);
  writeFileSync(join(out, `${name}.json`), JSON.stringify(descriptor));
  return { out, bytes, descriptor, tag };
}

describe('组件附件的核对', () => {
  it('描述与 zip 对得上才通过，zip 被改过时停下', async () => {
    const { out, bytes, descriptor, tag } = await artifacts('ncm');
    expect(verifyComponentArtifacts(out, 'ncm')).toMatchObject({
      tag,
      assets: [{ name: `${tag}.zip`, sha256: descriptor.sha256 }],
    });
    writeFileSync(join(out, `${tag}.zip`), bytes.slice(1));
    expect(() => verifyComponentArtifacts(out, 'ncm')).toThrow('组件附件与描述不符');
  });

  it('按 <名字>.json 与 <名字>-<版本>.zip 认，描述里的名字不对时不收', async () => {
    const { out, descriptor } = await artifacts('lxserver');
    expect(verifyComponentArtifacts(out, 'lxserver')).toMatchObject({ tag: 'lxserver-1.0.0' });
    writeFileSync(join(out, 'lxserver.json'), JSON.stringify({ ...descriptor, name: 'ncm' }));
    expect(() => verifyComponentArtifacts(out, 'lxserver')).toThrow('组件描述无效');
  });

  it('核对 apple 组件的 am 平台与多许可证声明', async () => {
    const { out, descriptor } = await artifacts(
      'apple',
      ['am'],
      ['AGPL-3.0-only', 'BSD-3-Clause', 'MIT'],
    );
    expect(verifyComponentArtifacts(out, 'apple')).toMatchObject({
      tag: 'apple-1.0.0',
      component: {
        name: 'apple',
        platforms: ['am'],
        licenses: ['AGPL-3.0-only', 'BSD-3-Clause', 'MIT'],
        sha256: descriptor.sha256,
      },
    });
  });
});
