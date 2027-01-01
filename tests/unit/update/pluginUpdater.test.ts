import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { entries, resetEventLog } from '../../../src/diagnostics/eventLog.ts';
import type { BackendStatus } from '../../../src/update/backendBootstrap.ts';
import { REQUIRED_HOST_VERSION } from '../../../src/host/hostInfo.ts';
import { isNightlyPlugin } from '../../../src/kit/nightlyVersion.ts';
import { NIGHTLY_ROOT_URL, ROOT_URL, sha256 } from '../../../src/update/contract.ts';
import { confirmedStartupAtom } from '../../../src/update/loaderConfirmation.ts';
import { startPluginUpdater } from '../../../src/update/pluginUpdater.ts';
import { startUpdater } from '../../../src/update/updater.ts';
import type { PluginTransactionStatus } from '../../../src/server/pluginProtocol.ts';
import { toBase64 } from '../../../src/update/templateFiles.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { rootPayload, rootSigner, signRoot } from '../../fixtures/rootSigning.ts';
import { installTemplateHost, TEMPLATE_DIRECTORY } from '../../fixtures/templateHost.ts';

const CURRENT = { v: '0.2.0', dir: '0.2.0' };
const STARTUP = {
  directory: TEMPLATE_DIRECTORY,
  installId: '11111111-1111-4111-8111-111111111111',
  session: {
    schema: 1,
    sessionId: '22222222-2222-4222-8222-222222222222',
    version: CURRENT,
    loader: 1,
    skipped: [],
  },
  plugin: '2.0.0',
} as const;
const encoder = new TextEncoder();

/**
 * `tamper`：把候选的 DLL 换成哈希对不上的内容，再启动发起方；`stable`：根清单里的主题；
 * `plugin`：正在用的组件；`offered`：根清单里的组件
 */
async function setup(
  mode: 'notify' | 'auto' = 'notify',
  tamper = false,
  initial: Readonly<Record<string, string>> = {},
  stable: readonly unknown[] = [],
  { plugin = STARTUP.plugin as string, offered = '2.1.0', channel = 'stable' } = {},
) {
  const env = installTemplateHost({
    'current.json': JSON.stringify({ schema: 1, frontend: { version: CURRENT } }),
    'fe/0.2.0/installed.json': JSON.stringify({
      schema: 1,
      version: '0.2.0',
      files: { 'index.html': 'f'.repeat(64) },
      releaseSha256: 'd'.repeat(64),
    }),
    ...initial,
  });
  env.host.config.set('defaultTheme.update.mode', mode);
  env.host.config.set('defaultTheme.update.channel', channel);
  const signer = await rootSigner('plugin');
  const nightlySigner = await rootSigner('nightly');
  const files = ['foo_ui_webview2.dll', 'WebView2Loader.dll'].map((path, index) => ({
    path,
    bytes: new Uint8Array(128).fill(index + 1),
  }));
  const routes = new Map<string, Uint8Array>();
  const publication = async (version = '2.1.0', themes = ['0.2.0']) => {
    const url = `https://example.com/plugin-${version}/plugin.json`;
    const text = await signRoot(
      JSON.stringify({
        format: 1,
        component: 'foo_ui_webview2',
        version,
        arch: 'x64',
        updater: 1,
        profileCompatible: true,
        hosts: ['2.25.8.0'],
        previous: ['2.0.0'],
        themes,
        files: await Promise.all(
          files.map(async (file) => ({
            path: file.path,
            size: file.bytes.length,
            sha256: await sha256(file.bytes),
          })),
        ),
      }),
      [isNightlyPlugin(version) ? nightlySigner : signer],
    );
    const bytes = encoder.encode(text);
    routes.set(url, bytes);
    for (const file of files) routes.set(new URL(file.path, url).href, file.bytes);
    return { version, arch: 'x64', url, size: bytes.length, sha256: await sha256(bytes) };
  };
  const candidate = await publication(offered);
  async function root(serial: number, plugins = [candidate]) {
    routes.set(
      ROOT_URL,
      encoder.encode(
        await signRoot(rootPayload(serial, { plugins, channels: { stable } }), [signer]),
      ),
    );
  }
  /** 答清单原文 */
  async function nightlyRoot(serial: number, plugins: readonly unknown[]): Promise<string> {
    const text = await signRoot(rootPayload(serial, { plugins }), [nightlySigner]);
    routes.set(NIGHTLY_ROOT_URL, encoder.encode(text));
    return text;
  }
  await root(1);
  if (tamper)
    routes.set(new URL('foo_ui_webview2.dll', candidate.url).href, new Uint8Array(128).fill(9));
  env.host.answer('http.get', (params) => {
    const bytes = routes.get(String(params['url']));
    return {
      success: true,
      status: bytes ? 200 : 404,
      headers: {},
      body: bytes ? toBase64(bytes) : '',
      responseType: 'base64',
    };
  });
  env.host.answer('config.getVersionInfo', {
    success: true,
    version: 'foobar2000 v2.25.8',
    foobar2000: 'foobar2000 v2.25.8',
    versionFull: 'foobar2000 v2.25.8 x64',
    is64bit: true,
    isPortable: true,
    profilePath: 'E:\\player\\profile',
    plugin: { name: 'foo_ui_webview2', version: plugin },
  });
  env.host.answer('misc.getComponentPath', {
    success: true,
    path: 'E:\\player\\components\\foo_ui_webview2',
    value: 'E:\\player\\components\\foo_ui_webview2',
  });
  env.host.answer('misc.getProfilePath', {
    success: true,
    path: 'E:\\player\\profile',
    value: 'E:\\player\\profile',
  });
  env.host.answer('misc.getFoobarPath', {
    success: true,
    path: 'E:\\player',
    value: 'E:\\player',
  });
  const order: string[] = [];
  env.host.answer('misc.exit', () => {
    order.push('exit');
    return { success: true };
  });
  const prepared: PluginTransactionStatus = {
    id: '33333333-3333-4333-8333-333333333333',
    nonce: 'a'.repeat(64),
    sha256: 'b'.repeat(64),
    directory: 'E:\\player\\components\\.wvupd\\33333333-3333-4333-8333-333333333333',
    version: '2.1.0',
    releaseSha256: candidate.sha256,
    phase: 'prepared',
    error: null,
    running: false,
    attempt: null,
  };
  let transaction: PluginTransactionStatus | null = null;
  const request = vi.fn<(path: string, body?: unknown) => Promise<unknown>>(async (path) => {
    if (path === '/plugin/status') return transaction;
    order.push(path.slice('/plugin/'.length));
    if (path === '/plugin/prepare') return prepared;
    if (path === '/plugin/start')
      return { ...prepared, phase: 'waitingExit', running: true, attempt: 'c'.repeat(64) };
    return { success: true };
  });
  const store = createStore();
  const updater = startUpdater(store, {
    host: env.host.fb,
    keys: [signer],
    nightlyKeys: [nightlySigner],
    writer: createMemoryConfigWriter(env.host.fb),
    pause: async () => {},
  });
  const backend = {
    status: atom<BackendStatus>({ phase: 'ready', version: '0.2.0', runtime: '24.16.0' }),
  };
  const service = startPluginUpdater(
    store,
    updater,
    backend,
    { request },
    { host: env.host.fb, keys: [signer], nightlyKeys: [nightlySigner], pause: async () => {} },
  );
  onTestFinished(() => {
    service.dispose();
    updater.dispose();
  });
  store.set(confirmedStartupAtom, { ...STARTUP, plugin });
  if (!stable.length) {
    await service.check();
    await vi.waitFor(() =>
      expect(store.get(service.status)).toMatchObject({
        phase: 'available',
        ...(mode === 'auto' && !tamper ? { staged: true } : {}),
      }),
    );
  }
  return {
    ...env,
    store,
    updater,
    backend,
    service,
    request,
    order,
    candidate,
    routes,
    root,
    nightlyRoot,
    publication,
    dlls: files,
    prepared,
    status: () => store.get(service.status),
    setTransaction: (value: PluginTransactionStatus) => {
      transaction = value;
    },
  };
}

describe('插件更新发起方', () => {
  it('主题没有新版时仍发现插件，只通知的模式不下载 DLL 或退出', async () => {
    const env = await setup();
    expect(env.status()).toEqual({
      phase: 'available',
      version: '2.1.0',
      sha256: env.candidate.sha256,
    });
    expect(env.order).toEqual([]);
    expect(env.host.callsTo('http.get').some((call) => String(call['url']).endsWith('.dll'))).toBe(
      false,
    );
    expect([...env.files.keys()].some((path) => path.endsWith('.dll'))).toBe(false);
  });

  it('自动模式提前下载并校验两份 DLL，但不准备、不启动、不退出宿主', async () => {
    const env = await setup('auto');
    expect(env.status()).toEqual({
      phase: 'available',
      version: '2.1.0',
      sha256: env.candidate.sha256,
      staged: true,
    });
    expect(env.order).toEqual([]);
    const paths = [...env.files.keys()].filter((path) => path.endsWith('.dll'));
    expect(paths).toHaveLength(2);
    for (const path of paths)
      expect(path).toContain(`state/plugin-${env.candidate.sha256.slice(0, 16)}/`);
  });

  it('已提前下载的候选安装时不再下载，直接准备、启动、授权、退出', async () => {
    const env = await setup('auto');
    const downloads = () =>
      env.host.callsTo('http.get').filter((call) => String(call['url']).endsWith('.dll')).length;
    expect(downloads()).toBe(2);
    await env.service.install(env.candidate.sha256);
    expect(downloads()).toBe(2);
    expect(env.status()).toEqual({ phase: 'restarting', version: '2.1.0' });
    expect(env.order).toEqual(['prepare', 'start', 'authorize', 'exit']);
  });

  it('再次检查时候选没变就不重复下载', async () => {
    const env = await setup('auto');
    await env.service.check();
    await vi.waitFor(() => expect(env.status()).toMatchObject({ staged: true }));
    expect(
      env.host.callsTo('http.get').filter((call) => String(call['url']).endsWith('.dll')),
    ).toHaveLength(2);
  });

  it('提前下载的文件哈希不符时不标记已下载，候选照常可见，安装时再如实报错', async () => {
    const env = await setup('auto', true);
    await vi.waitFor(() =>
      expect(
        env.host.callsTo('http.get').some((call) => String(call['url']).endsWith('.dll')),
      ).toBe(true),
    );
    await vi.waitFor(() =>
      expect(env.status()).toEqual({
        phase: 'available',
        version: '2.1.0',
        sha256: env.candidate.sha256,
      }),
    );
    expect(env.order).toEqual([]);
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toMatchObject({ phase: 'failed' });
    expect(env.order).toEqual([]);
  });

  it('根清单撤下全部插件候选后不再显示插件行', async () => {
    const env = await setup();
    await env.root(2, []);
    await env.service.check();
    await vi.waitFor(() => expect(env.status()).toEqual({ phase: 'off' }));
  });

  it('本地服务未就绪时只在有插件候选时提示', async () => {
    const env = await setup();
    env.store.set(env.backend.status, { phase: 'failed', reason: 'prepare', detail: '离线' });
    await vi.waitFor(() => expect(env.status()).toEqual({ phase: 'blocked', reason: 'backend' }));
    await env.root(2, []);
    await env.service.check();
    await vi.waitFor(() => expect(env.status()).toEqual({ phase: 'off' }));
  });

  it('最高版本不兼容时继续选择可达的插件版本', async () => {
    const env = await setup();
    await env.root(2, [await env.publication('2.2.0', ['0.3.0']), env.candidate]);
    await env.service.check();
    await vi.waitFor(() =>
      expect(env.status()).toMatchObject({ phase: 'available', version: '2.1.0' }),
    );
  });

  it('显式安装才下载两份 DLL，准备、就绪、授权之后才退出宿主', async () => {
    const env = await setup();
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toEqual({ phase: 'restarting', version: '2.1.0' });
    expect(env.order).toEqual(['prepare', 'start', 'authorize', 'exit']);
    const paths = [...env.files.keys()].filter((path) => path.endsWith('.dll'));
    expect(paths).toHaveLength(2);
    for (const file of env.files.values()) expect(file).toBeInstanceOf(Uint8Array);
    expect(JSON.parse(env.text('current.json') ?? '{}').frontend).toEqual({ version: CURRENT });
    const request = env.request.mock.calls.find(([path]) => path === '/plugin/prepare')?.[1];
    expect(request).toMatchObject({
      request: {
        executable: 'E:\\player\\foobar2000.exe',
        previousVersion: '2.0.0',
        theme: CURRENT,
        themeRelease: 'd'.repeat(64),
      },
    });
  });

  it('下载哈希不符时不准备、不退出，也不记为已安装', async () => {
    const env = await setup();
    env.routes.set(new URL('foo_ui_webview2.dll', env.candidate.url).href, new Uint8Array(128));
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toMatchObject({
      phase: 'failed',
      detail: expect.stringContaining('hash'),
    });
    expect(env.order).toEqual([]);
    expect([...env.files.keys()].some((path) => path.endsWith('.dll'))).toBe(false);
  });

  it('安装前重新检查根清单，撤回的候选不会继续下载', async () => {
    const env = await setup();
    await env.root(2, []);
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toMatchObject({
      phase: 'failed',
      detail: expect.stringContaining('候选已变化'),
    });
    expect(env.order).toEqual([]);
  });

  it('确认框打开后候选变化时明确报错，不安装旧候选', async () => {
    const env = await setup();
    await env.root(2, [await env.publication('2.2.0')]);
    await env.service.check();
    await vi.waitFor(() =>
      expect(env.status()).toMatchObject({ phase: 'available', version: '2.2.0' }),
    );
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toMatchObject({
      phase: 'failed',
      detail: expect.stringContaining('候选已变化'),
    });
    expect(env.order).toEqual([]);
    expect([...env.files.keys()].some((path) => path.endsWith('.dll'))).toBe(false);
  });

  it('主题已有 pending 时不覆盖它、不安装插件', async () => {
    const env = await setup();
    const frontend = { version: CURRENT, pending: { v: '0.3.0', dir: '0.3.0' } };
    env.write('current.json', JSON.stringify({ schema: 1, frontend }));
    await env.service.install(env.candidate.sha256);
    expect(env.status().phase).toBe('failed');
    expect(env.order).toEqual([]);
    expect(JSON.parse(env.text('current.json') ?? '{}').frontend).toEqual(frontend);
  });

  it('旧 ready 不能用于本次退出，失败后提交取消请求', async () => {
    const env = await setup();
    const request = env.request.getMockImplementation()!;
    env.request.mockImplementation((path, body) =>
      path === '/plugin/start'
        ? Promise.resolve({
            ...env.prepared,
            id: STARTUP.installId,
            phase: 'waitingExit',
            running: true,
            attempt: 'c'.repeat(64),
          })
        : request(path, body),
    );
    await env.service.install(env.candidate.sha256);
    expect(env.status().phase).toBe('failed');
    expect(env.order).toEqual(['prepare', 'cancel']);
    expect(env.host.callsTo('misc.exit')).toEqual([]);
  });

  it('准备期间释放后取消事务，不再启动或退出宿主', async () => {
    const env = await setup();
    const request = env.request.getMockImplementation()!;
    env.request.mockImplementation(async (path, body) => {
      const value = await request(path, body);
      if (path === '/plugin/prepare') env.service.dispose();
      return value;
    });
    await env.service.install(env.candidate.sha256);
    expect(env.order).toEqual(['prepare', 'cancel']);
    expect(env.host.callsTo('misc.exit')).toEqual([]);
  });

  it('插件准备期间暂停主题重启，主题检查排在安装交接之后', async () => {
    const env = await setup();
    const request = env.request.getMockImplementation()!;
    let release = () => {};
    const preparation = new Promise<void>((resolve) => {
      release = resolve;
    });
    env.request.mockImplementation(async (path, body) => {
      if (path === '/plugin/prepare') await preparation;
      return request(path, body);
    });
    const installing = env.service.install(env.candidate.sha256);
    await vi.waitFor(() => expect(env.store.get(env.updater.status).phase).toBe('maintenance'));
    expect(await env.updater.restart()).toBe(false);
    expect(env.host.callsTo('misc.restart')).toEqual([]);
    let checked = false;
    const checking = env.updater.check().then(() => {
      checked = true;
    });
    await Promise.resolve();
    expect(checked).toBe(false);
    release();
    await installing;
    await checking;
    expect(checked).toBe(true);
    expect(env.order).toEqual(['prepare', 'start', 'authorize', 'exit']);
  });

  it('授权请求失败时不退出宿主', async () => {
    const env = await setup();
    const request = env.request.getMockImplementation()!;
    env.request.mockImplementation((path, body) =>
      path === '/plugin/authorize'
        ? Promise.reject(new Error('执行器已结束'))
        : request(path, body),
    );
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toMatchObject({ phase: 'failed', detail: '执行器已结束' });
    expect(env.order).toEqual(['prepare', 'start', 'cancel']);
    expect(env.host.callsTo('misc.exit')).toEqual([]);
  });

  it('已回滚发行按哈希记录，后续检查不再推荐，恢复入口只定位文件', async () => {
    const env = await setup();
    env.setTransaction({ ...env.prepared, phase: 'rolledBack', error: '启动确认超时' });
    await env.service.check();
    await vi.waitFor(() =>
      expect(env.status()).toMatchObject({
        phase: 'transaction',
        transaction: { phase: 'rolledBack' },
      }),
    );
    expect(JSON.parse(env.text('state/failed-plugin-releases.json') ?? '{}').releases).toEqual([
      env.candidate.sha256,
    ]);
    await env.service.openRecovery();
    expect(env.host.callsTo('shell.showInExplorer')[0]).toMatchObject({
      path: `${env.prepared.directory}\\recover.cmd`,
    });
    expect(env.host.callsTo('misc.exit')).toEqual([]);
  });

  it('准备之后安装出错，复查后仍可更新并带着失败原因，再次安装时清除', async () => {
    const env = await setup();
    resetEventLog();
    const request = env.request.getMockImplementation()!;
    env.request.mockImplementation((path, body) =>
      path === '/plugin/authorize'
        ? Promise.reject(new Error('执行器已结束'))
        : request(path, body),
    );
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toMatchObject({ phase: 'failed', detail: '执行器已结束' });
    await env.service.check();
    const failed = {
      phase: 'available',
      version: '2.1.0',
      sha256: env.candidate.sha256,
      failure: '执行器已结束',
    };
    await vi.waitFor(() => expect(env.status()).toEqual(failed));
    expect(entries()).toEqual([
      expect.objectContaining({
        level: 'error',
        tag: 'update',
        event: 'plugin.failed',
        fields: { detail: '执行器已结束' },
      }),
    ]);
    env.request.mockImplementation(request);
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toEqual({ phase: 'restarting', version: '2.1.0' });
    await env.service.check();
    await vi.waitFor(() =>
      expect(env.status()).toEqual({
        phase: 'available',
        version: '2.1.0',
        sha256: env.candidate.sha256,
      }),
    );
  });

  it('事务被取消并留下原因时，仍有候选也显示原因，日志只记一次且已脱敏', async () => {
    const env = await setup();
    resetEventLog();
    env.setTransaction({
      ...env.prepared,
      phase: 'cancelled',
      error: 'EPERM: operation not permitted, rename C:\\player\\components\\a.dll',
    });
    for (let round = 0; round < 2; round += 1) {
      await env.service.check();
      await vi.waitFor(() =>
        expect(env.status()).toMatchObject({
          phase: 'available',
          failure: expect.stringContaining('EPERM'),
        }),
      );
    }
    expect(entries()).toEqual([
      {
        t: expect.any(Number),
        level: 'warn',
        tag: 'update',
        event: 'plugin.cancelled',
        fields: { version: '2.1.0', error: 'EPERM: operation not permitted, rename <path>' },
      },
    ]);
  });

  it('没有原因的取消不显示失败，回滚记为 error 级日志', async () => {
    const env = await setup();
    resetEventLog();
    env.setTransaction({ ...env.prepared, phase: 'cancelled', error: null });
    await env.service.check();
    await vi.waitFor(() =>
      expect(env.status()).toEqual({
        phase: 'available',
        version: '2.1.0',
        sha256: env.candidate.sha256,
      }),
    );
    expect(entries()).toEqual([]);
    env.setTransaction({ ...env.prepared, phase: 'rolledBack', error: '启动确认超时' });
    await env.service.check();
    await vi.waitFor(() => expect(entries()).toHaveLength(1));
    expect(entries()[0]).toMatchObject({ level: 'error', event: 'plugin.rolledBack' });
  });

  it('退出请求成功后宿主迟迟没有退出，复查能读到执行器的取消原因', async () => {
    const env = await setup();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    await env.service.install(env.candidate.sha256);
    expect(env.status()).toEqual({ phase: 'restarting', version: '2.1.0' });
    env.setTransaction({ ...env.prepared, phase: 'waitingExit', running: true });
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() =>
      expect(env.status()).toMatchObject({
        phase: 'transaction',
        transaction: { phase: 'waitingExit' },
      }),
    );
    env.setTransaction({
      ...env.prepared,
      phase: 'cancelled',
      error: '原宿主身份无法确认，未强制结束',
    });
    await vi.advanceTimersByTimeAsync(2000);
    await vi.waitFor(() =>
      expect(env.status()).toMatchObject({
        phase: 'available',
        failure: '原宿主身份无法确认，未强制结束',
      }),
    );
  });
});

describe('组件的每日构建', () => {
  const NIGHTLY = '99.0.0-nightly.2026123101';
  const using = { plugin: NIGHTLY, offered: REQUIRED_HOST_VERSION };

  it('渠道是每日构建时收到它，准备时交出每日构建的清单', async () => {
    const env = await setup('notify', false, {}, [], { channel: 'nightly' });
    const candidate = await env.publication(NIGHTLY);
    const root = await env.nightlyRoot(1, [candidate]);
    await env.service.check();
    await vi.waitFor(() =>
      expect(env.status()).toEqual({
        phase: 'available',
        version: NIGHTLY,
        sha256: candidate.sha256,
      }),
    );
    await env.service.install(candidate.sha256);
    const request = env.request.mock.calls.find(([path]) => path === '/plugin/prepare')?.[1];
    expect(request).toMatchObject({ root, request: { previousVersion: '2.0.0' } });
  });

  it('换到正式版渠道后可以换回较低的正式版，低于主题要求的不提供', async () => {
    const env = await setup('notify', false, {}, [], using);
    expect(env.status()).toMatchObject({ version: REQUIRED_HOST_VERSION, rollback: true });
    await env.root(2, [await env.publication('2.1.0')]);
    await env.service.check();
    await vi.waitFor(() => expect(env.status()).toEqual({ phase: 'current' }));
    await env.root(3, [await env.publication('99.0.0'), env.candidate]);
    await env.service.check();
    await vi.waitFor(() => expect(env.status()).toMatchObject({ version: '99.0.0' }));
    expect(env.status()).not.toHaveProperty('rollback');
  });

  it('渠道仍是每日构建时不提供较低的正式版', async () => {
    const env = await setup('notify', false, {}, [], using);
    await env.nightlyRoot(1, []);
    await env.updater.setChannel('nightly');
    await vi.waitFor(() => expect(env.status()).toEqual({ phase: 'current' }));
  });

  it('清单里不属于自己的版本不认', async () => {
    const env = await setup('notify', false, {}, [], { channel: 'nightly' });
    await env.root(2, [await env.publication(NIGHTLY)]);
    await env.nightlyRoot(1, [await env.publication('99.0.0')]);
    await env.service.check();
    await vi.waitFor(() => expect(env.status()).toEqual({ phase: 'off' }));
  });
});

describe('接着做没完成的更新', () => {
  const RESUME = 'state/update-resume.json';
  /** 上次重启前在用主题 0.1.0，现在的 0.2.0 还要先换组件才能装 0.3.0 */
  const from = JSON.stringify({
    schema: 1,
    theme: '0.1.0',
    plugin: STARTUP.plugin,
    target: '0.3.0',
    restarts: 0,
    last: false,
  });
  const next = {
    version: '0.3.0',
    upgradeFrom: '>=0.1.0',
    requires: { foo_ui_webview2: '>=2.1.0' },
    requiresLoader: 1,
    release: 'https://example.com/v0.3.0/release.json',
    releaseSha256: 'e'.repeat(64),
  };

  it('主题要先换组件时，下载好两份 DLL 后直接安装，不再征求同意', async () => {
    const env = await setup('notify', false, { [RESUME]: from }, [next]);
    await vi.waitFor(() => expect(env.order).toEqual(['prepare', 'start', 'authorize', 'exit']));
    expect(env.store.get(env.service.relay.status)).toMatchObject({
      phase: 'running',
      stage: 'install',
      target: '0.3.0',
    });
    expect(JSON.parse(env.text(RESUME) ?? '{}')).toMatchObject({
      theme: '0.2.0',
      plugin: '2.0.0',
      restarts: 1,
      last: false,
    });
  });

  it('组件下载不下来时停止，不退出宿主，进度随之删掉', async () => {
    const env = await setup('notify', true, { [RESUME]: from }, [next]);
    await vi.waitFor(() =>
      expect(env.store.get(env.service.relay.status)).toEqual({ phase: 'stopped' }),
    );
    expect(env.order).toEqual([]);
    await vi.waitFor(() => expect(env.files.has(RESUME)).toBe(false));
  });
});
