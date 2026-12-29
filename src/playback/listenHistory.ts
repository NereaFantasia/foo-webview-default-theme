import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import { trackOrigin } from '../host/trackOrigin.ts';
import { defineLocalPref, ON_OFF } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import {
  BackendRequestError,
  type BackendConnection,
  type BackendRequestOptions,
} from '../server/backendConnection.ts';
import {
  readListenCount,
  readListenRecent,
  readListenStats,
  type ListenEntry,
  type ListenRecentRequest,
  type ListenStats,
} from '../server/listenHistoryProtocol.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import type { OnlineFailuresService } from './onlineFailures.ts';
import { onlineInfoOf, onlineRefOf, onlineTracksAtom } from './onlineTracks.ts';
import { sourceOfTrack } from './autoplayTail.ts';

/** 后端没连上时先留在内存里的条数上限，超出时丢最早的 */
const PENDING_LIMIT = 500;

export const LISTEN_LOCAL_KEY = 'default-theme.listen-history.local.v1';
export const LISTEN_ONLINE_KEY = 'default-theme.listen-history.online.v1';

const localPref = defineLocalPref<boolean>({
  key: LISTEN_LOCAL_KEY,
  fallback: false,
  ...ON_OFF,
});

const onlinePref = defineLocalPref<boolean>({
  key: LISTEN_ONLINE_KEY,
  fallback: true,
  ...ON_OFF,
});

/** 是否记本地歌曲的播放，缺省不记 */
export const listenLocalAtom: Atom<boolean> = localPref.atom;
/** 是否记在线歌曲的播放，缺省记 */
export const listenOnlineAtom: Atom<boolean> = onlinePref.atom;

export function setListenLocal(store: Store, on: boolean): void {
  localPref.set(store, on);
}

export function setListenOnline(store: Store, on: boolean): void {
  onlinePref.set(store, on);
}

/** 收听记录里最近的几条，新到旧；后端没连上或答复不是记录的形状时抛出 */
export async function readRecentListens(
  backend: Pick<BackendConnection, 'request'>,
  request: ListenRecentRequest,
  options?: BackendRequestOptions,
): Promise<readonly ListenEntry[]> {
  const entries = readListenRecent(await backend.request('/history/recent', request, options));
  if (!entries) throw new Error('收听记录的答复无效');
  return entries;
}

/** 一次播放记成的一条；网络电台一类的外部流、开关关着的那一类曲目不记，答 null */
function entryOf(store: Store, track: Track, at: number): ListenEntry | null {
  const origin = trackOrigin(track.path);
  if (origin === 'stream' || !store.get((origin === 'online' ? onlinePref : localPref).atom))
    return null;
  const playing = sourceOfTrack(store, track);
  const source =
    playing && playing.kind !== 'library'
      ? { kind: playing.kind, subject: playing.subject, name: playing.name }
      : null;
  if (origin !== 'online')
    return {
      at,
      track: { kind: 'local', path: track.path, subsong: track.subsong },
      title: track.title,
      artists: track.artists,
      album: track.album,
      duration: track.duration,
      source,
    };
  const ref = onlineRefOf(track.path);
  if (!ref) return null;
  // 占位地址的标签不可靠，展示信息取已取到的那份；还没取到时只记身份
  const info = onlineInfoOf(track.path, store.get(onlineTracksAtom));
  return {
    at,
    track: { kind: 'online', ref },
    title: info?.title ?? '',
    artists: info?.artists.map((artist) => artist.name) ?? [],
    album: info?.album?.title ?? '',
    duration: info?.durationMs ? info.durationMs / 1000 : 0,
    source,
  };
}

export interface ListenHistoryService {
  /** 本地服务报告收听记录没有落盘：文件打不开，本次运行记下的在退出后丢失。连上本地服务后读一次 */
  readonly unsaved: Atom<boolean>;
  /** 占用；本地服务没连上或答复无效时抛出 */
  usage(): Promise<ListenStats>;
  /** 这首在线曲目记了几次播放；本地服务没连上或答复无效时抛出 */
  count(ref: MusicRef): Promise<number>;
  /** 删掉全部收听记录；失败时抛出 */
  clear(): Promise<void>;
  dispose(): void;
}

/**
 * 本机收听记录：fb2k 每计一次播放（`playback:itemPlayed`），就把这一首记进后端。后端没连上或请求没送到时
 * 先留在内存里，连上后按先后补写。后端答记录无效（400）的那条丢掉并记进运行日志，写库失败的留到下次再送
 */
export function startListenHistory(
  store: Store,
  backend: Pick<BackendConnection, 'port' | 'request'>,
  host: Pick<typeof fb, 'on'> = fb,
  now: () => number = Date.now,
  failures?: Pick<OnlineFailuresService, 'checkListen'>,
): ListenHistoryService {
  localPref.load(store);
  onlinePref.load(store);
  const pending: { entry: ListenEntry; keep: ReturnType<OnlineFailuresService['checkListen']> }[] =
    [];
  const unsaved = atom(false);
  let sending = false;
  let writing: Promise<unknown> | null = null;
  let clearing: Promise<void> | null = null;
  let disposed = false;

  async function usage(): Promise<ListenStats> {
    const stats = readListenStats(await backend.request('/history/stats', {}));
    if (!stats) throw new Error('收听记录的占用答复无效');
    if (!disposed) store.set(unsaved, !stats.saved);
    return stats;
  }

  async function flush() {
    if (sending || clearing) return;
    sending = true;
    try {
      while (!disposed && !clearing && pending[0] && store.get(backend.port) !== null) {
        const item = pending[0];
        const keep =
          typeof item.keep === 'boolean' ? item.keep : await item.keep().catch(() => true);
        if (disposed || clearing || store.get(backend.port) === null) return;
        if (pending[0] !== item) continue;
        if (!keep) {
          pending.shift();
          continue;
        }
        try {
          writing = backend.request('/history/add', item.entry);
          await writing;
        } catch (error) {
          if (!(error instanceof BackendRequestError && error.status === 400)) return;
          log.warn('backend', 'history.rejected', { error: error.message });
        } finally {
          writing = null;
        }
        if (pending[0] === item) pending.shift();
      }
    } finally {
      sending = false;
    }
  }

  const offPlayed = host.on('playback:itemPlayed', (track) => {
    const entry = entryOf(store, track, now());
    if (!entry) return;
    // 先记下计数时刻和播放来源，再核对失败。后发的本地曲目也按原顺序写入
    const keep =
      entry.track.kind === 'online' && failures
        ? failures.checkListen(entry.track.ref, entry.at)
        : true;
    pending.push({ entry, keep });
    if (pending.length > PENDING_LIMIT) pending.shift();
    void flush();
  });
  function connected() {
    if (store.get(backend.port) === null) return;
    void flush();
    usage().catch(() => {});
  }
  const offPort = store.sub(backend.port, connected);
  connected();
  return {
    unsaved,
    usage,
    async count({ platform, id }) {
      const count = readListenCount(
        await backend.request('/history/count', { ref: { platform, id } }),
      );
      if (count === null) throw new Error('播放次数的答复无效');
      return count;
    },
    clear() {
      if (clearing) return clearing;
      // 已经发出的写入要先结束。只有清空成功才撤掉旧计数，清空期间新来的留到之后写
      const previous = new Set(pending);
      clearing = (async () => {
        await writing?.catch(() => {});
        if (disposed) throw new Error('收听记录服务已关闭');
        await backend.request('/history/clear', {});
        while (pending[0] && previous.has(pending[0])) pending.shift();
      })().finally(() => {
        clearing = null;
        void flush();
      });
      return clearing;
    },
    dispose() {
      disposed = true;
      offPlayed();
      offPort();
    },
  };
}

export const listenHistoryKey = serviceKey<ListenHistoryService>('listenHistory');
