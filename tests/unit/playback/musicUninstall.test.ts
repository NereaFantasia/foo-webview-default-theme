import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import type { PrefStorage } from '../../../src/kit/localPref.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../../../src/playback/libraryView.ts';
import { musicUninstalledAtom, startMusicUninstall } from '../../../src/playback/musicUninstall.ts';
import type { MusicStatusRead } from '../../../src/playback/musicStatus.ts';
import type { MusicPlatform } from '../../../src/server/musicObjects.ts';
import type { MusicStatusSource } from '../../../src/server/musicProtocol.ts';
import type { MusicUninstallResult } from '../../../src/server/musicUninstall.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { installFakeQueue } from '../../fixtures/fakeQueue.ts';
import { hostFailure, listParam } from '../../fixtures/hostAnswers.ts';
import { musicStatusSources } from '../../fixtures/music.ts';
import { playlistRow } from '../../fixtures/libraryRows.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

const online = (platform: MusicPlatform, id: string) => {
  const path = onlineAddress(2, { platform, id }, '320k');
  if (!path) throw new Error('ID 放不进地址');
  return makeTrack({ path, title: `${platform}${id}` });
};
const local = (name: string) => makeTrack({ path: `file://E:/Music/${name}.flac`, title: name });

/** 装一张会变的专用列表，按宿主的规则答读行与删行 */
function libraryView(host: UnitHost, initial: readonly string[]) {
  const rows = [...initial];
  const view = () => playlistRow(4, LIBRARY_VIEW_PLAYLIST, { trackCount: rows.length });
  host.answer('playlist.getAll', () => ({ success: true, playlists: [view()], count: 1 }));
  host.answer('playlist.getTracks', () => ({
    success: true,
    playlist: 4,
    playlistGuid: view().guid,
    start: 0,
    count: rows.length,
    total: rows.length,
    tracks: rows.map((path, index) => ({ index, path })),
    contentVersion: '1',
  }));
  host.answer('playlist.removeTracks', (params) => {
    const gone = new Set(listParam(params, 'items'));
    rows.splice(0, rows.length, ...rows.filter((_, index) => !gone.has(index)));
    return { success: true, contentVersion: '2' };
  });
  return rows;
}

/** 网易云由 ncm 提供，其余四个平台由 lxserver 提供 */
const SOURCES = musicStatusSources(['wy', 'tx', 'kw', 'kg', 'mg']);

function setup(
  host: UnitHost,
  answer: () => Promise<MusicUninstallResult>,
  restarted = true,
  sources: readonly MusicStatusSource[] = SOURCES,
) {
  const store = createStore();
  const state = atom<MusicStatusRead>({
    status: 'ready',
    music: {
      platforms: sources.flatMap((source) => (source.unavailable ? [] : [source.platform])),
      sources,
      ncm: 'installed',
      lx: 'ready',
      lxServer: null,
      lxHosted: true,
      unblock: false,
    },
  });
  const saved = new Map<string, string>();
  const storage: PrefStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  };
  const deps = {
    client: { uninstall: vi.fn(answer) },
    status: { refresh: vi.fn(), state },
    favorites: { retry: vi.fn() },
    restart: vi.fn(async () => restarted),
  };
  const service = startMusicUninstall(store, { ...deps, host: host.fb, storage });
  return { store, service, ...deps };
}

const DONE: MusicUninstallResult = { failed: null, restart: false };

describe('卸载在线音乐组件', () => {
  it('先停下正在播的网易云曲目，清掉队列与播放序列里网易云的行，再请后端卸载', async () => {
    const host = installFakeHost();
    host.answer('playback.getCurrentTrack', {
      success: true,
      found: true,
      track: online('wy', '1'),
    });
    host.answer('playback.stop', { success: true });
    const queue = installFakeQueue(host, [online('wy', '1'), local('a'), online('kw', '2')]);
    const rows = libraryView(host, [
      online('wy', '3').path,
      local('b').path,
      online('wy', '4').path,
      online('tx', '5').path,
    ]);
    const { store, service, client, status, favorites, restart } = setup(host, async () => DONE);

    expect(await service.uninstall('ncm', { favorites: true, sources: false })).toBeNull();
    expect(host.callsTo('playback.stop')).toHaveLength(1);
    expect(queue.items.map((item) => item.track.title)).toEqual(['a', 'kw2']);
    expect(rows).toEqual([local('b').path, online('tx', '5').path]);
    expect(client.uninstall).toHaveBeenCalledWith({
      component: 'ncm',
      favorites: true,
      sources: false,
    });
    expect(restart).not.toHaveBeenCalled();
    expect(status.refresh).toHaveBeenCalled();
    expect(favorites.retry).toHaveBeenCalled();
    expect(store.get(musicUninstalledAtom)).toBe(true);
  });

  it('卸载 lxserver 时网易云的曲目留着，正在播的本地曲目不停', async () => {
    const host = installFakeHost();
    host.answer('playback.getCurrentTrack', { success: true, found: true, track: local('a') });
    const queue = installFakeQueue(host, [online('wy', '1'), online('kg', '2')]);
    const rows = libraryView(host, [online('mg', '3').path, online('wy', '4').path]);
    const { service } = setup(host, async () => DONE);

    expect(await service.uninstall('lxserver', { favorites: false, sources: true })).toBeNull();
    expect(host.callsTo('playback.stop')).toEqual([]);
    expect(queue.items.map((item) => item.track.title)).toEqual(['wy1']);
    expect(rows).toEqual([online('wy', '4').path]);
  });

  it('装着 QQ 与酷狗时卸载 lxserver，不删 tx、kg 的曲目；没就绪的 lxserver 平台照样清', async () => {
    const host = installFakeHost();
    host.answer('playback.getCurrentTrack', { success: true, found: false });
    const queue = installFakeQueue(host, [
      online('tx', '1'),
      online('kw', '2'),
      online('kg', '3'),
      online('wy', '4'),
    ]);
    const rows = libraryView(host, [online('mg', '5').path, online('tx', '6').path]);
    const [wy, tx, kw, kg, mg] = SOURCES;
    if (!wy || !tx || !kw || !kg || !mg) throw new Error('缺平台');
    const lxDown = { unavailable: 'invalid-config' } as const;
    const sources = [
      wy,
      { ...tx, module: 'qq' },
      { ...kw, ...lxDown },
      { ...kg, module: 'kugou' },
      { ...mg, ...lxDown },
    ];
    const { service } = setup(host, async () => DONE, true, sources);

    expect(await service.uninstall('lxserver', { favorites: false, sources: false })).toBeNull();
    expect(queue.items.map((item) => item.track.title)).toEqual(['tx1', 'kg3', 'wy4']);
    expect(rows).toEqual([online('tx', '6').path]);
    expect(await service.uninstall('qq', { favorites: false, sources: false })).toBeNull();
    expect(queue.items.map((item) => item.track.title)).toEqual(['kg3', 'wy4']);
    expect(rows).toEqual([]);
  });

  it('后端要另起时等它接上；接不上答 restart，后端停在某一步时答那一步', async () => {
    const host = installFakeHost();
    host.answer('playback.getCurrentTrack', { success: true, found: false });
    installFakeQueue(host);
    libraryView(host, []);

    const restarted = setup(host, async () => ({ failed: null, restart: true }));
    expect(await restarted.service.uninstall('ncm', { favorites: false, sources: false })).toBe(
      null,
    );
    expect(restarted.restart).toHaveBeenCalledTimes(1);

    const lost = setup(host, async () => ({ failed: null, restart: true }), false);
    expect(await lost.service.uninstall('ncm', { favorites: false, sources: false })).toBe(
      'restart',
    );

    const partial = setup(host, async () => ({ failed: 'favorites' as const, restart: false }));
    expect(await partial.service.uninstall('ncm', { favorites: true, sources: false })).toBe(
      'favorites',
    );
  });

  it('清队列失败时不请后端、不记卸载过；请求本身失败时答 stop', async () => {
    const host = installFakeHost();
    host.answer('playback.getCurrentTrack', { success: true, found: false });
    host.answer('queue.get', hostFailure('internal'));
    const blocked = setup(host, async () => DONE);
    expect(await blocked.service.uninstall('ncm', { favorites: false, sources: false })).toBe(
      'queue',
    );
    expect(blocked.client.uninstall).not.toHaveBeenCalled();
    expect(blocked.store.get(musicUninstalledAtom)).toBe(false);

    installFakeQueue(host);
    libraryView(host, []);
    const failed = setup(host, () => Promise.reject(new Error('后端没答')));
    expect(await failed.service.uninstall('ncm', { favorites: false, sources: false })).toBe(
      'stop',
    );
    expect(failed.status.refresh).toHaveBeenCalled();
  });
});
