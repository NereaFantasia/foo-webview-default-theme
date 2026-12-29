import { fb } from 'foo-webview-sdk/bridge';
import type { Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { defineLocalPref, ON_OFF, type PrefStorage } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { MusicPlatform } from '../server/musicObjects.ts';
import type { MusicUninstallStep } from '../server/musicUninstall.ts';
import { readOnlineAddress } from '../server/onlineAddress.ts';
import { exclusive, LIBRARY_VIEW_PLAYLIST } from './libraryView.ts';
import type { MusicClient } from './musicClient.ts';
import type { MusicStatusService } from './musicStatus.ts';
import type { OnlineFavoritesService } from './onlineFavorites.ts';

/** 卸载的各步：页面先清队列，后端做中间几步，需要时页面再另起后端 */
export type UninstallStep = 'queue' | MusicUninstallStep | 'restart';

export interface UninstallOptions {
  /** 同时删除这个包所提供平台的收藏 */
  readonly favorites: boolean;
  /** 同时删除 lxserver 导入的音源；卸载其他包时不起作用 */
  readonly sources: boolean;
}

export interface MusicUninstallService {
  /**
   * 卸载一个来源包：从原生队列与播放序列移除它所提供平台的在线曲目，正在播的先停；再请后端卸载，
   * 需要时另起后端；最后重读在线音乐状态。答停在哪一步，null 是全部做完。停下之前已做的不恢复。
   * 包提供哪些平台按此刻的在线音乐状态算，含此刻用不了的
   */
  uninstall(component: string, options: UninstallOptions): Promise<UninstallStep | null>;
}

export const musicUninstallKey = serviceKey<MusicUninstallService>('musicUninstall');

const UNINSTALLED = defineLocalPref<boolean>({
  key: 'default-theme.music-uninstalled.v1',
  fallback: false,
  ...ON_OFF,
});

/** 卸载过任何在线音乐组件：首页的下载推荐卡从此不出 */
export const musicUninstalledAtom: Atom<boolean> = UNINSTALLED.atom;

export interface MusicUninstallFace {
  on: typeof fb.on;
  queue: Pick<typeof fb.queue, 'get' | 'remove'>;
  playlist: Pick<typeof fb.playlist, 'getAll' | 'getTracks' | 'removeTracks'>;
  player: Pick<typeof fb.player, 'getCurrentTrack' | 'stop'>;
}

export interface MusicUninstallDeps {
  readonly client: Pick<MusicClient, 'uninstall'>;
  readonly status: Pick<MusicStatusService, 'refresh' | 'state'>;
  readonly favorites: Pick<OnlineFavoritesService, 'retry'>;
  /** 后端答完卸载已经退出：另起一个并接上，答接上没有 */
  restart(): Promise<boolean>;
  readonly host?: MusicUninstallFace;
  readonly storage?: PrefStorage | null;
}

/** 专用列表正忙（起播、换址）时隔多久再试，毫秒；最多试几次 */
const BUSY_RETRY_MS = 500;
const BUSY_TRIES = 6;
/** 队列读完到删除之间换了曲，位置就不可信，要重读；最多读几轮 */
const QUEUE_ROUNDS = 5;

export function startMusicUninstall(store: Store, deps: MusicUninstallDeps): MusicUninstallService {
  const host = deps.host ?? fb;
  UNINSTALLED.load(store, deps.storage);

  const owned = (platforms: readonly MusicPlatform[], path: string | undefined) => {
    const address = path === undefined ? null : readOnlineAddress(path);
    return address !== null && platforms.includes(address.ref.platform);
  };

  async function stopCurrent(platforms: readonly MusicPlatform[]): Promise<boolean> {
    const answer = await settle(() => host.player.getCurrentTrack());
    if (answer?.success !== true) return false;
    if (!answer.found || !owned(platforms, answer.track?.path)) return true;
    return (await settle(() => host.player.stop()))?.success === true;
  }

  async function clearQueue(platforms: readonly MusicPlatform[]): Promise<boolean> {
    let shifted = 0;
    const off = host.on('playback:trackChanged', () => {
      shifted += 1;
    });
    try {
      for (let round = 0; round < QUEUE_ROUNDS; round += 1) {
        const seen = shifted;
        const answer = await settle(() => host.queue.get());
        if (answer?.success !== true) return false;
        const rows = answer.items.flatMap((item, at) => (owned(platforms, item.path) ? [at] : []));
        if (rows.length === 0) return true;
        // 读完之后换过曲，队首已出队
        if (seen !== shifted) continue;
        if ((await settle(() => host.queue.remove(rows)))?.success !== true) return false;
      }
      return false;
    } finally {
      off();
    }
  }

  // 按读到时的内容版本删：途中列表被别处改过就不删，答 false
  async function clearSequence(platforms: readonly MusicPlatform[]): Promise<boolean> {
    const all = await settle(() => host.playlist.getAll());
    if (all?.success !== true) return false;
    const list = all.playlists.find((playlist) => playlist.name === LIBRARY_VIEW_PLAYLIST);
    if (!list) return true;
    const page = await settle(() =>
      host.playlist.getTracks(list.guid, 0, Math.max(list.trackCount, 1), undefined, ['path']),
    );
    if (page?.success !== true || page.contentVersion === undefined) return false;
    const rows = page.tracks.flatMap((track, at) => (owned(platforms, track.path) ? [at] : []));
    if (rows.length === 0) return true;
    const removed = await settle(() =>
      host.playlist.removeTracks(list.guid, rows, page.contentVersion),
    );
    return removed?.success === true;
  }

  async function clearSequenceWhenFree(platforms: readonly MusicPlatform[]): Promise<boolean> {
    for (let tries = 0; tries < BUSY_TRIES; tries += 1) {
      const done = await exclusive(store, () => clearSequence(platforms));
      if (done !== 'busy') return done;
      await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
    }
    return false;
  }

  return {
    async uninstall(component, options) {
      const read = store.get(deps.status.state);
      const platforms =
        read.status === 'ready'
          ? read.music.sources
              .filter((source) => source.module === component)
              .map((source) => source.platform)
          : [];
      if (
        !(await stopCurrent(platforms)) ||
        !(await clearQueue(platforms)) ||
        !(await clearSequenceWhenFree(platforms))
      )
        return 'queue';
      UNINSTALLED.set(store, true, deps.storage);
      const result = await deps.client.uninstall({ component, ...options }).catch(() => null);
      if (!result) {
        deps.status.refresh();
        return 'stop';
      }
      if (result.restart && !(await deps.restart())) return result.failed ?? 'restart';
      deps.status.refresh();
      if (options.favorites) deps.favorites.retry();
      return result.failed;
    },
  };
}
