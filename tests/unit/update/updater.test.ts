import { atom } from 'jotai/vanilla';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rootSigner } from '../../fixtures/rootSigning.ts';
import { TEMPLATE_DIRECTORY } from '../../fixtures/templateHost.ts';
import { CURRENT, STARTUP, publishTheme, setupUpdater, text } from '../../fixtures/updaterEnv.ts';
import type { BackendBootstrap, BackendStatus } from '../../../src/update/backendBootstrap.ts';
import { ROOT_URL, sha256 } from '../../../src/update/contract.ts';
import { json } from '../../../src/update/loaderContract.ts';
import { AUTO_UPDATE, UPDATE_CHANNEL, UPDATE_MODE } from '../../../src/update/updatePrefs.ts';

const OFF = atom<BackendStatus>({ phase: 'off' });

afterEach(() => {
  vi.useRealTimers();
});

describe('前端更新器', () => {
  it('未结束或损坏的插件事务阻止检查和清理', async () => {
    const t = await setupUpdater({ files: { 'state/plugin-maintenance.json': '{' } });
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'maintenance' });
    expect(t.fetched()).toEqual([]);
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
  });
  it('下载期间出现插件事务时不提交前端 pending', async () => {
    const t = await setupUpdater({
      pause: async () => {
        t.env.write('state/plugin-maintenance.json', '{');
      },
    });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.install();
    expect(t.status()).toEqual({ phase: 'maintenance' });
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
  });
  it('确认之前不检查，也不联网', async () => {
    const t = await setupUpdater();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'off' });
    expect(t.fetched()).toEqual([]);
  });

  it('可信存储不可用时不检查、不清理，也不能开启自动更新', async () => {
    vi.useFakeTimers();
    const t = await setupUpdater({ auto: true, storageAvailable: false });
    t.confirm();
    await t.updater.check();
    await t.updater.reset();
    expect(await t.updater.setMode('auto')).toBe(false);
    await vi.advanceTimersByTimeAsync(7 * 60 * 60_000);
    expect(t.status()).toEqual({ phase: 'off', reason: 'storage' });
    expect(t.fetched()).toEqual([]);
    expect(t.env.host.callsTo('file.write')).toEqual([]);
    expect(t.env.host.callsTo('file.deleteAsync')).toEqual([]);
  });

  it('自动档手动检查装好新版本，写 pending，信任状态先于下载落盘', async () => {
    const t = await setupUpdater({ mode: 'auto' });
    await t.root(5, [await publishTheme('0.2.0')]);
    t.confirm();
    expect(t.status()).toMatchObject({ phase: 'idle', checkedAt: null });
    await t.updater.check();
    expect(t.status()).toEqual({
      phase: 'ready',
      version: '0.2.0',
      notes: { 'zh-CN': '0.2.0 的说明' },
      latest: '0.2.0',
      limit: null,
      pluginRange: null,
    });
    expect(t.pointer()).toEqual({
      schema: 1,
      frontend: { version: CURRENT, pending: { v: '0.2.0', dir: '0.2.0_abc123' } },
    });
    expect(t.env.text('fe/0.2.0_abc123/index.html')).toBe('<!doctype html><title>0.2.0</title>');
    const writes = t.env.host
      .callsTo('file.write')
      .map((params) => String(params['path']))
      .filter((path) => !path.includes('\\state\\sessions\\'));
    expect(writes[0]).toBe(`${TEMPLATE_DIRECTORY}\\state\\update-state.json`);
    expect(t.env.host.callsTo('http.get')[0]).toMatchObject({
      url: ROOT_URL,
      responseType: 'arraybuffer',
      headers: { 'Cache-Control': 'no-cache' },
    });
    expect(json(t.env.text('state/update-state.json') ?? null)).toMatchObject({
      trust: { roots: { '1': { serial: 5 } } },
    });
  });

  it('已是最新时停在空闲，记下检查时间', async () => {
    const t = await setupUpdater();
    await t.root(1, []);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'idle', checkedAt: 1000, failure: null, gaveUp: false });
  });

  it('网络、签名、序号与格式问题分别报告，不改指针', async () => {
    const t = await setupUpdater();
    t.confirm();
    t.routes.set(ROOT_URL, new Error('Send failed: TLS certificate date is invalid'));
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'clock' });
    t.routes.set(ROOT_URL, text('<html>门户</html>'));
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'malformed' });
    await t.root(5, [], {}, await rootSigner('stranger'));
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'unverified' });
    expect(t.env.files.has('state/update-state.json')).toBe(false);
    await t.root(5, []);
    await t.updater.check();
    await t.root(4, []);
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'stale' });
    await t.root(6, [], { minUpdater: 9 });
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'updater' });
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
  });

  it('更新状态损坏时停下，要求手动处理', async () => {
    const t = await setupUpdater({
      files: { 'state/update-state.json': '{"schema":1,"trust":{}}' },
    });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'state' });
    expect(t.fetched()).not.toContain(expect.stringContaining('release.json'));
  });

  it('重置写回初始状态后立刻检查，之后照常安装', async () => {
    const t = await setupUpdater({
      mode: 'auto',
      files: { 'state/update-state.json': '{"schema":1,"trust":{}}' },
    });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'state' });
    await t.updater.reset();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
    expect(json(t.env.text('state/update-state.json') ?? null)).toMatchObject({
      schema: 1,
      trust: { roots: { '1': { serial: 1 } } },
    });
  });

  it.each([
    ['截断 JSON', '{"schema":1'],
    ['空内容', ''],
    ['null', 'null'],
    ['缺少发行哈希', JSON.stringify({ schema: 1, releases: [{ v: '0.2.0' }] })],
    [
      '非法版本',
      JSON.stringify({ schema: 1, releases: [{ v: 'bad', releaseSha256: 'a'.repeat(64) }] }),
    ],
    ['非法哈希', JSON.stringify({ schema: 1, releases: [{ v: '0.2.0', releaseSha256: 'bad' }] })],
  ])('坏版本记录损坏（%s）时保留文件与指针，停止下载', async (_, saved) => {
    const t = await setupUpdater({ files: { 'state/failed-releases.json': saved } });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'failed-releases' });
    expect(t.env.text('state/failed-releases.json')).toBe(saved);
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
    expect(t.fetched()).toEqual([ROOT_URL]);
    const state = t.env.text('state/update-state.json');
    await t.updater.reset();
    expect(t.env.text('state/update-state.json')).toBe(state);
    expect(t.fetched()).toEqual([ROOT_URL]);
  });

  it('指针损坏时不通过重置清除已接受的信任状态', async () => {
    const t = await setupUpdater({ files: { 'current.json': '{broken' } });
    await t.root(3, []);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'pointer' });
    const state = t.env.text('state/update-state.json');
    await t.updater.reset();
    expect(t.env.text('state/update-state.json')).toBe(state);
    expect(t.env.text('current.json')).toBe('{broken');
  });

  it('重置前发现坏版本记录也损坏时保留原更新状态', async () => {
    const original = '{"schema":1,"trust":{}}';
    const t = await setupUpdater({
      files: {
        'state/update-state.json': original,
        'state/failed-releases.json': '{broken',
      },
    });
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'state' });
    await t.updater.reset();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'failed-releases' });
    expect(t.env.text('state/update-state.json')).toBe(original);
    expect(t.fetched()).toEqual([]);
  });

  it('有效坏版本记录按版本与发行哈希排除候选', async () => {
    const release = await publishTheme('0.2.0');
    const t = await setupUpdater({
      files: {
        'state/failed-releases.json': JSON.stringify({
          schema: 1,
          releases: [{ v: '0.2.0', releaseSha256: release.candidate['releaseSha256'] }],
        }),
      },
    });
    await t.root(1, [release]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: null });
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
    expect(t.fetched()).toEqual([ROOT_URL]);
  });

  it('插件版本挡住新版时说明要求，不下载', async () => {
    const t = await setupUpdater();
    await t.root(1, [await publishTheme('0.2.0', { requires: { foo_ui_webview2: '>=2.4.0' } })]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({
      phase: 'blocked',
      latest: '0.2.0',
      limit: 'plugin',
      pluginRange: '>=2.4.0',
    });
    expect(t.fetched()).toEqual([ROOT_URL]);
  });

  it('撤回已下载的 pending，并跳过撤回的版本', async () => {
    const pending = { v: '0.2.0', dir: '0.2.0_aaaaaa' };
    const t = await setupUpdater({
      files: {
        'current.json': JSON.stringify({ schema: 1, frontend: { version: CURRENT, pending } }),
      },
    });
    await t.root(1, [await publishTheme('0.2.0')], { revoked: ['0.2.0'] });
    t.confirm();
    await t.updater.check();
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
    expect(t.status()).toMatchObject({ phase: 'idle', failure: null });
  });

  it('同一份发行已下载成 pending 时不再下载前端包', async () => {
    const release = await publishTheme('0.2.0');
    const pending = { v: '0.2.0', dir: '0.2.0_aaaaaa' };
    const t = await setupUpdater({
      files: {
        'current.json': JSON.stringify({ schema: 1, frontend: { version: CURRENT, pending } }),
        'fe/0.2.0_aaaaaa/installed.json': JSON.stringify({
          schema: 1,
          version: '0.2.0',
          files: { 'index.html': 'f'.repeat(64) },
          releaseSha256: release.candidate['releaseSha256'],
        }),
      },
    });
    await t.root(1, [release]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
    expect(t.fetched().some((url) => url.endsWith('.zip'))).toBe(false);
  });

  it('写好指针后备好新版本的后端，备好之前不提示重启；同一份发行不重复准备', async () => {
    let finish = () => {};
    const prepareNext = vi.fn<BackendBootstrap['prepareNext']>(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const t = await setupUpdater({ backend: { status: OFF, prepareNext } });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    const installing = t.updater.install();
    await vi.waitFor(() => expect(prepareNext).toHaveBeenCalled());
    const pending = { v: '0.2.0', dir: '0.2.0_abc123' };
    expect(prepareNext.mock.calls[0]?.[1]).toEqual(pending);
    expect(t.pointer()).toMatchObject({ frontend: { pending } });
    const preparing = { phase: 'installing', version: '0.2.0', backend: true };
    expect(t.status()).toEqual(preparing);
    prepareNext.mock.calls[0]?.[2]?.({ phase: 'runtime', completed: 3, total: 22 });
    expect(t.status()).toEqual({ ...preparing, progress: { done: 3, total: 22 } });
    finish();
    await installing;
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
    expect(prepareNext).toHaveBeenCalledTimes(1);
  });

  it('后端备不好时照样提示重启，下一次检查再试', async () => {
    const prepareNext = vi.fn(async (): Promise<void> => {
      throw new Error('运行时下载失败：offline');
    });
    const t = await setupUpdater({ backend: { status: OFF, prepareNext } });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.install();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
    expect(t.pointer()).toMatchObject({ frontend: { pending: { v: '0.2.0' } } });
    prepareNext.mockResolvedValue();
    await t.updater.check();
    expect(prepareNext).toHaveBeenCalledTimes(2);
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
  });

  it('同一原因失败到上限后自动检查放弃这个版本，手动检查仍会重试', async () => {
    vi.useFakeTimers();
    const release = await publishTheme('0.2.0');
    const t = await setupUpdater({ auto: true });
    await t.root(1, [release]);
    const zipUrl = [...release.routes.keys()].find((url) => url.endsWith('.zip')) ?? '';
    t.routes.set(zipUrl, text('坏的'));
    t.confirm();
    await vi.waitFor(() => expect(t.store.get(t.updater.mode)).toBe('auto'));
    for (let round = 0; round < 3; round += 1) await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'size', gaveUp: false });
    expect(json(t.env.text('state/update-state.json') ?? null)).toMatchObject({
      failures: { '0.2.0': { size: 3 } },
    });
    const downloads = () => t.fetched().filter((url) => url === zipUrl).length;
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() =>
      expect(t.status()).toMatchObject({ phase: 'idle', failure: 'size', gaveUp: true }),
    );
    expect(downloads()).toBe(3);
    for (const [url, body] of release.routes) t.routes.set(url, body);
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
    expect(json(t.env.text('state/update-state.json') ?? null)).toMatchObject({ failures: {} });
  });

  it('开启自动更新后约 1 分钟查第一次，之后每 6 小时左右再查', async () => {
    vi.useFakeTimers();
    const t = await setupUpdater();
    await t.root(1, []);
    t.confirm();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.fetched()).toEqual([]);
    await t.updater.setMode('auto');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(t.fetched()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.fetched()).toEqual([ROOT_URL]);
    // 验签走真实的异步，等这一轮结束、排好下一次再推进时钟。
    await vi.waitFor(() => expect(t.status()).toMatchObject({ phase: 'idle', checkedAt: 1000 }));
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    expect(t.fetched()).toEqual([ROOT_URL, ROOT_URL]);
    await vi.waitFor(() => expect(t.status()).toMatchObject({ phase: 'idle' }));
    expect(t.env.host.config.get(UPDATE_MODE.key)).toBe('auto');
    await t.updater.setMode('off');
    await vi.advanceTimersByTimeAsync(7 * 60 * 60_000);
    expect(t.fetched()).toHaveLength(2);
  });

  it('释放后不再写指针', async () => {
    const t = await setupUpdater();
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    const checking = t.updater.check();
    t.updater.dispose();
    await checking;
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
  });

  it('手动检查进行中打开自动更新，之后照常排定时检查', async () => {
    vi.useFakeTimers();
    const t = await setupUpdater();
    await t.root(1, []);
    t.confirm();
    const manual = t.updater.check();
    await t.updater.setMode('auto');
    await manual;
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(t.fetched()).toEqual([ROOT_URL, ROOT_URL]));
  });

  it('另有 foobar2000 在用这个目录时停下检查与清理', async () => {
    vi.useFakeTimers();
    const t = await setupUpdater({ files: { 'fe/0.0.9/installed.json': '{}' } });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.env.tick(5_000);
    t.confirm();
    const own = `state/sessions/${STARTUP.session.sessionId}.json`;
    await vi.waitFor(() => expect(t.env.files.has(own)).toBe(true));
    t.env.tick(60_000);
    t.env.write('state/sessions/33333333-3333-4333-8333-333333333333.json', '{}');
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(t.status()).toEqual({ phase: 'shared' });
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'shared' });
    expect(t.fetched()).toEqual([]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(t.env.host.callsTo('file.deleteAsync')).toEqual([]);
  });

  it('安装期间发现共用目录，立即停止后续文件写入和指针提交', async () => {
    vi.useFakeTimers();
    let pause = async () => {};
    const t = await setupUpdater({ pause: () => pause() });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.env.tick(5_000);
    t.confirm();
    pause = async () => {
      t.env.tick(60_000);
      t.env.write('state/sessions/33333333-3333-4333-8333-333333333333.json', '{}');
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    };
    await t.updater.install();
    expect(t.status()).toEqual({ phase: 'shared' });
    expect(t.env.files.has('fe/0.2.0_abc123/assets/App.js')).toBe(false);
    expect(t.env.files.has('fe/0.2.0_abc123/installed.json')).toBe(false);
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.env.host.callsTo('file.deleteAsync')).toEqual([]);
  });

  it('启动约 10 分钟后清理不再引用的版本目录', async () => {
    vi.useFakeTimers();
    const t = await setupUpdater({ files: { 'fe/0.0.9/installed.json': '{}' } });
    t.confirm();
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(t.env.host.callsTo('file.deleteAsync')).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() =>
      expect(t.env.host.callsTo('file.deleteAsync')).toEqual([
        { paths: [`${TEMPLATE_DIRECTORY}\\fe\\0.0.9`], moveToTrash: false },
      ]),
    );
    expect(t.env.files.has('fe/0.1.0/installed.json')).toBe(true);
  });

  it.each([
    ['ready', true],
    ['connecting', false],
  ] as const)('后端状态为 %s 时清理旧的后端与运行时：%s', async (phase, cleaned) => {
    vi.useFakeTimers();
    const file = (name: string) => ({
      url: `https://example.com/${name}`,
      size: 1,
      sha256: 'b'.repeat(64),
    });
    const t = await setupUpdater({
      backend: {
        status: atom<BackendStatus>(
          phase === 'ready' ? { phase, version: '0.1.0', runtime: '24.24.0' } : { phase },
        ),
        prepareNext: async () => {},
      },
      files: {
        'fe/0.1.0/backend.json': JSON.stringify({
          format: 1,
          version: '0.1.0',
          protocol: 1,
          backend: file('be.zip'),
          runtime: file('runtime.json'),
        }),
        'be/0.1.0_aaaaaa/installed.json': JSON.stringify({
          bundleSha256: 'b'.repeat(64),
          runtime: { directory: 'rt/node-24.24.0-x64_aaaaaa' },
        }),
        'be/0.0.9_bbbbbb/installed.json': '{}',
      },
    });
    t.confirm();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.env.files.has('be/0.0.9_bbbbbb/installed.json')).toBe(!cleaned);
    expect(t.env.files.has('be/0.1.0_aaaaaa/installed.json')).toBe(true);
  });

  it('关闭档手动检查只报可更新，下载并安装才下载', async () => {
    const t = await setupUpdater();
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({
      phase: 'available',
      version: '0.2.0',
      latest: '0.2.0',
      limit: null,
      pluginRange: null,
    });
    expect(t.fetched()).toEqual([ROOT_URL]);
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
    expect(t.store.get(t.updater.catalog)).toMatchObject({ target: '0.2.0', pending: null });
    await t.updater.install();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
    expect(t.pointer()).toMatchObject({ frontend: { pending: { v: '0.2.0' } } });
    expect(t.store.get(t.updater.catalog)?.pending).toBe('0.2.0');
    t.routes.delete(ROOT_URL);
    await t.updater.check();
    expect(t.store.get(t.updater.catalog)).toBeNull();
  });

  it('仅通知档照常定时检查，有新版只提示不下载', async () => {
    vi.useFakeTimers();
    const t = await setupUpdater({ mode: 'notify' });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() =>
      expect(t.status()).toMatchObject({ phase: 'available', version: '0.2.0' }),
    );
    expect(t.fetched()).toEqual([ROOT_URL]);
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    await vi.waitFor(() => expect(t.fetched()).toEqual([ROOT_URL, ROOT_URL]));
  });

  it('模式键没有值时按旧开关推算，改模式只写新键', async () => {
    const t = await setupUpdater({ auto: true });
    await vi.waitFor(() => expect(t.store.get(t.updater.mode)).toBe('auto'));
    expect(await t.updater.setMode('notify')).toBe(true);
    expect(t.store.get(t.updater.mode)).toBe('notify');
    expect(t.env.host.config.get(UPDATE_MODE.key)).toBe('notify');
    expect(t.env.host.config.get(AUTO_UPDATE.key)).toBe(true);
  });

  it('先显示自带的更新日志，拉到根清单指向的那份后替换，取不到时保留', async () => {
    const first = {
      version: '0.1.0',
      notes: { 'zh-CN': { title: '首发', fixes: ['第一个公开版本'] } },
    };
    const remote = text(
      JSON.stringify({
        format: 1,
        entries: [first, { version: '0.2.0', notes: { en: { title: 'Fixes', fixes: ['Fixed'] } } }],
      }),
    );
    const url =
      'https://cnb.cool/foo-ui-webview2/default-theme/-/releases/download/v0.2.0/changelog.json';
    const file = { url, size: remote.length, sha256: await sha256(remote) };
    const t = await setupUpdater({
      files: { 'fe/0.1.0/changelog.json': JSON.stringify({ format: 1, entries: [first] }) },
    });
    const changelog = () => t.store.get(t.updater.changelog);
    t.confirm();
    await vi.waitFor(() => expect(changelog()?.source).toBe('bundled'));
    await t.root(1, [], { changelog: file });
    await t.updater.check();
    await vi.waitFor(() => expect(t.fetched()).toContain(url));
    await vi.waitFor(() => expect(t.store.get(t.updater.changelogFailed)).toBe(true));
    expect(changelog()?.entries.map((entry) => entry.version)).toEqual(['0.1.0']);
    t.routes.set(url, remote);
    await t.root(2, [], { changelog: file });
    await t.updater.check();
    await vi.waitFor(() => expect(changelog()?.source).toBe('remote'));
    expect(changelog()?.entries.map((entry) => entry.version)).toEqual(['0.2.0', '0.1.0']);
    expect(t.status()).toMatchObject({ phase: 'idle', failure: null });
    expect(t.store.get(t.updater.changelogFailed)).toBe(false);
    await t.root(3, [], { changelog: { ...file, sha256: 'b'.repeat(64) } });
    await t.updater.check();
    await vi.waitFor(() => expect(t.store.get(t.updater.changelogFailed)).toBe(true));
    await t.root(4, [], { changelog: file });
    await t.updater.check();
    await vi.waitFor(() => expect(t.store.get(t.updater.changelogFailed)).toBe(false));
    expect(changelog()?.source).toBe('remote');
  });

  it('立即重启交给宿主', async () => {
    const t = await setupUpdater();
    expect(await t.updater.restart()).toBe(true);
    expect(t.env.host.callsTo('misc.restart')).toHaveLength(1);
  });

  it('重启前先保存页面，保存完才交给宿主', async () => {
    let before = -1;
    const t = await setupUpdater({
      leaving: (quit) => {
        before = t.env.host.callsTo('misc.restart').length;
        return quit();
      },
    });
    expect(await t.updater.restart()).toBe(true);
    expect(before).toBe(0);
    expect(t.env.host.callsTo('misc.restart')).toHaveLength(1);
  });
});

describe('更新渠道', () => {
  const NIGHTLY = '0.1.2026123001';
  const NEWER = '0.1.2026123101';
  /** 已下载、待重启生效的版本 */
  const waiting = (current: string, version: string) => ({
    'current.json': JSON.stringify({
      schema: 1,
      frontend: {
        version: { v: current, dir: current },
        pending: { v: version, dir: `${version}_aaaaaa` },
      },
    }),
  });

  it('正式版渠道不读每日构建的清单；换到每日构建后立即备好，两边一起选最高的', async () => {
    const t = await setupUpdater({ mode: 'off' });
    await t.root(1, []);
    await t.nightly(1, [await publishTheme(NIGHTLY)]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: null });
    expect(t.fetched()).toEqual([ROOT_URL]);

    expect(await t.updater.setChannel('nightly')).toBe(true);
    expect(t.env.host.config.get(UPDATE_CHANNEL.key)).toBe('nightly');
    expect(t.status()).toMatchObject({ phase: 'ready', version: NIGHTLY });

    await t.root(2, [await publishTheme('0.2.0')]);
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'available', version: '0.2.0' });
  });

  it('两份清单的序号与信任状态分开保存，每日构建的清单重放时不接受', async () => {
    const t = await setupUpdater({ channel: 'nightly' });
    await t.root(9, []);
    await t.nightly(5, []);
    t.confirm();
    await t.updater.check();
    expect(json(t.env.text('state/update-state.json') ?? null)).toMatchObject({
      trust: { roots: { '1': { serial: 9 } } },
      nightly: { roots: { '1': { serial: 5 } } },
    });
    await t.nightly(4, [await publishTheme(NIGHTLY)]);
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'stale', nightly: true });
  });

  it('每日构建的清单取不到或不是它的钥签的：照样更新正式版，没有更新时才报失败', async () => {
    const t = await setupUpdater({ channel: 'nightly' });
    await t.root(1, []);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'status', nightly: true });
    await t.nightly(1, [await publishTheme(NIGHTLY)], {}, t.signer);
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'unverified', nightly: true });
    await t.root(2, [await publishTheme('0.2.0')]);
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'available', version: '0.2.0' });
  });

  it('两份清单一起公布：正式版渠道写明没有每日构建的，没取到时不写', async () => {
    const t = await setupUpdater({ mode: 'off' });
    const nightly = () => t.store.get(t.updater.publication);
    await t.root(1, []);
    await t.nightly(1, []);
    t.confirm();
    await t.updater.check();
    expect(nightly()).toMatchObject({ nightly: null });
    const published: unknown[] = [];
    t.store.sub(t.updater.publication, () => published.push(nightly()));
    await t.updater.setChannel('nightly');
    expect(published).toEqual([null, expect.objectContaining({ nightly: expect.any(String) })]);
    await t.nightly(2, [], {}, t.signer);
    await t.updater.check();
    expect(nightly()).not.toBeNull();
    expect(nightly()).not.toHaveProperty('nightly');
  });

  it('每日构建的钥签不了正式版本号，也撤不回正式版', async () => {
    const t = await setupUpdater({ channel: 'nightly' });
    await t.root(1, [await publishTheme('0.2.0')]);
    await t.nightly(1, [await publishTheme('0.9.0')], { revoked: ['0.2.0'] });
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'available', version: '0.2.0', latest: '0.2.0' });
  });

  it('正式版的清单吊销每日构建的钥后，不再接受它签的清单', async () => {
    const t = await setupUpdater({ channel: 'nightly' });
    await t.root(1, []);
    await t.nightly(1, [await publishTheme(NIGHTLY)]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'available', version: NIGHTLY });
    await t.root(2, [], { revokedKeys: ['n1'] });
    await t.nightly(2, [await publishTheme(NEWER)]);
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: 'unverified', nightly: true });
  });

  /** 本机装好的一份主题，来自 `published` */
  const installedCopy = (dir: string, releaseSha256: unknown) => ({
    [`fe/${dir}/installed.json`]: JSON.stringify({
      schema: 1,
      version: dir.split('_')[0],
      releaseSha256,
      files: { 'index.html': 'f'.repeat(64) },
    }),
  });
  const zips = (t: Awaited<ReturnType<typeof setupUpdater>>) =>
    t.fetched().filter((url) => url.endsWith('.zip'));

  it('换回正式版：选了渠道就备好较低的版本，重启一次换过去', async () => {
    const t = await setupUpdater({ mode: 'off', channel: 'nightly', current: NIGHTLY });
    await t.root(1, [await publishTheme('0.1.1'), await publishTheme('0.1.2')]);
    await t.nightly(1, []);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'idle', failure: null });
    await t.updater.setChannel('stable');
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.1.2' });
    expect(t.pointer()).toMatchObject({
      frontend: { version: { v: NIGHTLY }, pending: { v: '0.1.2' } },
    });
  });

  it('更高的正式版要先更新组件时，照样能换回当前组件能用的正式版', async () => {
    const t = await setupUpdater({ channel: 'nightly', current: NIGHTLY });
    const next = { requires: { foo_ui_webview2: '>=2.4.0' } };
    await t.root(1, [await publishTheme('0.1.2'), await publishTheme('0.3.0', next)]);
    await t.nightly(1, []);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'blocked', latest: '0.3.0' });
    await t.updater.setChannel('stable');
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.1.2' });
  });

  it('本机留着同一份时不下载；线上有更新的正式版时下载那一份', async () => {
    const kept = await publishTheme('0.1.2');
    const files = installedCopy('0.1.2_keptaa', kept.candidate.releaseSha256);
    const t = await setupUpdater({ channel: 'nightly', current: NIGHTLY, files });
    await t.root(1, [kept]);
    t.confirm();
    await t.updater.setChannel('stable');
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.1.2' });
    expect(t.pointer()).toMatchObject({ frontend: { pending: { dir: '0.1.2_keptaa' } } });
    expect(zips(t)).toEqual([]);

    const newer = await setupUpdater({ channel: 'nightly', current: NIGHTLY, files });
    await newer.root(1, [kept, await publishTheme('0.1.3')]);
    newer.confirm();
    await newer.updater.setChannel('stable');
    expect(newer.status()).toMatchObject({ phase: 'ready', version: '0.1.3' });
    expect(zips(newer)).toHaveLength(1);
  });

  it('断网时用本机留着的正式版换回；撤回的与启动失败过的不用', async () => {
    const releaseSha256 = 'a'.repeat(64);
    const files = {
      ...installedCopy('0.1.2_keptaa', releaseSha256),
      ...installedCopy(`${NEWER}_newera`, 'b'.repeat(64)),
    };
    const offline = async (extra: Record<string, string> = {}) => {
      const options = {
        channel: 'nightly',
        current: NIGHTLY,
        files: { ...files, ...extra },
      } as const;
      const t = await setupUpdater(options);
      t.routes.set(ROOT_URL, new Error('offline'));
      t.confirm();
      await t.updater.setChannel('stable');
      return t;
    };
    const t = await offline();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.1.2' });
    expect(t.pointer()).toMatchObject({ frontend: { pending: { dir: '0.1.2_keptaa' } } });

    const failed = { schema: 1, releases: [{ v: '0.1.2', releaseSha256 }] };
    const broken = await offline({ 'state/failed-releases.json': JSON.stringify(failed) });
    expect(broken.status()).toMatchObject({ phase: 'idle' });
    const trust = { schema: 1, roots: {}, keys: [], revokedKeys: [], revoked: ['0.1.2'] };
    const state = JSON.stringify({ schema: 1, trust, failures: {} });
    const revoked = await offline({ 'state/update-state.json': state });
    expect(revoked.status()).toMatchObject({ phase: 'idle' });
    expect(revoked.pointer()).toMatchObject({ frontend: { version: { v: NIGHTLY } } });
  });

  it('组件也是每日构建时，主题等组件先换回；断网时也不用本机留着的正式版', async () => {
    const kept = await publishTheme('0.1.2');
    const t = await setupUpdater({
      channel: 'nightly',
      current: NIGHTLY,
      plugin: '2.5.0-nightly.2026123101',
      files: installedCopy('0.1.2_keptaa', kept.candidate.releaseSha256),
    });
    await t.root(1, [kept]);
    t.confirm();
    await t.updater.setChannel('stable');
    const waits = { phase: 'blocked', limit: 'plugin', latest: '0.1.2', rollback: true };
    expect(t.status()).toMatchObject(waits);
    expect(t.pointer()).not.toHaveProperty('frontend.pending');
    // 装组件时记下目标，重启后接着换主题
    await t.updater.maintain(async () => {});
    expect(json(t.env.text('state/update-resume.json') ?? null)).toMatchObject({
      target: '0.1.2',
      last: false,
    });
    t.routes.set(ROOT_URL, new Error('offline'));
    await t.updater.install();
    expect(t.status()).toMatchObject({ phase: 'idle' });
    expect(t.pointer()).not.toHaveProperty('frontend.pending');
  });

  it('定时检查不自动换回正式版，只提示', async () => {
    const t = await setupUpdater({ mode: 'auto', current: NIGHTLY });
    await t.root(1, [await publishTheme('0.1.2')]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'available', version: '0.1.2', rollback: true });
    expect(zips(t)).toEqual([]);
  });

  it('每日构建遇到更高的正式版时按普通更新处理', async () => {
    const t = await setupUpdater({ mode: 'auto', current: NIGHTLY });
    await t.root(1, [await publishTheme('0.1.2'), await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0' });
  });

  it('离线时换回正式版，也去掉已下载的每日构建', async () => {
    const t = await setupUpdater({ channel: 'nightly', files: waiting('0.1.0', NIGHTLY) });
    t.confirm();
    t.routes.set(ROOT_URL, new Error('offline'));
    await t.updater.check();
    expect(t.pointer()).toMatchObject({ frontend: { pending: { v: NIGHTLY } } });
    await t.updater.setChannel('stable');
    expect(t.pointer()).toEqual({ schema: 1, frontend: { version: CURRENT } });
  });

  it('渠道还没读回就检查时先等它，不当作正式版去掉已下载的每日构建', async () => {
    let resolve = () => {};
    const promise = new Promise<void>((done) => (resolve = done));
    const files = waiting('0.1.0', NIGHTLY);
    const t = await setupUpdater({ channel: 'nightly', files, configRead: promise });
    await t.root(1, []);
    await t.nightly(1, []);
    t.confirm();
    const checked = t.updater.check();
    await new Promise((done) => setTimeout(done, 20));
    resolve();
    await checked;
    expect(t.pointer()).toMatchObject({ frontend: { pending: { v: NIGHTLY } } });
  });

  it('改回每日构建时，去掉已下载、版本较低的正式版', async () => {
    const t = await setupUpdater({ current: NIGHTLY, files: waiting(NIGHTLY, '0.1.2') });
    t.confirm();
    await t.updater.setChannel('nightly');
    expect(t.pointer()).toEqual({
      schema: 1,
      frontend: { version: { v: NIGHTLY, dir: NIGHTLY } },
    });
  });

  it('保存的每日构建信任状态损坏时停下，不当作没有', async () => {
    const trust = { schema: 1, roots: {}, keys: [], revokedKeys: [], revoked: [] };
    const saved = JSON.stringify({ schema: 1, trust, failures: {}, nightly: { schema: 1 } });
    const t = await setupUpdater({ files: { 'state/update-state.json': saved } });
    await t.root(1, []);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toEqual({ phase: 'manual', reason: 'state' });
    expect(t.env.text('state/update-state.json')).toBe(saved);
  });
});

describe('要重启几次的更新', () => {
  const RESUME = 'state/update-resume.json';
  const needsPlugin = () => publishTheme('0.3.0', { requires: { foo_ui_webview2: '>=2.4.0' } });

  it('主题换好后还要更新组件时，同样先征得同意并记下组件', async () => {
    const t = await setupUpdater({ mode: 'notify' });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.install();
    const restarted = t.updater.restart(true);
    expect(t.store.get(t.updater.consent)).toMatchObject({ latest: '0.2.0' });
    t.store.get(t.updater.consent)?.answer(true);
    expect(await restarted).toBe(true);
    expect(json(t.env.text(RESUME) ?? null)).toMatchObject({ last: false, component: true });
  });

  it('还差几步时先征得同意，记下进度再重启；取消不重启，也不算失败', async () => {
    const t = await setupUpdater({ mode: 'notify' });
    await t.root(1, [await needsPlugin(), await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.install();
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.2.0', limit: 'plugin' });

    const cancelled = t.updater.restart();
    expect(t.store.get(t.updater.consent)).toMatchObject({ latest: '0.3.0' });
    t.store.get(t.updater.consent)?.answer(false);
    expect(await cancelled).toBe(true);
    expect(t.store.get(t.updater.consent)).toBeNull();
    expect(t.env.text(RESUME)).toBeUndefined();
    expect(t.env.host.callsTo('misc.restart')).toEqual([]);

    const restarted = t.updater.restart();
    t.store.get(t.updater.consent)?.answer(true);
    expect(await restarted).toBe(true);
    expect(json(t.env.text(RESUME) ?? null)).toEqual({
      schema: 1,
      theme: '0.1.0',
      plugin: '2.0.0',
      target: '0.3.0',
      restarts: 0,
      done: [],
      last: false,
    });
    expect(t.env.host.callsTo('misc.restart')).toHaveLength(1);
  });

  it('一步到位的更新直接重启，不征求同意也不记', async () => {
    const t = await setupUpdater({ mode: 'notify' });
    await t.root(1, [await publishTheme('0.2.0')]);
    t.confirm();
    await t.updater.install();
    await t.updater.restart();
    expect(t.env.host.callsTo('misc.restart')).toHaveLength(1);
    expect(t.env.text(RESUME)).toBeUndefined();
  });

  it('主题在等组件更新时，装组件也记下；没有装成就删掉，主题没有别的可装时不记', async () => {
    const t = await setupUpdater();
    await t.root(1, [await needsPlugin()]);
    t.confirm();
    await t.updater.check();
    expect(t.status()).toMatchObject({ phase: 'blocked', limit: 'plugin' });
    await t.updater.maintain(async () => {});
    expect(t.env.text(RESUME)).toBeDefined();
    await expect(t.updater.maintain(() => Promise.reject(new Error('失败')))).rejects.toThrow();
    expect(t.env.text(RESUME)).toBeUndefined();

    const current = await setupUpdater();
    await current.root(1, []);
    current.confirm();
    await current.updater.check();
    await current.updater.maintain(async () => {});
    expect(current.env.text(RESUME)).toBeUndefined();
  });
});
