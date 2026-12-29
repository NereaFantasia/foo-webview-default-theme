import { fb } from 'foo-webview-sdk/bridge';
import { atom, type createStore } from 'jotai/vanilla';
import { waitForHost } from '../../host/waitForHost.ts';
import { albumsAtom } from '../albums.ts';
import {
  LIBRARY_COALESCE_MS,
  albumGroupsAtom,
  onLibraryChanged,
} from '../../host/libraryContract.ts';
import { takeDailyPicks, type HomePick } from './homeDailyPicks.ts';
import { libraryTracksAtom, type LibraryTracksService } from '../libraryTracks.ts';
import { playStatsAtom, type PlayStatsService } from '../playStats.ts';
import { EMPTY_HOME_STATISTICS, homeStatistics, type HomeStatistics } from './homeModel.ts';

export interface HomeFeedState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed' | 'unavailable';
  readonly available: boolean | null;
  readonly statistics: HomeStatistics;
  /** 今日精选，随统计一起定下 */
  readonly daily: readonly HomePick[];
  readonly unreadCount: number;
  readonly failure: 'components' | 'library' | 'albums' | 'statistics' | null;
}

const INITIAL: HomeFeedState = {
  status: 'idle',
  available: null,
  statistics: EMPTY_HOME_STATISTICS,
  daily: [],
  unreadCount: 0,
  failure: null,
};

/** 播放统计仍在读取时为真，依赖统计的几行先显示骨架。未安装播放统计组件时这几行不显示，也不占位 */
export function feedLoading(state: Pick<HomeFeedState, 'status' | 'available'>): boolean {
  return state.available !== false && (state.status === 'idle' || state.status === 'loading');
}

export type HomeFeedHost = Pick<typeof fb, 'on' | 'ready' | 'isAvailable'>;

/**
 * 启动首页的播放统计。统计由播放统计服务读取与缓存，首页按它算各行；统计显示后，播放统计与媒体库变化在后台重算，
 * 曲目、专辑与统计都没换、日期也没变时不重算。
 * 首页正被看着时算好的结果留到不被看着时才换上（见 `hold`），正在操作的条目不会因播放事件而移动
 */
export function startHomeFeed(
  store: ReturnType<typeof createStore>,
  tracks: Pick<LibraryTracksService, 'want' | 'retry'>,
  stats: Pick<PlayStatsService, 'probe' | 'fetch'>,
  host: HomeFeedHost = fb,
) {
  const state = atom<HomeFeedState>(INITIAL);
  let disposed = false;
  let generation = 0;
  let probeGeneration = 0;
  let wanted = false;
  let releaseTracks: (() => void) | undefined;
  let connected = false;
  let computing = false;
  let published = false;
  let probing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiter: ReturnType<typeof waitForHost> | undefined;
  let held = 0;
  /** 最近一次用来计算的输入 */
  let inputs: readonly unknown[] = [];
  /** 首页被看着期间算好、还没换上的统计 */
  let pending: (() => void) | undefined;
  const offs: (() => void)[] = [];
  const patch = (change: Partial<HomeFeedState>) =>
    store.set(state, { ...store.get(state), ...change });

  function invalidate() {
    if (disposed || !wanted) return;
    generation += 1;
    computing = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void compute();
    }, LIBRARY_COALESCE_MS);
    if (published && !probing) patch({ status: 'ready' });
  }

  /** 随日期变的几项（今日精选、那年今日）过了零点就过时，换曲时顺带核对 */
  function checkDay() {
    if (published && inputs.at(-1) !== new Date().toDateString()) invalidate();
  }

  /** `force` 时总向统计服务再要一次这一代；上一轮有曲目没读到时，服务借此重读它们 */
  async function compute(force = false) {
    const source = store.get(libraryTracksAtom);
    const catalog = store.get(albumsAtom);
    if (
      disposed ||
      !wanted ||
      !connected ||
      probing ||
      timer !== undefined ||
      store.get(state).available !== true ||
      computing
    )
      return;
    if (source.status === 'failed') return patch({ status: 'failed', failure: 'library' });
    if (catalog.status === 'failed') return patch({ status: 'failed', failure: 'albums' });
    if (source.status !== 'ready' || catalog.status !== 'ready') return;
    const mine = ++generation;
    computing = true;
    if (!published) patch({ status: 'loading' });
    const rows = [...source.byHandle.values()];
    const before = store.get(playStatsAtom);
    if (force || before.generation !== source.generation || before.byHandle === null)
      await stats.fetch(rows, source.generation);
    if (disposed || mine !== generation) return;
    computing = false;
    const after = store.get(playStatsAtom);
    const byHandle = after.generation === source.generation ? after.byHandle : null;
    const today = new Date().toDateString();
    const next = [source.byHandle, catalog.albums, byHandle, store.get(albumGroupsAtom), today];
    // 上一次以失败收场的照常重算，失败的提示才会撤掉
    const settled = published && store.get(state).failure === null;
    if (settled && next.every((value, at) => value === inputs[at])) return;
    inputs = next;
    const show = () => {
      const unreadCount = byHandle
        ? rows.filter((track) => !byHandle.has(track.handle)).length
        : rows.length;
      if (rows.length > 0 && unreadCount === rows.length)
        return patch({ status: 'failed', failure: 'statistics', unreadCount });
      published = true;
      const now = Date.now();
      const groups = store.get(albumGroupsAtom);
      const result = homeStatistics(catalog.albums, rows, byHandle ?? new Map(), groups, now);
      patch({
        status: 'ready',
        unreadCount,
        failure: null,
        statistics: result,
        daily: takeDailyPicks(result.pickPool, catalog.albums, now),
      });
    };
    if (published && held > 0) pending = show;
    else show();
  }

  async function refresh() {
    if (disposed) return;
    wanted = true;
    generation += 1;
    const mine = ++probeGeneration;
    clearTimeout(timer);
    timer = undefined;
    computing = false;
    published = false;
    pending = undefined;
    probing = true;
    waiter?.cancel();
    const waiting = waitForHost(host);
    waiter = waiting;
    patch({ status: 'loading', failure: null });
    const arrived = await waiting.done;
    waiting.cancel();
    if (disposed || mine !== probeGeneration) return;
    if (!arrived) {
      probing = false;
      return patch({ status: 'unavailable' });
    }
    if (!connected) {
      connected = true;
      offs.push(onLibraryChanged(host, invalidate));
      offs.push(host.on('playback:trackChanged', checkDay));
    }
    await stats.probe();
    if (disposed || mine !== probeGeneration) return;
    probing = false;
    const { available } = store.get(playStatsAtom);
    if (available === null) return patch({ status: 'failed', failure: 'components' });
    patch({ available, status: available ? 'loading' : 'ready', unreadCount: 0 });
    if (!available) return;
    // 探测可能重新执行（见 `probeGeneration`）。整库曲目只登记一次，dispose 时才释放
    releaseTracks ??= tracks.want();
    if (store.get(libraryTracksAtom).status === 'failed') await tracks.retry();
    if (disposed || mine !== probeGeneration) return;
    await compute(true);
  }

  // 统计服务换上了新的一份（hook 刷新补读、别的页面取了新一代）时马上重算：这一份已经读完，不必再等合并窗口。
  // 首页自己取数时由 compute 接着算，合并窗口里已有待算的一轮时由那一轮算
  let seenStats = store.get(playStatsAtom).byHandle;
  const offStats = store.sub(playStatsAtom, () => {
    const { byHandle } = store.get(playStatsAtom);
    if (byHandle === seenStats) return;
    seenStats = byHandle;
    if (wanted && !computing) void compute();
  });
  const offTracks = store.sub(libraryTracksAtom, () => {
    if (!wanted) return;
    if (published || computing) invalidate();
    else void compute();
  });
  const offAlbums = store.sub(albumsAtom, () => {
    if (!wanted) return;
    if (published || computing) invalidate();
    else void compute();
  });
  return {
    state,
    activate() {
      if (!wanted) void refresh();
    },
    refresh,
    /**
     * 首页正被看着时调用，不再被看着时调用返回的函数。被看着期间算好的统计留到不被看着时才换上，
     * 用户正在看、正在操作的条目不会跟着变
     */
    hold() {
      held += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        held -= 1;
        if (held > 0 || !pending) return;
        const show = pending;
        pending = undefined;
        show();
      };
    },
    dispose() {
      disposed = true;
      pending = undefined;
      generation += 1;
      probeGeneration += 1;
      clearTimeout(timer);
      waiter?.cancel();
      releaseTracks?.();
      releaseTracks = undefined;
      offTracks();
      offAlbums();
      offStats();
      offs.forEach((off) => off());
    },
  };
}

export type HomeFeedService = ReturnType<typeof startHomeFeed>;
