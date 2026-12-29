import { fb } from 'foo-webview-sdk/bridge';
import type { RecentLibraryTrack } from 'foo-webview-sdk';
import { atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import { waitForHost } from '../../host/waitForHost.ts';
import type { Store } from '../../kit/store.ts';
import { albumsAtom } from '../albums.ts';
import {
  albumGroupsAtom,
  albumKeyOf,
  groupedAlbumKeyOf,
  LIBRARY_COALESCE_MS,
  onLibraryChanged,
  type Album,
  type AlbumGroups,
} from '../../host/libraryContract.ts';
import { HOME_ALBUM_COUNT } from './homeModel.ts';

export const HOME_RECENT_LIMIT = 300;

interface HomeRecentState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed' | 'unavailable' | 'disabled' | 'missing';
  readonly tracks: readonly RecentLibraryTrack[];
  readonly limited: boolean;
}

export interface HomeRecentAlbum {
  readonly album: Album;
  /** 这张专辑最近一次添加曲目的时刻，Unix 毫秒 */
  readonly added: number;
}

/** `%added%` 是本地时间的「YYYY-MM-DD hh:mm:ss」；读不出时答 NaN */
function addedTime(added: string): number {
  const [day = '', time = '00:00:00'] = added.trim().split(/\s+/);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T${time}`) : Number.NaN;
}

/** 宿主已按添加时间倒序；同一专辑只保留首次出现的位置，不接收缺少或读不出添加时间的行 */
export function homeRecentAlbums(
  tracks: readonly RecentLibraryTrack[],
  albums: readonly Album[],
  groups: AlbumGroups | null,
): HomeRecentAlbum[] {
  const catalog = new Map(albums.map((album) => [albumKeyOf(album), album]));
  const found = new Set<string>();
  const result: HomeRecentAlbum[] = [];
  for (const track of tracks) {
    const added = addedTime(track.added ?? '');
    if (Number.isNaN(added)) continue;
    const key = groupedAlbumKeyOf(track, groups);
    const album = key && catalog.get(key);
    if (!album || found.has(key)) continue;
    found.add(key);
    result.push({ album, added });
    if (result.length === HOME_ALBUM_COUNT) break;
  }
  return result;
}

export type HomeRecentHost = Pick<typeof fb, 'library' | 'on' | 'ready' | 'isAvailable'>;

export function startHomeRecent(store: Store, host: HomeRecentHost = fb) {
  const state = atom<HomeRecentState>({
    status: 'idle',
    tracks: [],
    limited: false,
  });
  const albums = atom((get) =>
    homeRecentAlbums(get(state).tracks, get(albumsAtom).albums, get(albumGroupsAtom)),
  );
  let disposed = false;
  let wanted = false;
  let published = false;
  let generation = 0;
  let off: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiter: ReturnType<typeof waitForHost> | undefined;
  const patch = (change: Partial<HomeRecentState>) =>
    store.set(state, { ...store.get(state), ...change });

  let held = 0;
  let stale = false;

  function invalidate() {
    if (disposed) return;
    if (published && held > 0) {
      stale = true;
      return;
    }
    generation += 1;
    clearTimeout(timer);
    // 已显示过内容时在后台重读，读到前照旧显示，不出骨架
    const quiet = published;
    timer = setTimeout(() => void load(quiet), LIBRARY_COALESCE_MS);
  }

  async function load(quiet: boolean) {
    if (disposed) return;
    wanted = true;
    const mine = ++generation;
    const current = () => !disposed && mine === generation;
    clearTimeout(timer);
    waiter?.cancel();
    if (!quiet) patch({ status: 'loading' });
    const waiting = waitForHost(host);
    waiter = waiting;
    const arrived = await waiting.done;
    waiting.cancel();
    if (!current()) return;
    if (!arrived) return patch({ status: 'unavailable' });
    off ??= onLibraryChanged(host, invalidate);
    const enabled = await settle(() => host.library.isEnabled());
    if (!current()) return;
    if (!enabled || enabled.success === false) return patch({ status: 'failed' });
    if (!enabled.enabled) return patch({ status: 'disabled', tracks: [] });
    const answer = await settle(() => host.library.getRecentlyAdded(HOME_RECENT_LIMIT, 'added'));
    if (!current()) return;
    if (!answer || answer.success === false) return patch({ status: 'failed' });
    published = true;
    if (answer.fallback || answer.sortBy !== 'added')
      return patch({ status: 'missing', tracks: [], limited: false });
    patch({
      status: 'ready',
      tracks: answer.tracks,
      limited: answer.total > answer.tracks.length,
    });
  }

  return {
    state,
    albums,
    activate() {
      if (!wanted) void load(false);
    },
    refresh: () => load(false),
    /**
     * 首页正被看着时调用，不再被看着时调用返回的函数。被看着期间读到的新内容留到不被看着时才换上，
     * 用户正在看、正在操作的条目不会跟着变
     */
    hold() {
      held += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        held -= 1;
        if (held > 0 || !stale) return;
        stale = false;
        invalidate();
      };
    },
    dispose() {
      disposed = true;
      generation += 1;
      clearTimeout(timer);
      waiter?.cancel();
      off?.();
    },
  };
}

export type HomeRecentService = ReturnType<typeof startHomeRecent>;
