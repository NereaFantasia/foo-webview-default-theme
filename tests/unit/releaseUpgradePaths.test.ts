import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  candidateOf,
  nextRevokedPayload,
  nextRootPayload,
  releaseManifest,
} from '../../scripts/release/manifests.mjs';
import { nextPluginRootPayload } from '../../scripts/release/plugin-artifacts.mjs';
import { checkUpgradePaths } from '../../scripts/release/upgrade-paths.mjs';
import { publishedKey, rootSigner, signRoot } from '../fixtures/rootSigning.ts';

const signer = await rootSigner('k1');

interface Release {
  readonly version: string;
  readonly previous: readonly string[];
  readonly themes: readonly string[];
}

async function pluginAsset({ version, previous, themes }: Release) {
  const files = ['foo_ui_webview2.dll', 'WebView2Loader.dll'].map((path) => ({
    path,
    size: 128,
    sha256: 'c'.repeat(64),
  }));
  const text = await signRoot(
    JSON.stringify({
      format: 1,
      component: 'foo_ui_webview2',
      version,
      arch: 'x64',
      updater: 1,
      profileCompatible: true,
      hosts: ['2.25.8.0'],
      previous,
      themes,
      files,
    }),
    [signer],
  );
  const bytes = new TextEncoder().encode(text);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const url = `https://cnb.cool/plugin-${version}/plugin.json`;
  return { url, bytes, sha256, version };
}

/** `themes` 从旧到新，值是要求的组件版本；`local` 里的组件还没上传 */
async function check(
  themes: Readonly<Record<string, string>>,
  releases: readonly Release[],
  { revoked = [], local = [] }: { revoked?: readonly string[]; local?: readonly string[] } = {},
) {
  let payload: string | null = null;
  for (const [version, plugin] of Object.entries(themes))
    payload = nextRootPayload(
      payload,
      candidateOf(
        releaseManifest({
          version,
          upgradeFrom: '>=0.1.0',
          plugin,
          loader: 1,
          notes: {},
          zip: { size: 1, sha256: 'a'.repeat(64) },
        }),
        'b'.repeat(64),
      ),
    );
  if (payload === null) throw new Error('没有主题');
  const assets = await Promise.all(releases.map(pluginAsset));
  for (const { url, bytes, sha256, version } of assets)
    payload = nextPluginRootPayload(payload, {
      version,
      arch: 'x64',
      url,
      size: bytes.length,
      sha256,
    });
  if (revoked.length) payload = nextRevokedPayload(payload, revoked, []);
  vi.stubGlobal('fetch', async (url: string) => {
    const asset = assets.find((item) => item.url === url && !local.includes(item.version));
    return new Response(asset?.bytes ?? null, { status: asset ? 200 : 404 });
  });
  const lines: string[] = [];
  await checkUpgradePaths(
    JSON.stringify({ payload, signatures: [] }),
    assets
      .filter((item) => local.includes(item.version))
      .map(({ bytes, sha256 }) => ({ name: 'plugin.json', bytes, sha256 })),
    [publishedKey(signer)],
    (line) => void lines.push(line),
  );
  return lines;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('发布前推算旧版本能否更新到最新版', () => {
  const THEMES = { '0.3.0': '2.0.0', '0.4.0': '2.0.0', '0.5.0': '2.4.0' };
  const PLUGIN = { version: '2.4.0', previous: ['2.0.0'], themes: ['0.4.0'] };

  it('经过渡版本走得到时通过，次数多时写出依次要装的各步', async () => {
    const lines = await check(THEMES, [PLUGIN]);
    expect(lines[0]).toBe('旧版本都能更新到最新版，最多重启 3 次');
    expect(lines[1]).toContain(
      '主题 0.3.0、组件 2.0.0 要依次装 主题 0.4.0、组件 2.4.0、主题 0.5.0',
    );
  });

  it('重启不超过两次时不提醒', async () => {
    expect(await check({ '0.4.0': '2.0.0', '0.5.0': '2.4.0' }, [PLUGIN])).toEqual([
      '旧版本都能更新到最新版，最多重启 2 次',
    ]);
  });

  it('撤回过渡主题时，指出哪些旧版本会停在哪里', async () => {
    await expect(check(THEMES, [PLUGIN], { revoked: ['0.4.0'] })).rejects.toThrow(
      '主题 0.3.0 会停在（主题 0.3.0、组件 2.0.0）',
    );
  });

  it('最新主题要的组件没有发布时拦下', async () => {
    await expect(check(THEMES, [])).rejects.toThrow('停在（主题 0.4.0、组件 2.0.0）');
  });

  it('两种更新可以先装任意一种，其中一条走不通也拦下', async () => {
    const releases = [
      { version: '2.4.0', previous: ['2.0.0'], themes: ['0.4.0'] },
      { version: '2.3.0', previous: ['2.0.0'], themes: ['0.3.0'] },
    ];
    await expect(check(THEMES, releases)).rejects.toThrow('组件 2.3.0');
  });

  it('0.5.1 以前的主题只认名单里写明的版本，之后的比名单都新也算兼容', async () => {
    const plugin = { version: '2.5.0', previous: ['2.4.0'], themes: ['0.4.0'] };
    await expect(check({ '0.5.1': '2.4.0', '0.6.0': '2.5.0' }, [plugin])).rejects.toThrow('0.5.1');
    expect(await check({ '0.5.2': '2.4.0', '0.6.0': '2.5.0' }, [plugin])).toHaveLength(1);
  });

  it('0.1.0 没有组件更新器，只能先更新主题', async () => {
    const plugin = { version: '2.4.0', previous: ['2.0.0'], themes: ['0.1.0'] };
    await expect(check({ '0.1.0': '2.0.0', '0.5.0': '2.4.0' }, [plugin])).rejects.toThrow('0.1.0');
  });

  it('正要发布的组件取本机的附件；线上取不到的拦下', async () => {
    expect(await check(THEMES, [PLUGIN], { local: ['2.4.0'] })).toHaveLength(2);
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    const asset = await pluginAsset(PLUGIN);
    const payload = JSON.stringify({
      format: 1,
      serial: 1,
      minUpdater: 1,
      channels: { stable: [] },
      plugins: [{ version: '2.4.0', arch: 'x64', url: asset.url, size: 1, sha256: asset.sha256 }],
    });
    await expect(
      checkUpgradePaths(JSON.stringify({ payload }), [], [publishedKey(signer)], () => {}),
    ).rejects.toThrow('取不到');
  });
});
