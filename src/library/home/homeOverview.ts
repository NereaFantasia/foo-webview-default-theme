import { fb } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import { LIBRARY_COALESCE_MS, onLibraryChanged } from '../../host/libraryContract.ts';
import { waitForHost } from '../../host/waitForHost.ts';
import type { Store } from '../../kit/store.ts';

/** 媒体库的规模；时长的单位是秒 */
export interface HomeLibrarySize {
  readonly tracks: number;
  readonly albums: number;
  readonly artists: number;
  readonly duration: number;
}

interface HomeOverviewState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed' | 'unavailable';
  /** 最近一次读到的规模；还没读到过是 null */
  readonly size: HomeLibrarySize | null;
}

export type HomeOverviewHost = Pick<typeof fb, 'on' | 'ready' | 'isAvailable'> & {
  library: Pick<typeof fb.library, 'getStats'>;
};

/**
 * 媒体库概览的数字。宿主每答一次都要遍历整库，所以只在首次需要、媒体库变化停下来与显式刷新时读
 */
export function startHomeOverview(store: Store, host: HomeOverviewHost = fb) {
  const state = atom<HomeOverviewState>({ status: 'idle', size: null });
  let disposed = false;
  let wanted = false;
  let published = false;
  let generation = 0;
  let off: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiter: ReturnType<typeof waitForHost> | undefined;
  const patch = (change: Partial<HomeOverviewState>) =>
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
    const answer = await settle(() => host.library.getStats());
    if (!current()) return;
    if (!answer || answer.success === false) return patch({ status: 'failed' });
    published = true;
    patch({
      status: 'ready',
      size: {
        tracks: answer.totalTracks,
        albums: answer.totalAlbums,
        artists: answer.totalArtists,
        duration: answer.totalDuration,
      },
    });
  }

  return {
    state,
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

export type HomeOverviewService = ReturnType<typeof startHomeOverview>;
