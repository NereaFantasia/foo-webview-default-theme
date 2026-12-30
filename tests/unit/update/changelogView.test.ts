import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startChangelogView } from '../../../src/update/changelogView.ts';
import type { Changelog } from '../../../src/update/changelogFeed.ts';
import type { ChangelogCatalog } from '../../../src/update/changelog.ts';
import { confirmedStartupAtom } from '../../../src/update/loaderConfirmation.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';

const SEEN = 'defaultTheme.changelog.seen';
const STARTUP = {
  directory: 'E:\\theme',
  installId: '11111111-1111-4111-8111-111111111111',
  plugin: '2.0.0',
  session: {
    schema: 1,
    sessionId: '22222222-2222-4222-8222-222222222222',
    loader: 1,
    version: { v: '0.2.0', dir: '0.2.0' },
    skipped: [],
  },
} as const;
function entries(versions: string[]): Changelog {
  return {
    source: 'bundled',
    entries: versions.map((version) => ({
      version,
      date: null,
      notes: { en: { title: version, summary: 'Summary', items: [], fixes: [] } },
    })),
  };
}
function setup(seen?: string, current = '0.2.0') {
  const host = installFakeHost();
  if (seen) host.config.set(SEEN, seen);
  const store = createStore();
  const updater = {
    changelog: atom<Changelog | null>(null),
    catalog: atom<ChangelogCatalog | null>(null),
    check: vi.fn(async () => {}),
  };
  const view = startChangelogView(store, updater, createMemoryConfigWriter(host.fb), host.fb);
  onTestFinished(view.dispose);
  store.set(confirmedStartupAtom, {
    ...STARTUP,
    session: { ...STARTUP.session, version: { v: current, dir: current } },
  });
  return { host, store, updater, view };
}

describe('更新日志的展示生命周期', () => {
  it('首次安装建立已读基线，不弹窗、不联网', async () => {
    const { host, store, view, updater } = setup();
    store.set(updater.changelog, entries(['0.2.0']));
    await vi.waitFor(() => expect(host.config.get(SEEN)).toBe('0.2.0'));
    expect(store.get(view.opened)).toBe(false);
    expect(updater.check).not.toHaveBeenCalled();
  });

  it('升级等本版日志读回后弹一次，关闭后刷新日志不重开', async () => {
    const { host, store, view, updater } = setup('0.1.0');
    await vi.waitFor(() => expect(host.callsTo('config.get').length).toBeGreaterThan(0));
    expect(store.get(view.opened)).toBe(false);
    expect(host.config.get(SEEN)).toBe('0.1.0');
    store.set(updater.changelog, entries(['0.3.0', '0.2.0', '0.1.0']));
    await vi.waitFor(() => expect(store.get(view.opened)).toBe(true));
    expect(store.get(view.selected)).toBe('0.2.0');
    await vi.waitFor(() => expect(host.config.get(SEEN)).toBe('0.2.0'));
    expect(updater.check).not.toHaveBeenCalled();
    view.close();
    store.set(updater.changelog, entries(['0.4.0', '0.2.0']));
    expect(store.get(view.opened)).toBe(false);
  });

  it.each(['0.2.0', '0.3.0'])('已读 %s 时当前版本不弹、不降低已读版本', async (seen) => {
    const { host, store, view, updater } = setup(seen);
    store.set(updater.changelog, entries(['0.2.0']));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(store.get(view.opened)).toBe(false);
    expect(host.config.get(SEEN)).toBe(seen);
    expect(host.callsTo('config.set')).toEqual([]);
  });

  it('每日构建不弹出也不记已读；换回正式版后，没看过的那一版照常弹出', async () => {
    const nightly = '0.1.2026123001';
    const before = setup('0.1.0', nightly);
    before.store.set(before.updater.changelog, entries([nightly, '0.1.0']));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(before.store.get(before.view.opened)).toBe(false);
    expect(before.host.config.get(SEEN)).toBe('0.1.0');
    const after = setup('0.1.0', '0.1.1');
    after.store.set(after.updater.changelog, entries(['0.1.1', '0.1.0']));
    await vi.waitFor(() => expect(after.store.get(after.view.opened)).toBe(true));
  });

  it('手动打开只触发检查，默认选择可更新版；用户切换后新数据不抢选择', async () => {
    const { host, store, view, updater } = setup('0.2.0');
    await vi.waitFor(() => expect(host.callsTo('config.get').length).toBeGreaterThan(0));
    store.set(updater.changelog, entries(['0.3.0', '0.2.0', '0.1.0']));
    view.show();
    expect(updater.check).toHaveBeenCalledOnce();
    expect(store.get(view.selected)).toBe('0.2.0');
    store.set(updater.catalog, {
      context: { current: '0.2.0', plugin: '2.0.0', loader: 1, revoked: [], failed: [] },
      candidates: [],
      pending: null,
      target: '0.3.0',
    });
    expect(store.get(view.selected)).toBe('0.3.0');
    store.set(updater.catalog, null);
    expect(store.get(view.selected)).toBe('0.3.0');
    view.select('0.1.0');
    store.set(updater.changelog, entries(['0.4.0', '0.3.0', '0.2.0', '0.1.0']));
    expect(store.get(view.selected)).toBe('0.1.0');
    view.select('9.0.0');
    expect(store.get(view.selected)).toBe('0.1.0');
  });

  it('释放后晚到的日志不会弹窗或写入已读版本', async () => {
    const { host, store, view, updater } = setup('0.1.0');
    view.dispose();
    store.set(updater.changelog, entries(['0.2.0']));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(store.get(view.opened)).toBe(false);
    expect(host.config.get(SEEN)).toBe('0.1.0');
  });

  it('图片核对哈希后给出地址，同一张只取一次，取不到的下次重取，关窗时作废', async () => {
    const bytes = new TextEncoder().encode('picture');
    const sha256 = '0'.repeat(64);
    const { host, store, updater } = setup();
    const request = vi.spyOn(host.fb.http, 'request');
    const made = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:one');
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    const view = startChangelogView(store, updater, createMemoryConfigWriter(host.fb), host.fb);
    onTestFinished(view.dispose);
    const answer = (body: Uint8Array<ArrayBuffer>) =>
      request.mockResolvedValueOnce({ status: 200, body: body.buffer } as never);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const file = {
      url: 'https://a.b/x.webp',
      size: bytes.length,
      sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(''),
      width: 4,
      height: 3,
    };
    answer(bytes);
    expect(await view.picture({ ...file, sha256 })).toBeNull();
    answer(bytes);
    expect(await Promise.all([view.picture(file), view.picture(file)])).toEqual([
      'blob:one',
      'blob:one',
    ]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(made).toHaveBeenCalledOnce();
    view.close();
    await vi.waitFor(() => expect(revoked).toHaveBeenCalledWith('blob:one'));
  });
});
