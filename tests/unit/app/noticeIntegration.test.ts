import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { sourcedNotices } from '../../../src/app/noticeIntegration.ts';
import type { AppleAccount } from '../../../src/playback/appleMusic.ts';
import type { MusicComponentsState } from '../../../src/playback/musicComponents.ts';
import type { MusicPlatform } from '../../../src/server/musicObjects.ts';
import type { MusicComponentEntry, NcmComponentState } from '../../../src/server/ncmComponent.ts';
import type { PluginTransactionStatus } from '../../../src/server/pluginProtocol.ts';
import type { DownloadState } from '../../../src/track/download/downloads.ts';
import { DOWNLOAD_PREFS } from '../../../src/track/download/prefs.ts';
import type { DownloadItem } from '../../../src/track/download/records.ts';
import type { PluginUpdateStatus } from '../../../src/update/pluginUpdater.ts';
import type { UpdateMode } from '../../../src/update/updatePrefs.ts';

const IDLE: DownloadState = { items: [], paused: false, halted: null, stopped: {}, active: null };

const waiting = (platform: MusicPlatform, id: string): DownloadItem => ({
  id: `${platform}:${id}`,
  track: {
    ref: { platform, id },
    title: '晴天',
    subtitle: null,
    artists: [],
    album: null,
    durationMs: null,
    artwork: null,
    qualities: [],
    access: null,
  },
  status: 'waiting',
  at: 0,
});

function setup() {
  const store = createStore();
  const status = atom<PluginUpdateStatus>({ phase: 'current' });
  const mode = atom<UpdateMode>('notify');
  const account = atom<AppleAccount>({ status: 'unknown' });
  const state = atom<DownloadState>(IDLE);
  const modules = atom<MusicComponentsState>({ status: 'unknown' });
  const notices = sourcedNotices({
    plugin: { status },
    mode,
    apple: { account },
    downloads: { state },
    modules: { state: modules },
  });
  DOWNLOAD_PREFS.set(store, { ...store.get(DOWNLOAD_PREFS.atom), enabled: true }, null);
  return { store, status, mode, account, state, modules, read: () => store.get(notices) };
}

describe('sourcedNotices', () => {
  it('一切正常时没有消息', () => {
    expect(setup().read()).toEqual([]);
  });

  it('组件有新版本：可以换回正式版、更新方式是手动检查时不提醒；装过没成的照样说明', () => {
    const { store, status, mode, read } = setup();
    const available = { phase: 'available', version: '2.5.0', sha256: '' } as const;
    store.set(status, available);
    expect(read()).toEqual([{ kind: 'pluginAvailable', params: { version: '2.5.0' } }]);
    store.set(status, { ...available, rollback: true });
    expect(read()).toEqual([]);
    store.set(status, available);
    store.set(mode, 'off');
    expect(read()).toEqual([]);
    store.set(status, { ...available, failure: 'boom' });
    expect(read()).toEqual([
      { kind: 'pluginFailed', params: { version: '2.5.0' }, detail: 'info.pluginNotInstalled' },
    ]);
  });

  it('组件安装的结果：回滚了与没有恢复完分开报，装好的不报', () => {
    const { store, status, read } = setup();
    const after = (phase: PluginTransactionStatus['phase']) => {
      const transaction = {
        id: 'a',
        nonce: '',
        sha256: '',
        directory: '',
        phase,
        version: '2.5.0',
        releaseSha256: '',
        error: null,
        running: false,
        attempt: null,
      };
      store.set(status, { phase: 'transaction', transaction });
      return read().map(({ kind }) => kind);
    };
    expect(after('rolledBack')).toEqual(['pluginFailed']);
    expect(after('needsRepair')).toEqual(['pluginUnrepaired']);
    expect(after('committed')).toEqual([]);
  });

  it('Apple Music 登录过期才提醒，没登录不提醒', () => {
    const { store, account, read } = setup();
    store.set(account, { status: 'signed-out' });
    expect(read()).toEqual([]);
    store.set(account, { status: 'expired' });
    expect(read()).toEqual([{ kind: 'loginExpired' }]);
  });

  it('下载停下且还有曲目在等时说明原因；用户自己暂停、没有曲目在等、关掉下载时不报', () => {
    const { store, state, read } = setup();
    const items = [waiting('wy', '1')];
    store.set(state, { ...IDLE, items, paused: true });
    expect(read()).toEqual([]);
    store.set(state, { ...IDLE, items, halted: 'full' });
    expect(read()).toEqual([{ kind: 'downloadsPaused', detail: 'info.downloadsFull' }]);
    store.set(state, { ...IDLE, halted: 'full' });
    expect(read()).toEqual([]);
    store.set(state, { ...IDLE, items, halted: 'full' });
    DOWNLOAD_PREFS.set(store, { ...store.get(DOWNLOAD_PREFS.atom), enabled: false }, null);
    expect(read()).toEqual([]);
  });

  it('一个平台停下写平台与原因，几个平台停下只写个数；停下的平台没有曲目在等时不报', () => {
    const { store, state, read } = setup();
    const stopped = { wy: 'authentication', tx: 'rate-limited' } as const;
    store.set(state, { ...IDLE, items: [waiting('wy', '1'), waiting('kg', '2')], stopped });
    expect(read()).toEqual([
      {
        kind: 'downloadsPartlyPaused',
        params: { platform: 'NetEase Cloud Music' },
        detail: 'download.stop.authentication',
      },
    ]);
    store.set(state, { ...IDLE, items: [waiting('wy', '1'), waiting('tx', '2')], stopped });
    expect(read()).toEqual([
      {
        kind: 'downloadsPartlyPaused',
        params: { count: 2 },
        detail: 'info.downloadsPlatforms',
      },
    ]);
    store.set(state, { ...IDLE, items: [waiting('kg', '2')], stopped });
    expect(read()).toEqual([]);
  });

  describe('在线音乐模块的更新', () => {
    const module = (
      name: string,
      update: Partial<NcmComponentState> | null,
      installed: string | null = '1.0.0',
    ): MusicComponentEntry => ({
      name,
      package: null,
      phase: installed ? 'installed' : 'missing',
      received: 0,
      failure: null,
      installed,
      update: update && { package: null, phase: 'missing', received: 0, failure: null, ...update },
    });
    const available = (modules: string) => ({ kind: 'moduleAvailable', params: { modules } });
    const ready = (modules: string) => ({ kind: 'moduleReady', params: { modules } });

    it('可以换回正式版的模块不当作新版本提醒，下载后照常提醒重启', () => {
      const { store, mode, modules, read } = setup();
      store.set(mode, 'notify');
      const back = { ...module('qq', {}, '0.1.2026123001'), revert: true as const };
      store.set(modules, { status: 'ready', components: [back] });
      expect(read()).toEqual([]);
      const downloaded = { ...module('qq', { phase: 'installed' }), revert: true as const };
      store.set(modules, { status: 'ready', components: [downloaded] });
      expect(read()).toEqual([ready('QQ Music')]);
    });

    it('仅提醒时几个模块合成一条；手动检查时不提醒；没有新版本与没装的不算', () => {
      const { store, mode, modules, read } = setup();
      expect(read()).toEqual([]);
      const components = [
        module('qq', {}),
        module('ncm', {}),
        module('kugou', null),
        module('bilibili', null, null),
      ];
      store.set(modules, { status: 'ready', components });
      expect(read()).toEqual([available('NetEase Cloud Music and QQ Music')]);
      store.set(mode, 'off');
      expect(read()).toEqual([]);
    });

    it('自动时只提醒没下成的；下载途中不提醒', () => {
      const { store, mode, modules, read } = setup();
      store.set(mode, 'auto');
      const show = (update: Partial<NcmComponentState>) => {
        store.set(modules, { status: 'ready', components: [module('qq', update)] });
        return read();
      };
      expect(show({})).toEqual([]);
      expect(show({ phase: 'downloading' })).toEqual([]);
      expect(show({ failure: 'download' })).toEqual([available('QQ Music')]);
    });

    it('已下载的不论更新方式都提醒重启；新版本加载不了、已退回旧版本时不提醒', () => {
      const { store, mode, modules, read } = setup();
      const components = [module('qq', { phase: 'installed' }), module('ncm', {})];
      store.set(modules, { status: 'ready', components });
      expect(read()).toEqual([ready('QQ Music'), available('NetEase Cloud Music')]);
      store.set(mode, 'off');
      expect(read()).toEqual([ready('QQ Music')]);
      const broken = module('qq', { phase: 'installed', failure: 'load' });
      store.set(modules, { status: 'ready', components: [broken] });
      expect(read()).toEqual([]);
    });
  });
});
