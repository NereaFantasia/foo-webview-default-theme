import type { LibraryTrack } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { hasPlaycountComponent } from '../host/installedComponents.ts';
import { waitForHost, type HostReadyFace } from '../host/waitForHost.ts';
import type { Store } from '../kit/store.ts';
import {
  onLibraryStatsRefresh,
  trackPathOf,
  type LibraryEventsFace,
} from '../host/libraryContract.ts';
import type { TrackStats } from './album-list/listSort.ts';
import type { TableTrack } from '../table/tableItems.ts';
import {
  createPlayStatsCache,
  timeOf,
  type PlayStatsBackend,
  type PlayStatsRow,
} from './playStatsCache.ts';

export type { PlayStatsBackend, PlayStatsRow } from './playStatsCache.ts';

/**
 * 取数分批：foo_playcount 的字段只能按曲目逐首求值，整库几万首要分批。头一批取这么多，之后按量到的耗时换算，
 * 让每批在宿主主线程上占 `BATCH_TARGET_MS` 上下；批量夹在上下限之间
 */
export const FIRST_BATCH = 200;
export const BATCH_TARGET_MS = 40;
export const BATCH_MIN = 100;
export const BATCH_MAX = 4000;
/** 路径校验拒绝整批时，拆批定位最多增加的请求数 */
const MAX_RECOVERY_CALLS = 128;

/**
 * 五个字段拼成一个串求值，按竖线切开：添加时间（没有就退到文件修改时间）、最近播放、首次播放、播放次数、评分
 * 时间与数字里都不会有竖线。不用 `evalFieldsBatch`：它的行在 SDK 的声明里与字段表交叉成了 `never`，读不出
 * 类型可靠的值
 */
const PATTERN =
  '$if2(%added%,%last_modified%)|[%last_played%]|[%first_played%]|$if2(%play_count%,0)|[%rating%]';

export interface PlayStatsState {
  /** 装没装 foo_playcount；null 是还没探过或探不出 */
  readonly available: boolean | null;
  /** 按曲目 handle 存统计，没取过为 null。每轮结束统一发布成功行，未读到的曲目不填零 */
  readonly byHandle: ReadonlyMap<string, PlayStatsRow> | null;
  /** 这一份统计对应的曲目代次，见 `LibraryTracksState.generation` */
  readonly generation: number;
  readonly loading: boolean;
  readonly probeFailed: boolean;
  readonly readFailed: boolean;
}

const INITIAL: PlayStatsState = {
  available: null,
  byHandle: null,
  generation: 0,
  loading: false,
  probeFailed: false,
  readFailed: false,
};
const stateAtom = atom<PlayStatsState>(INITIAL);

export const playStatsAtom: Atom<PlayStatsState> = atom((get) => get(stateAtom));

/** 组件清单确认未安装 foo_playcount 时提醒；尚未读取或读取失败时不下结论 */
export const playcountMissingAtom: Atom<boolean> = atom(
  (get) => get(stateAtom).available === false,
);

/** 把一首的统计并进曲目；统计里的空串是没有，不并 */
export function withStats<T extends object>(
  track: T,
  extra: TrackStats | undefined,
): T & Pick<TableTrack, 'added' | 'lastPlayed' | 'playCount'> {
  return extra
    ? {
        ...track,
        added: extra.added || undefined,
        lastPlayed: extra.lastPlayed || undefined,
        playCount: extra.playCount,
      }
    : track;
}

export interface PlayStatsFace extends HostReadyFace {
  config: Pick<typeof fb.config, 'getComponents'>;
  titleformat: Pick<typeof fb.titleformat, 'evalBatch'>;
  library: Pick<typeof fb.library, 'getChanges'>;
  /** 订库事件的入口；缺省时只按调用方的代次取统计，不跟踪 hook 刷新 */
  on?: LibraryEventsFace['on'] | undefined;
}

export interface PlayStatsOptions {
  /** 存统计的后端；没给时统计只留在页面内存 */
  readonly backend?: PlayStatsBackend | undefined;
  readonly now?: () => number;
}

export interface PlayStatsService {
  /** 安装状态与曲目无关；组件清单读成功后复用结果，失败后可重试。同时调用的共用一次读取 */
  probe(): Promise<void>;
  /**
   * 取这一份曲目的统计，缓存里有、且宿主修订号之后没变过的曲目不问宿主。同一代次取过就不再取，正在取时
   * 返回进行中的那一轮；新的一代让旧的作废
   */
  fetch(tracks: readonly LibraryTrack[], generation: number): Promise<void>;
  dispose(): void;
}

/** PATTERN 求出的一行按竖线切开；时间答不出时各字段当没有，次数读不出是 0，评分只认 1 到 5 */
function statsRowOf(track: LibraryTrack, result: string): PlayStatsRow {
  const [added, lastPlayed, firstPlayed, count, rating] = result.split('|');
  const plays = Number.parseInt(count ?? '', 10);
  const stars = Number(rating);
  return {
    handle: track.handle,
    path: trackPathOf(track),
    success: true,
    added: timeOf(added),
    lastPlayed: timeOf(lastPlayed),
    firstPlayed: timeOf(firstPlayed),
    playCount: Number.isSafeInteger(plays) && plays > 0 ? plays : 0,
    ...(Number.isInteger(stars) && stars >= 1 && stars <= 5 ? { rating: stars } : {}),
  };
}

export function startPlayStats(
  store: Store,
  host: PlayStatsFace = fb,
  options: PlayStatsOptions = {},
): PlayStatsService {
  const now = options.now ?? (() => performance.now());
  const cache = createPlayStatsCache(store, host, options.backend);
  store.set(stateAtom, INITIAL);
  let disposed = false;
  let probing: Promise<void> | null = null;
  let asked = 0;
  let round = 0;
  let running: Promise<void> | null = null;
  // 一轮进行中又来了 hook 刷新：这一轮结束后按修订号再补读一次
  let again = false;
  // 最近一次 fetch 的曲目与代次；hook 刷新按它补读
  let last: { tracks: readonly LibraryTrack[]; generation: number } | null = null;
  const update = (change: Partial<PlayStatsState>) =>
    store.set(stateAtom, { ...store.get(stateAtom), ...change });

  async function sync(tracks: readonly LibraryTrack[], generation: number): Promise<void> {
    const mine = ++round;
    const current = () => !disposed && mine === round;
    update({ loading: true, readFailed: false });
    const read = await cache.read(tracks, current);
    if (!current()) return;
    const { rows } = read;
    let recoveryCalls = MAX_RECOVERY_CALLS;
    async function readBatch(batch: readonly LibraryTrack[]): Promise<boolean> {
      if (!current()) return false;
      const answer = await settle(() =>
        host.titleformat.evalBatch(PATTERN, batch.map(trackPathOf)),
      );
      if (!current() || !answer) return false;
      if (answer.success === false) {
        if (answer.code !== 'PERMISSION_DENIED') return false;
        // 宿主先校验整批路径；隔离受限曲目，其他曲目仍按原路径交给宿主检查
        if (batch.length > 1 && recoveryCalls >= 2) {
          recoveryCalls -= 2;
          const middle = Math.floor(batch.length / 2);
          return (
            (await readBatch(batch.slice(0, middle))) && (await readBatch(batch.slice(middle)))
          );
        }
        return true;
      }
      answer.results.forEach((row, at) => {
        const track = batch[at];
        if (!track || !row.success || row.infoAvailable === false || row.result === undefined)
          return;
        rows.set(track.handle, statsRowOf(track, row.result));
      });
      return true;
    }
    let size = FIRST_BATCH;
    for (let start = 0; start < read.pending.length;) {
      const batch = read.pending.slice(start, start + size);
      const began = now();
      if (!(await readBatch(batch))) break;
      start += batch.length;
      const elapsed = Math.max(1, now() - began);
      size = Math.min(
        BATCH_MAX,
        Math.max(BATCH_MIN, Math.round((batch.length * BATCH_TARGET_MS) / elapsed)),
      );
    }
    if (!current()) return;
    const readFailed = read.pending.some((track) => !rows.has(track.handle));
    if (readFailed) asked = 0;
    update({
      ...(rows.size > 0 || tracks.length === 0 ? { byHandle: rows, generation } : {}),
      loading: false,
      readFailed,
    });
    void cache.save(read, current);
  }

  function run(tracks: readonly LibraryTrack[], generation: number): Promise<void> {
    last = { tracks, generation };
    const task: Promise<void> = sync(tracks, generation).finally(() => {
      if (running !== task) return;
      running = null;
      if (!again || disposed || !last) return;
      again = false;
      void run(last.tracks, last.generation);
    });
    running = task;
    return task;
  }

  /** hook 刷新只改播放统计，按修订号补读变化的曲目；还没发布过统计时不读，取回来的本来就是新值 */
  function refreshChanged(): void {
    if (disposed || !last || store.get(stateAtom).byHandle === null) return;
    if (running) again = true;
    else void run(last.tracks, last.generation);
  }

  // 先等宿主就绪再订：SDK 在桥未装入时会静默丢掉订阅且晚注入不补，订早了就永远收不到
  let offStats: (() => void) | undefined;
  const waiter = waitForHost(host);
  void waiter.done.then((arrived) => {
    if (disposed || !arrived) return;
    const on = host.on;
    // `fb.on` 不依赖 this，字面量包住仍指向同一个订阅入口
    if (on) offStats = onLibraryStatsRefresh({ on }, refreshChanged);
  });

  async function readComponents(): Promise<void> {
    const answer = await settle(() => host.config.getComponents());
    if (disposed) return;
    if (!answer || answer.success === false) {
      probing = null;
      update({ probeFailed: true });
      return;
    }
    update({ available: hasPlaycountComponent(answer.components), probeFailed: false });
  }

  return {
    probe() {
      if (disposed) return Promise.resolve();
      probing ??= readComponents();
      return probing;
    },
    fetch(tracks, generation) {
      if (disposed) return Promise.resolve();
      if (generation === asked) return running ?? Promise.resolve();
      asked = generation;
      return run(tracks, generation);
    },
    dispose() {
      disposed = true;
      waiter.cancel();
      offStats?.();
    },
  };
}
