import { atom } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { publishTheme, setupUpdater } from '../../fixtures/updaterEnv.ts';
import type { PluginUpdateStatus } from '../../../src/update/pluginUpdater.ts';
import { startUpdateRelay } from '../../../src/update/updateRelay.ts';

const RESUME = 'state/update-resume.json';
const MAINTENANCE = 'state/plugin-maintenance.json';
/** 上次重启前在用 0.0.9，这次已换到 0.1.0 */
const saved = (fields: Record<string, unknown> = {}) => ({
  [RESUME]: JSON.stringify({
    schema: 1,
    theme: '0.0.9',
    plugin: '2.0.0',
    target: '0.3.0',
    restarts: 0,
    last: false,
    ...fields,
  }),
});

/** 组件更新由 `pluginUpdater.test.ts` 覆盖，这里只给出下载的结果，缺省没有可装的组件 */
async function setup(options: Parameters<typeof setupUpdater>[0] = {}, staged = 'none') {
  const t = await setupUpdater({ mode: 'off', ...options });
  const install = vi.fn(async () => {});
  const relay = startUpdateRelay(
    t.store,
    t.updater,
    {
      status: atom<PluginUpdateStatus>({ phase: 'off' }),
      stage: async () => staged,
      install,
    },
    t.env.host.fb.file,
  );
  onTestFinished(relay.dispose);
  return {
    ...t,
    relay,
    install,
    state: () => t.store.get(relay.status),
    restarts: () => t.env.host.callsTo('misc.restart').length,
    resume: (): unknown => JSON.parse(t.env.text(RESUME) ?? 'null'),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('更新要重启几次时的后几步', () => {
  it.each(['off', 'notify'] as const)(
    '%s 档重启后立即下载下一步并自动重启，不再征求同意',
    async (mode) => {
      const t = await setup({ mode, files: saved() });
      await t.root(1, [await publishTheme('0.3.0')]);
      t.confirm();
      await vi.waitFor(() => expect(t.restarts()).toBe(1));
      expect(t.state()).toMatchObject({
        phase: 'running',
        stage: 'restart',
        target: '0.3.0',
        confirmed: false,
      });
      expect(t.pointer()).toMatchObject({ frontend: { pending: { v: '0.3.0' } } });
      expect(t.resume()).toMatchObject({ theme: '0.1.0', restarts: 1, last: true });
      expect(t.store.get(t.updater.consent)).toBeNull();
    },
  );

  it('下一步装完仍到不了最新版时，记下后面还有', async () => {
    const t = await setup({ files: saved() });
    await t.root(1, [
      await publishTheme('0.4.0', { requires: { foo_ui_webview2: '>=2.4.0' } }),
      await publishTheme('0.3.0'),
    ]);
    t.confirm();
    await vi.waitFor(() => expect(t.restarts()).toBe(1));
    expect(t.resume()).toMatchObject({ target: '0.4.0', restarts: 1, last: false });
  });

  it('一次更新主题与组件：主题换好后接着安装组件', async () => {
    const t = await setup({ files: saved({ component: true, target: '0.1.0' }) }, 'sha');
    await t.root(1, [await publishTheme('0.1.0')]);
    t.confirm();
    await vi.waitFor(() => expect(t.install).toHaveBeenCalledExactlyOnceWith('sha'));
    expect(t.restarts()).toBe(0);
  });

  it.each([
    ['none', { phase: 'done', version: '0.1.0' }],
    ['failed', { phase: 'stopped' }],
  ])('一次更新主题与组件：组件答 %s 时结束', async (staged, state) => {
    const t = await setup({ files: saved({ component: true, target: '0.1.0' }) }, staged);
    await t.root(1, [await publishTheme('0.1.0')]);
    t.confirm();
    await vi.waitFor(() => expect(t.state()).toEqual(state));
    expect(t.install).not.toHaveBeenCalled();
  });

  it('一次更新主题与组件：主题还要再换一次时，进度里仍记着组件', async () => {
    const t = await setup({ files: saved({ component: true }) }, 'sha');
    await t.root(1, [await publishTheme('0.3.0')]);
    t.confirm();
    await vi.waitFor(() => expect(t.restarts()).toBe(1));
    expect(t.resume()).toMatchObject({ target: '0.3.0', last: false, component: true });
  });

  it('组件换回正式版后，接着把每日构建的主题换回较低的正式版', async () => {
    const theme = '0.5.2026123101';
    const files = saved({ theme, plugin: '2.5.0-nightly.2026123101', target: '0.5.2' });
    const t = await setup({ files, current: theme });
    await t.root(1, [await publishTheme('0.5.2')]);
    t.confirm();
    await vi.waitFor(() => expect(t.restarts()).toBe(1));
    expect(t.pointer()).toMatchObject({ frontend: { pending: { v: '0.5.2' } } });
    expect(t.resume()).toMatchObject({ target: '0.5.2', last: true });
  });

  it('已换上的版本逐次累加，写进下一次启动的进度', async () => {
    const done = [
      { kind: 'theme', version: '0.0.9' },
      { kind: 'plugin', version: '1.9.0-nightly.2026123101' },
    ];
    const t = await setup({ files: saved({ theme: '0.1.0', plugin: '1.9.0', done }) });
    await t.root(1, [await publishTheme('0.3.0')]);
    t.confirm();
    await vi.waitFor(() => expect(t.restarts()).toBe(1));
    const all = [...done, { kind: 'plugin', version: '2.0.0' }];
    expect(t.state()).toMatchObject({ done: all });
    expect(t.resume()).toMatchObject({ done: all });
  });

  it('最后一次重启后直接完成，不联网', async () => {
    const t = await setup({ files: saved({ last: true, target: '0.1.0' }) });
    t.confirm();
    await vi.waitFor(() => expect(t.state()).toEqual({ phase: 'done', version: '0.1.0' }));
    await vi.waitFor(() => expect(t.env.text(RESUME)).toBeUndefined());
    expect(t.fetched()).toEqual([]);
  });

  it('最后一次重启后退回了更早的版本时，不当作完成', async () => {
    const t = await setup({ files: saved({ last: true, theme: '0.2.0' }) });
    t.confirm();
    await vi.waitFor(() => expect(t.state()).toEqual({ phase: 'stopped' }));
    expect(t.fetched()).toEqual([]);
    expect(t.restarts()).toBe(0);
  });

  it('重启后两个版本都没变时停止，不联网也不再重启', async () => {
    const t = await setup({ files: saved({ theme: '0.1.0' }) });
    await t.root(1, [await publishTheme('0.3.0')]);
    t.confirm();
    await vi.waitFor(() => expect(t.state()).toEqual({ phase: 'stopped' }));
    await vi.waitFor(() => expect(t.env.text(RESUME)).toBeUndefined());
    expect(t.fetched()).toEqual([]);
    expect(t.restarts()).toBe(0);
  });

  it('自动重启满 5 次后停止，下好的版本留给用户重启', async () => {
    const t = await setup({ files: saved({ restarts: 5 }) });
    await t.root(1, [await publishTheme('0.3.0')]);
    t.confirm();
    await vi.waitFor(() => expect(t.state()).toEqual({ phase: 'stopped' }));
    expect(t.status()).toMatchObject({ phase: 'ready', version: '0.3.0' });
    expect(t.restarts()).toBe(0);
  });

  it('连不上更新服务器时停止', async () => {
    const t = await setup({ files: saved() });
    t.env.host.answer('http.get', () => hostFailure('OPERATION_FAILED', '无法连接'));
    t.confirm();
    await vi.waitFor(() => expect(t.state()).toEqual({ phase: 'stopped' }));
    expect(t.restarts()).toBe(0);
    await vi.waitFor(() => expect(t.env.text(RESUME)).toBeUndefined());
  });

  it('下载途中选「稍后继续」：下好的留着，不自动重启，之后重启要重新征得同意', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const t = await setup({ files: saved(), pause: () => held });
    await t.root(1, [
      await publishTheme('0.4.0', { requires: { foo_ui_webview2: '>=2.4.0' } }),
      await publishTheme('0.3.0'),
    ]);
    t.confirm();
    await vi.waitFor(() => expect(t.status()).toMatchObject({ phase: 'installing' }));
    // 这时直接关掉 foobar2000，下次启动仍从这里接着做
    expect(t.resume()).toMatchObject({ theme: '0.0.9' });
    t.relay.leave();
    expect(t.state()).toEqual({ phase: 'idle' });
    release();
    await vi.waitFor(() => expect(t.status()).toMatchObject({ phase: 'ready' }));
    await vi.waitFor(() => expect(t.env.text(RESUME)).toBeUndefined());
    void t.updater.restart();
    expect(t.store.get(t.updater.consent)).toMatchObject({ latest: '0.4.0' });
    expect(t.restarts()).toBe(0);
  });

  it('组件刚换完时等它确认，期间不能离开；确认后接着做', async () => {
    vi.useFakeTimers();
    const t = await setup({ files: { ...saved(), [MAINTENANCE]: '{' } });
    await t.root(1, [await publishTheme('0.3.0')]);
    t.confirm();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.state()).toMatchObject({ phase: 'running', stage: 'confirm' });
    t.relay.leave();
    expect(t.state()).toMatchObject({ phase: 'running', stage: 'confirm' });
    t.env.files.delete(MAINTENANCE);
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(t.restarts()).toBe(1));
    expect(t.state()).toMatchObject({ stage: 'restart', confirmed: true });
  });

  it('foobar2000 答应重启却没有退出时，30 秒后停止', async () => {
    vi.useFakeTimers();
    const t = await setup({ files: saved() });
    await t.root(1, [await publishTheme('0.3.0')]);
    t.confirm();
    await vi.waitFor(() => expect(t.restarts()).toBe(1));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(t.state()).toMatchObject({ phase: 'running', stage: 'restart' });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.state()).toEqual({ phase: 'stopped' });
  });

  it.each([
    ['没有记录', undefined],
    ['内容损坏', '{'],
    ['目标不是版本号', saved({ target: 3 })[RESUME]],
  ])('%s时不接着做，也不联网', async (_, content) => {
    const t = await setup({ files: content === undefined ? {} : { [RESUME]: content } });
    t.confirm();
    await vi.waitFor(() => expect(t.state()).toEqual({ phase: 'idle' }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.fetched()).toEqual([]);
    expect(t.env.text(RESUME)).toBe(content);
  });

  it('记录读不出时不接着做，也不删掉它', async () => {
    const t = await setup({ files: saved() });
    t.env.host.answer('file.read', () => hostFailure('OPERATION_FAILED', '读取失败'));
    t.confirm();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.state()).toEqual({ phase: 'idle' });
    expect(t.fetched()).toEqual([]);
    expect(t.env.text(RESUME)).toBeDefined();
  });
});
