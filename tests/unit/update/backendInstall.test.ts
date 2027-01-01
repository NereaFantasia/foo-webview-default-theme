import { describe, expect, it } from 'vitest';
import { zipEntries } from '../../../scripts/release/zip.mjs';
import { sha256 } from '../../../src/update/contract.ts';
import { installBackend, recheckBackend } from '../../../src/update/backendInstall.ts';
import { templateFiles, toBase64 } from '../../../src/update/templateFiles.ts';
import { installTemplateHost, TEMPLATE_DIRECTORY } from '../../fixtures/templateHost.ts';

const RUNTIME = {
  directory: 'rt/node-24.16.0-x64_abc123',
  executable: 'rt/node-24.16.0-x64_abc123/node.exe',
  version: '24.16.0',
  arch: 'x64',
  sha256: 'b'.repeat(64),
} as const;

async function setup() {
  const env = installTemplateHost();
  const zip = zipEntries([
    { path: 'server.cjs', bytes: new TextEncoder().encode('console.log("服务")') },
    { path: 'LICENSE', bytes: new TextEncoder().encode('许可') },
  ]);
  const bundle = {
    url: 'https://example.com/backend.zip',
    size: zip.length,
    sha256: await sha256(zip),
  };
  env.host.answer('http.get', {
    success: true,
    status: 200,
    headers: {},
    responseType: 'base64',
    body: toBase64(zip),
  });
  const files = templateFiles(env.file, TEMPLATE_DIRECTORY);
  const options = {
    suffix: () => 'abc123',
    pause: async () => {},
    current: () => {},
    readLocal: async (path: string) => new Uint8Array(env.files.get(path) ?? []),
  };
  return {
    ...env,
    run: (extra: { readonly trustMarker?: boolean } = {}) =>
      installBackend(files, env.host.fb, '0.1.5', bundle, RUNTIME, { ...options, ...extra }),
    recheck: (backend: Awaited<ReturnType<typeof installBackend>>) =>
      recheckBackend(files, backend, options),
  };
}

describe('后端安装', () => {
  it('先校验全部文件再发布标记，完整的同版安装可以复用', async () => {
    const env = await setup();
    const installed = await env.run();
    expect(env.text(installed.entry)).toBe('console.log("服务")');
    expect(JSON.parse(env.text('be/0.1.5_abc123/installed.json') ?? '')).toMatchObject({
      runtime: RUNTIME,
    });
    expect(await env.run()).toEqual(installed);
    expect(env.host.callsTo('http.get')).toHaveLength(1);
  });
  it('只认标记时不读文件内容；入口缺失时重装', async () => {
    const env = await setup();
    const installed = await env.run();
    env.failReads.add('be/0.1.5_abc123/server.cjs');
    expect(await env.run({ trustMarker: true })).toEqual(installed);
    env.files.clear();
    env.failReads.clear();
    await env.run({ trustMarker: true });
    expect(env.host.callsTo('http.get')).toHaveLength(2);
  });
  describe('连上之后的核对', () => {
    const NODE = new Uint8Array([7, 8, 9]);
    const RUNTIME_MARKER = `${RUNTIME.directory}/installed.json`;
    async function installed() {
      const env = await setup();
      const backend = await env.run();
      const runtime = { ...RUNTIME, sha256: await sha256(NODE) };
      env.files.set(RUNTIME.executable, NODE);
      env.write(RUNTIME_MARKER, JSON.stringify({ schema: 1, size: NODE.length }));
      return { ...env, check: () => env.recheck({ ...backend, runtime }) };
    }
    it('都完好时两个安装标记不变', async () => {
      const env = await installed();
      const before = env.text('be/0.1.5_abc123/installed.json');
      expect(await env.check()).toBe(true);
      expect(env.text('be/0.1.5_abc123/installed.json')).toBe(before);
      expect(env.text(RUNTIME_MARKER)).toContain('"schema":1');
    });
    it('只作废损坏的那一个的标记', async () => {
      const env = await installed();
      env.files.set(RUNTIME.executable, new Uint8Array([7, 8, 0]));
      expect(await env.check()).toBe(false);
      expect(env.text(RUNTIME_MARKER)).toBe('{}');
      expect(env.text('be/0.1.5_abc123/installed.json')).toContain('server.cjs');

      const other = await installed();
      other.corrupt.add('be/0.1.5_abc123/server.cjs');
      expect(await other.check()).toBe(false);
      expect(other.text('be/0.1.5_abc123/installed.json')).toBe('{}');
      expect(other.text(RUNTIME_MARKER)).toContain('"schema":1');
    });
    it('后端文件存在却读不出时保留标记', async () => {
      const env = await installed();
      env.failReads.add('be/0.1.5_abc123/server.cjs');
      await expect(env.check()).rejects.toThrow('server.cjs');
      expect(env.text('be/0.1.5_abc123/installed.json')).toContain('server.cjs');
    });
  });
  it('读回不一致时不写安装标记', async () => {
    const env = await setup();
    env.corrupt.add('be/0.1.5_abc123/server.cjs');
    await expect(env.run()).rejects.toThrow('校验失败');
    expect(env.files.has('be/0.1.5_abc123/installed.json')).toBe(false);
  });
});
