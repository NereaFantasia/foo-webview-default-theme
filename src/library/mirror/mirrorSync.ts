import type { LibraryGetChangesSuccess } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { evalBatchRows } from '../../host/evalBatchRows.ts';
import { settle } from '../../host/hostCall.ts';
import { readListPages, withLibraryList, type LibraryListsFace } from '../../host/libraryLists.ts';
import {
  LIBRARY_COALESCE_MS,
  onLibraryChanged,
  onLibraryStatsRefresh,
  trackPathOf,
  type LibraryEventsFace,
} from '../../host/libraryContract.ts';
import { waitForHost, type HostReadyFace } from '../../host/waitForHost.ts';
import type { Store } from '../../kit/store.ts';
import { readMirrorTrack, type MirrorTrack } from '../../server/libraryMirrorProtocol.ts';
import type { MirrorClient } from './mirrorClient.ts';

/** 整库重建时每页向宿主请求的行数，与整库曲目的分页相同 */
const REBUILD_PAGE = 2000;
/** 增量读取时每批的句柄数。宿主读取一个约需 0.25 ms，200 个约需 50 ms */
const TRACK_BATCH = 200;
/** 一次对账中变化的曲目超过该数时整库重建，不再逐批读取 */
const REBUILD_ABOVE = 3000;
/** 一次同步最多对账的轮数。达到上限仍未追平，说明媒体库持续变化，稍后再同步 */
const MAX_ROUNDS = 20;
const PENDING_RETRY_MS = 2000;
const FAILURE_RETRY_MS = 30000;
/** 多个窗口中，只有持有这把锁的窗口执行同步 */
const LOCK_NAME = 'default-theme.library-mirror';

export interface MirrorSyncFace extends HostReadyFace, LibraryEventsFace {
  library: Pick<typeof fb.library, 'getChanges' | 'getTracks'> & LibraryListsFace['library'];
  titleformat: Pick<typeof fb.titleformat, 'evalBatch'>;
}

/** 同步用到的 `navigator.locks` 方法 */
export interface MirrorLocks {
  request(name: string, callback: () => Promise<void>): Promise<unknown>;
}

export interface MirrorSyncDeps {
  readonly client: MirrorClient;
  /** 本地后端是否已连接，取自 `BackendConnection.port` */
  readonly connected: Atom<boolean>;
  readonly host?: MirrorSyncFace;
  /** 窗口之间的锁，省略时使用 `navigator.locks`。没有可用的锁或传入 null 时，视为唯一的窗口 */
  readonly locks?: MirrorLocks | null;
  /** 归并专辑用的 Title Formatting 串，空串是内置规则。值改变后整库重建，省略时视为空串 */
  readonly grouping?: Atom<string>;
}

/**
 * 同步阶段：
 * - `idle`：尚未同步，或在等待宿主的媒体库加载完成
 * - `syncing`：正在对账或重建
 * - `ready`：上一次对账时镜像已与宿主一致
 * - `failed`：最近一次同步出错，镜像不可信，稍后自动重试
 */
export type MirrorSyncPhase = 'idle' | 'syncing' | 'ready' | 'failed';

export interface MirrorSyncState {
  readonly phase: MirrorSyncPhase;
  /** 本窗口是否负责同步 */
  readonly leader: boolean;
  readonly epoch: string;
  readonly revision: number;
  readonly count: number;
  /** 镜像内容每写入一次加一，读取方据此重新读取 */
  readonly generation: number;
}

export interface LibraryMirrorSync {
  readonly state: Atom<MirrorSyncState>;
  /** 对账一次：追平宿主的修订号，必要时整库重建。同时发起的多次调用合并为一次，本窗口不负责同步或后端未连接时不执行 */
  sync(): Promise<void>;
  dispose(): void;
}

const INITIAL: MirrorSyncState = {
  phase: 'idle',
  leader: false,
  epoch: '',
  revision: 0,
  count: 0,
  generation: 0,
};

function defaultLocks(): MirrorLocks | null {
  const locks: LockManager | undefined =
    typeof navigator === 'undefined' ? undefined : navigator.locks;
  return locks ?? null;
}

function batches<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
}

function validRow(raw: unknown): MirrorTrack {
  const track = readMirrorTrack(raw);
  if (!track) throw new Error('宿主的曲目行不合格');
  return track;
}

/**
 * 把宿主的媒体库同步到本地后端的镜像。只有页面能访问宿主，因此同步在页面中执行。
 * 多个窗口经 `navigator.locks` 只保留一个同步者。四种媒体库事件按 1 秒合并后触发对账：
 * - 镜像已存在且纪元一致：`getChanges` 读取差量，`getTracks` 逐批读取变化的行，连同新修订号在一个请求中写入
 * - 其他情况（从未建立、纪元变化、修订号超出宿主的记录范围、变化过多）整库重建：在 `resync` 应答之后按 ALL 建
 *   列表快照，分页读取行，用该应答的修订号收尾。其间新增的行已在快照里，移出的不在；快照之后的变化由下一次对账
 *   报出。重建期间镜像不可读，读取方照常读取宿主
 * 设了归并字符串时，写入的每一行都带上它求出的分组串。镜像记下的归并字符串与设置不同时整库重建
 * 宿主的媒体库仍在加载（`OPERATION_PENDING`）时稍后重试。出错时记为 `failed`，间隔一段时间后自动重试
 */
export function startMirrorSync(store: Store, deps: MirrorSyncDeps): LibraryMirrorSync {
  const { client, connected } = deps;
  const host = deps.host ?? fb;
  const locks = deps.locks === undefined ? defaultLocks() : deps.locks;
  const state = atom<MirrorSyncState>(INITIAL);
  const waiter = waitForHost(host);
  let disposed = false;
  let leader = false;
  let running: Promise<void> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let offLibrary: (() => void) | undefined;
  let offStats: (() => void) | undefined;
  let releaseLock: (() => void) | undefined;
  /** 上一次校验过的归并字符串与同步实际使用的串，同一个串不重复校验 */
  let checked: { readonly pattern: string; readonly usable: string } | null = null;

  const patch = (change: Partial<MirrorSyncState>) =>
    store.set(state, { ...store.get(state), ...change });
  const wrote = () => patch({ generation: store.get(state).generation + 1 });

  function schedule(delay: number): void {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void sync();
    }, delay);
  }

  async function changesSince(params: {
    epoch?: string;
    since?: number;
  }): Promise<LibraryGetChangesSuccess | 'pending'> {
    const answer = await settle(() => host.library.getChanges(params));
    if (!answer) throw new Error('宿主没有答复媒体库变更');
    if (answer.success === false) {
      if (answer.code === 'OPERATION_PENDING') return 'pending';
      throw new Error(answer.error);
    }
    return answer;
  }

  /**
   * 这一轮同步使用的归并字符串。宿主编译失败时按内置规则同步，否则镜像记下的串与设置永远不同，会反复重建。
   * 空路径数组只编译不求值
   */
  async function usableGrouping(): Promise<string> {
    const pattern = deps.grouping ? store.get(deps.grouping) : '';
    if (pattern === '') return '';
    if (checked?.pattern === pattern) return checked.usable;
    const answer = await settle(() => host.titleformat.evalBatch(pattern, []));
    if (!answer) throw new Error('宿主没有答复归并字符串的校验');
    if (answer.success === false && answer.code !== 'INVALID_PARAMS') throw new Error(answer.error);
    checked = { pattern, usable: answer.success === false ? '' : pattern };
    return checked.usable;
  }

  /**
   * 给各行带上分组串。某一行求值失败、路径被宿主拒收或宿主读不到它的信息时，这一行不带分组串，按内置规则归并。
   * 整批调用失败时抛出：这一轮同步记为失败并稍后重试，镜像里不会只有部分行按归并字符串归并
   */
  async function withGroups(rows: MirrorTrack[], grouping: string): Promise<MirrorTrack[]> {
    if (grouping === '' || rows.length === 0) return rows;
    const values = await evalBatchRows(host, grouping, rows.map(trackPathOf));
    if (!values) throw new Error('宿主没有答复分组串');
    return rows.map((row, at) => {
      const value = values[at];
      return value?.success && value.infoAvailable !== false && value.result !== undefined
        ? { ...row, group: value.result }
        : row;
    });
  }

  async function fetchRows(handles: readonly string[], grouping: string) {
    const rows: MirrorTrack[] = [];
    const missing: string[] = [];
    for (const batch of batches(handles, TRACK_BATCH)) {
      const answer = await settle(() => host.library.getTracks(batch));
      if (!answer || answer.success === false) throw new Error('宿主没有答复曲目行');
      rows.push(...(await withGroups(answer.tracks.map(validRow), grouping)));
      missing.push(...answer.missing);
    }
    return { rows, missing };
  }

  async function rebuild(resync: LibraryGetChangesSuccess, grouping: string): Promise<void> {
    const generation = await client.rebuildBegin();
    let fetched = 0;
    // 写入后端与读取下一页并行进行，但同一时刻只有一批在写入
    let writing: Promise<void> = Promise.resolve();
    const write = async (rows: MirrorTrack[], indexFrom: number): Promise<void> => {
      await writing;
      const current = client.rebuildPut(generation, rows, indexFrom);
      current.catch(() => {});
      writing = current;
    };
    const read = await withLibraryList(host, 'ALL', '', (list) =>
      readListPages(
        host,
        list,
        REBUILD_PAGE,
        undefined,
        () => !disposed,
        async (tracks) => {
          const rows = await withGroups(tracks.map(validRow), grouping);
          await write(rows, fetched);
          fetched += rows.length;
        },
      ),
    );
    if (disposed) return;
    if (!read) throw new Error('宿主没有答复整库曲目');
    await writing;
    if (disposed) return;
    await client.rebuildCommit(generation, resync.epoch, resync.revision, grouping);
    wrote();
  }

  async function run(): Promise<void> {
    let rebuilt = false;
    // 整次对账用同一个串。设置在对账途中改变时，订阅会在本次结束后再对账一次
    const grouping = await usableGrouping();
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (disposed) return;
      const status = await client.status();
      const known = status.ready && status.epoch !== '';
      const answer = await changesSince(
        known ? { epoch: status.epoch, since: status.revision } : {},
      );
      if (answer === 'pending') {
        patch({ phase: 'idle' });
        schedule(PENDING_RETRY_MS);
        return;
      }
      const changed = answer.changed ?? [];
      const removed = answer.removed ?? [];
      const regroup = known && status.grouping !== grouping;
      if (regroup || answer.resync || changed.length + removed.length > REBUILD_ABOVE) {
        // 刚重建完宿主仍要求重建（媒体库被停用，或持续大量变化）时，继续重建没有意义
        if (rebuilt) throw new Error('宿主在重建之后仍要求重建');
        rebuilt = true;
        const resync = answer.resync ? answer : await changesSince({});
        if (resync === 'pending') {
          patch({ phase: 'idle' });
          schedule(PENDING_RETRY_MS);
          return;
        }
        await rebuild(resync, grouping);
        continue;
      }
      if (changed.length + removed.length === 0 && answer.revision === status.revision) {
        patch({
          phase: 'ready',
          epoch: status.epoch,
          revision: status.revision,
          count: status.count,
        });
        return;
      }
      const { rows, missing } = await fetchRows(changed, grouping);
      const reply = await client.apply({
        epoch: answer.epoch,
        since: status.revision,
        revision: answer.revision,
        upsert: rows,
        remove: [...removed, ...missing],
      });
      // 播放统计的刷新也推进修订号，行却没变。读取方不必重读
      if (!reply.stale && reply.changed) wrote();
    }
    schedule(LIBRARY_COALESCE_MS);
  }

  async function attempt(): Promise<void> {
    if (!leader || !store.get(connected) || !(await waiter.done) || disposed) return;
    patch({ phase: 'syncing' });
    try {
      await run();
    } catch {
      if (disposed) return;
      patch({ phase: 'failed' });
      schedule(FAILURE_RETRY_MS);
    }
  }

  function sync(): Promise<void> {
    if (disposed) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await attempt();
      } while (again && !disposed);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  function lead(): void {
    leader = true;
    patch({ leader: true });
    schedule(0);
  }

  if (locks) {
    void locks
      .request(
        LOCK_NAME,
        () =>
          new Promise<void>((resolve) => {
            if (disposed) return resolve();
            releaseLock = resolve;
            lead();
          }),
      )
      .catch(() => {});
  } else lead();
  const offConnected = store.sub(connected, () => schedule(0));
  const offGrouping = deps.grouping ? store.sub(deps.grouping, () => schedule(0)) : undefined;
  void waiter.done.then((arrived) => {
    if (!arrived || disposed) return;
    offLibrary = onLibraryChanged(host, () => schedule(LIBRARY_COALESCE_MS));
    // 播放统计的刷新也会推进宿主修订号。及时追平，重启后才能继续增量同步
    offStats = onLibraryStatsRefresh(host, () => schedule(LIBRARY_COALESCE_MS));
    schedule(0);
  });

  return {
    state: atom((get) => get(state)),
    sync,
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      offLibrary?.();
      offStats?.();
      offConnected();
      offGrouping?.();
      waiter.cancel();
      releaseLock?.();
    },
  };
}
