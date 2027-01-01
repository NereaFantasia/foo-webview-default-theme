import { describe, expect, it } from 'vitest';
import { rootSigner, signRoot } from '../../fixtures/rootSigning.ts';
import {
  offersPlugin,
  pluginFits,
  previousFits,
  selectPluginCandidate,
  themeFits,
  verifyPluginRelease,
} from '../../../src/update/pluginRelease.ts';
import type { PluginCandidate } from '../../../src/update/contract.ts';

const FILE_HASH = 'a'.repeat(64);
const RELEASE = {
  format: 1,
  component: 'foo_ui_webview2',
  version: '2.1.0',
  arch: 'x64',
  updater: 1,
  profileCompatible: true,
  hosts: ['2.25.8.0'],
  previous: ['2.0.0'],
  themes: ['0.2.0'],
  files: ['foo_ui_webview2.dll', 'WebView2Loader.dll'].map((path) => ({
    path,
    size: 1024,
    sha256: FILE_HASH,
  })),
};
const NIGHTLY = '2.5.0-nightly.2026123101';
const INSTALLED = { arch: 'x64', plugin: '2.0.0', theme: '0.2.0' } as const;

describe('插件发行契约', () => {
  it('前后端共用签名与明确兼容组合', async () => {
    const key = await rootSigner('plugin');
    const text = await signRoot(JSON.stringify(RELEASE), [key]);
    const release = await verifyPluginRelease(text, [key]);
    expect(release).toEqual(RELEASE);
    expect(pluginFits(release, INSTALLED)).toBe(true);
    expect(pluginFits(release, { ...INSTALLED, arch: 'x86' })).toBe(false);
    expect(pluginFits(release, { ...INSTALLED, plugin: '2.0.1' })).toBe(false);
    await expect(verifyPluginRelease(text, [await rootSigner('other')])).rejects.toThrow('签名');
  });

  it('组件发布之后的主题也能更新组件；名单跳过的旧主题不能', () => {
    const release = { themes: ['0.4.1', '0.5.0'] };
    expect(
      ['0.4.1', '0.5.0', '0.5.2', '0.5.2026123001', '0.6.0'].filter((v) => !themeFits(release, v)),
    ).toEqual([]);
    expect(['0.1.0', '0.4.0', '0.4.2'].filter((v) => themeFits(release, v))).toEqual([]);
  });

  it('名单里已有下一个正式版时，同一主、次版本的每日构建仍能更新组件', () => {
    const release = { themes: ['0.5.2', '0.6.0'] };
    expect(themeFits(release, '0.5.2026123001')).toBe(true);
    expect(themeFits(release, '0.4.2026123001')).toBe(false);
    expect(themeFits(release, '0.5.3')).toBe(false);
  });

  it('正式版与每日构建各认各的钥', async () => {
    const stable = await rootSigner('stable');
    const nightly = await rootSigner('nightly');
    const signed = (version: string, signer: typeof stable) =>
      signRoot(JSON.stringify({ ...RELEASE, version }), [signer]);
    const verify = async (text: string) =>
      (await verifyPluginRelease(text, [stable], [nightly])).version;
    expect(await verify(await signed('2.5.0', stable))).toBe('2.5.0');
    expect(await verify(await signed(NIGHTLY, nightly))).toBe(NIGHTLY);
    await expect(verify(await signed('2.5.0', nightly))).rejects.toThrow('签名');
    await expect(verify(await signed(NIGHTLY, stable))).rejects.toThrow('签名');
  });

  it('名单只列正式版，装着每日构建时按名单里更早的正式版判断', () => {
    const release = { previous: ['2.3.0', '2.4.0'] };
    expect(previousFits(release, '2.4.0')).toBe(true);
    expect(previousFits(release, '2.4.1')).toBe(false);
    expect(previousFits(release, NIGHTLY)).toBe(true);
    expect(previousFits({ previous: ['2.9.0'] }, NIGHTLY)).toBe(false);
  });

  it('装着每日构建时：总能升到更新的；渠道是正式版才能换回较低的正式版', () => {
    const offered = (version: string, stable: boolean) => offersPlugin(version, NIGHTLY, stable);
    for (const stable of [true, false]) {
      expect(offered('2.5.0', stable)).toBe(true);
      expect(offered('2.5.0-nightly.2027010101', stable)).toBe(true);
      expect(offered('2.5.0-nightly.2026123001', stable)).toBe(false);
    }
    expect(offered('2.4.0', true)).toBe(true);
    expect(offered('2.4.0', false)).toBe(false);
    expect(offersPlugin('2.3.0', '2.4.0', true)).toBe(false);
  });

  it.each([
    { version: '2.0.0' },
    { version: '2.5.0-rc.1' },
    { version: '2.5.0', previous: [NIGHTLY] },
    { previous: ['2.2.0'] },
    { profileCompatible: false },
    { arch: 'arm64' },
    { hosts: ['2.25.8'] },
    { updater: 2 },
    { files: [...RELEASE.files, { path: 'foobar2000.exe', size: 1024, sha256: FILE_HASH }] },
    { files: [RELEASE.files[0], RELEASE.files[0]] },
    { files: RELEASE.files.map((file) => ({ ...file, size: 65 * 1024 * 1024 })) },
  ])('拒绝不受支持的发行内容 %j', async (changes) => {
    const key = await rootSigner('plugin');
    const text = await signRoot(JSON.stringify({ ...RELEASE, ...changes }), [key]);
    await expect(verifyPluginRelease(text, [key])).rejects.toThrow();
  });

  it('摘要只选更高的同架构版本，并按发行哈希排除失败项', () => {
    const candidate = (
      version: string,
      arch: 'x64' | 'x86',
      sha256 = FILE_HASH,
    ): PluginCandidate => ({
      version,
      arch,
      sha256,
      size: 1024,
      url: 'https://example.com/plugin.json',
    });
    const candidates = [
      candidate('2.0.0', 'x64'),
      candidate('2.4.0', 'x86'),
      candidate('2.2.0', 'x64', 'b'.repeat(64)),
      candidate('2.1.0', 'x64'),
    ];
    expect(selectPluginCandidate(candidates, INSTALLED)?.version).toBe('2.2.0');
    expect(selectPluginCandidate(candidates, INSTALLED, ['b'.repeat(64)])?.version).toBe('2.1.0');
    expect(selectPluginCandidate([candidates[0]!], INSTALLED)).toBeNull();
  });
});
