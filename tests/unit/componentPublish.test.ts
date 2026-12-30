import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOWNLOAD_BASE } from '../../scripts/release/manifests.mjs';

const mocks = vi.hoisted(() => ({ args: [] as string[], live: vi.fn() }));
vi.mock('../../scripts/release/live-nightly.mjs', () => ({ liveNightly: mocks.live }));
vi.mock('node:util', async (original) => {
  const module = await original<typeof import('node:util')>();
  return {
    ...module,
    parseArgs: (options: Parameters<typeof module.parseArgs>[0]) =>
      module.parseArgs({ ...options, args: mocks.args }),
  };
});

const temporary: string[] = [];
let logged: unknown[] = [];
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('CNB_TOKEN', '');
  mocks.live.mockResolvedValue(null);
  logged = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => logged.push(JSON.parse(line)));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
});

/** 照构建脚本写出的样子放一份组件附件与描述。 */
function component(
  directory: string,
  name: string,
  version: string,
  platforms: readonly string[] = ['tx'],
) {
  const bytes = new TextEncoder().encode(`${name} 组件`);
  const tag = `${name}-${version}`;
  writeFileSync(join(directory, `${tag}.zip`), bytes);
  writeFileSync(
    join(directory, `${name}.json`),
    JSON.stringify({
      format: 1,
      name,
      version,
      protocol: 1,
      platforms,
      url: `${DOWNLOAD_BASE}/${tag}/${tag}.zip`,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      unpackedSize: 10,
      licenses: ['MIT'],
    }),
  );
}

async function publish(setup: (directory: string) => void, ...args: string[]) {
  const directory = mkdtempSync(join(tmpdir(), 'theme-component-publish-'));
  temporary.push(directory);
  setup(directory);
  mocks.args = ['--dir', directory, '--dry-run', ...args];
  await import('../../scripts/release/publish-component.mjs');
}

describe('组件附件发布', () => {
  it('按目录里的 <包名>.json 认包，干跑只列要传的附件', async () => {
    await publish((directory) => component(directory, 'qq', '0.1.0'));
    expect(logged).toEqual([{ tag: 'qq-0.1.0', upload: ['qq-0.1.0.zip'], dryRun: true }]);
    logged = [];
    vi.resetModules();
    await publish((directory) => component(directory, 'apple', '0.1.0', ['am']));
    expect(logged).toEqual([{ tag: 'apple-0.1.0', upload: ['apple-0.1.0.zip'], dryRun: true }]);
  });

  it('每日构建的版本号与 --nightly 要对得上', async () => {
    await publish((directory) => component(directory, 'qq', '0.1.2026123001'), '--nightly');
    expect(logged).toMatchObject([{ tag: 'qq-0.1.2026123001' }]);
    vi.resetModules();
    const stable = publish((directory) => component(directory, 'qq', '0.1.1'), '--nightly');
    await expect(stable).rejects.toThrow('不是每日构建的版本号');
    vi.resetModules();
    const nightly = publish((directory) => component(directory, 'qq', '0.1.2026123001'));
    await expect(nightly).rejects.toThrow('是每日构建的版本号');
  });

  it('正式版的包不高于线上每日构建的同名包时停下，装过每日构建的用户才收得到', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'theme-component-live-'));
    temporary.push(directory);
    component(directory, 'qq', '0.1.2026123001');
    const held: unknown = JSON.parse(readFileSync(join(directory, 'qq.json'), 'utf8'));
    mocks.live.mockResolvedValue({ payload: { modules: [held] } });
    await expect(publish((work) => component(work, 'qq', '0.1.1'))).rejects.toThrow('次版本号加一');
    vi.resetModules();
    await publish((work) => component(work, 'qq', '0.2.0'));
    expect(logged).toMatchObject([{ tag: 'qq-0.2.0' }]);
  });

  it('没有描述或两份都在时停下', async () => {
    await expect(publish(() => {})).rejects.toThrow('有且只有一份组件描述');
    await expect(
      publish((directory) => {
        component(directory, 'ncm', '4.41.1');
        component(directory, 'lxserver', '2.1.3');
      }),
    ).rejects.toThrow('有且只有一份组件描述');
  });
});
