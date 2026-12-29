import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { runtimeArtifacts } from '../../scripts/release/runtime-artifacts.mjs';
import { verifyRuntimeArtifacts } from '../../scripts/release/runtime-verify.mjs';
import { backendArtifacts } from '../../scripts/release/backend-artifacts.mjs';
import { sha256 } from '../../scripts/release/artifacts.mjs';
import { readZip } from '../../src/update/zipArchive.ts';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    const path = await realpath(directory);
    if (
      !path.startsWith((await realpath(tmpdir())) + sep) ||
      !basename(path).startsWith('theme-runtime-')
    )
      throw new Error('清理路径无效');
    await rm(path, { recursive: true, force: true });
  }
});

async function prepare() {
  const node = new Uint8Array(4 * 1024 * 1024 + 3).fill(42);
  const result = runtimeArtifacts({
    version: '24.16.0',
    arch: 'x64',
    node,
    license: new TextEncoder().encode('许可'),
    source: {
      url: 'https://nodejs.org/dist/v24.16.0/win-x64/node.exe',
      size: node.length,
      sha256: sha256(node),
    },
  });
  const directory = await mkdtemp(join(tmpdir(), 'theme-runtime-'));
  directories.push(directory);
  for (const asset of result.assets) await writeFile(join(directory, asset.name), asset.bytes);
  return { directory, result };
}

describe('运行时发行物', () => {
  it('独立标签的全部附件可重建原文件，任何分块损坏都会拒绝发布', async () => {
    const { directory, result } = await prepare();
    expect(verifyRuntimeArtifacts(directory)).toMatchObject({
      tag: result.tag,
      manifest: result.manifest,
    });
    await writeFile(join(directory, 'node.part001'), '损坏');
    expect(() => verifyRuntimeArtifacts(directory)).toThrow('附件校验失败');
  });
  it('构建的后端包含入口与许可，补装描述精确引用运行时清单', async () => {
    const { directory, result } = await prepare();
    const ncm = JSON.stringify({
      format: 1,
      name: 'ncm',
      version: '4.41.1',
      protocol: 1,
      platforms: ['wy'],
      url: 'https://cnb.example.test/ncm-4.41.1/ncm-4.41.1.zip',
      size: 100,
      sha256: 'b'.repeat(64),
      unpackedSize: 200,
      licenses: ['MIT'],
    });
    const lx = JSON.stringify({
      ...JSON.parse(ncm),
      name: 'lxserver',
      version: '2.1.3',
      url: 'https://cnb.example.test/lxserver-2.1.3/lxserver-2.1.3.zip',
    });
    const qq = JSON.stringify({
      ...JSON.parse(ncm),
      name: 'qq',
      version: '0.1.0',
      platforms: ['tx'],
      url: 'https://cnb.example.test/qq-0.1.0/qq-0.1.0.zip',
    });
    const apple = JSON.stringify({
      ...JSON.parse(ncm),
      name: 'apple',
      version: '0.1.0',
      platforms: ['am'],
      url: 'https://cnb.example.test/apple-0.1.0/apple-0.1.0.zip',
      licenses: ['AGPL-3.0-only', 'BSD-3-Clause', 'MIT'],
    });
    await writeFile(join(directory, 'ncm.json'), ncm);
    await writeFile(join(directory, 'lxserver.json'), lx);
    await writeFile(join(directory, 'qq.json'), qq);
    await writeFile(join(directory, 'apple.json'), apple);
    const components = ['ncm.json', 'lxserver.json', 'qq.json', 'apple.json'].map((file) =>
      join(directory, file),
    );
    const built = await backendArtifacts(
      '0.1.5',
      join(directory, 'runtime.json'),
      join(directory, 'be'),
      components,
    );
    expect(built.manifest.runtime.url).toContain(`/${result.tag}/runtime.json`);
    const zip = await readZip(new Uint8Array(built.bytes));
    expect(zip.ok).toBe(true);
    if (!zip.ok) return;
    expect(zip.files.map((file) => file.path).sort()).toEqual([
      'LICENSE',
      'apple.json',
      'lxserver.json',
      'ncm.json',
      'qq.json',
      'server.cjs',
      'updater.cjs',
    ]);
    expect(
      new TextDecoder().decode(zip.files.find((file) => file.path === 'apple.json')?.bytes),
    ).toBe(apple);
    expect(
      new TextDecoder().decode(zip.files.find((file) => file.path === 'ncm.json')?.bytes),
    ).toBe(ncm);
    expect(
      new TextDecoder().decode(zip.files.find((file) => file.path === 'lxserver.json')?.bytes),
    ).toBe(lx);
    await writeFile(join(directory, 'ncm.json'), '{}');
    await expect(
      backendArtifacts('0.1.5', join(directory, 'runtime.json'), join(directory, 'be'), components),
    ).rejects.toThrow('ncm 组件描述无效');
    await writeFile(join(directory, 'ncm.json'), ncm);
    await writeFile(join(directory, 'lxserver.json'), ncm);
    await expect(
      backendArtifacts('0.1.5', join(directory, 'runtime.json'), join(directory, 'be'), components),
    ).rejects.toThrow('lxserver 组件描述无效');
    await writeFile(join(directory, 'lxserver.json'), lx);
    await expect(
      backendArtifacts('0.1.5', join(directory, 'runtime.json'), join(directory, 'be'), [
        join(directory, 'ncm.json'),
        join(directory, 'qq.json'),
      ]),
    ).rejects.toThrow('要登记 ncm 与 lxserver');
    await writeFile(join(directory, 'qq.json'), JSON.stringify({ ...JSON.parse(qq), protocol: 2 }));
    await expect(
      backendArtifacts('0.1.5', join(directory, 'runtime.json'), join(directory, 'be'), components),
    ).rejects.toThrow('qq 组件描述的协议版本不是 1');
    expect(
      new TextDecoder().decode(zip.files.find((file) => file.path === 'server.cjs')?.bytes),
    ).toContain('0.1.5');
  });
});
