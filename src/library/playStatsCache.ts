import type { LibraryTrack } from 'foo-webview-sdk';
import type { fb } from 'foo-webview-sdk/bridge';
import type { Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { trackPathOf } from '../host/libraryContract.ts';
import type { Store } from '../kit/store.ts';
import type { BackendConnection } from '../server/backendConnection.ts';
import {
  LIBRARY_STATS_PAGE,
  readLibraryStatsPage,
  readLibraryStatsStatus,
  type LibraryStatsRow,
  type LibraryStatsStatus,
} from '../server/libraryStatsProtocol.ts';
import type { TrackStats } from './album-list/listSort.ts';

/** 一首的播放统计，连同读取时的路径；路径变了这一行作废 */
export type PlayStatsRow = LibraryStatsRow & TrackStats;

export interface PlayStatsBackend extends Pick<BackendConnection, 'request' | 'port'> {
  /** 缓存开关；关着时只问宿主 */
  readonly enabled?: Atom<boolean>;
  /** 开关的存档读回后兑现，之前不读缓存 */
  readonly ready?: Promise<void>;
}

interface StatsSnapshot {
  epoch: string;
  revision: number;
  readonly rows: Map<string, PlayStatsRow>;
  status: LibraryStatsStatus | null;
  reset: boolean;
  readonly changed: Set<string>;
  readonly removed: Set<string>;
}

export interface PlayStatsRead {
  readonly rows: Map<string, PlayStatsRow>;
  /** 缓存里没有，或在缓存的修订号之后变过的曲目 */
  readonly pending: readonly LibraryTrack[];
}

/** foo_playcount 的时间写成「YYYY-MM-DD HH:MM:SS」；从没播过时它答的是别的字样，一律当没有 */
export function timeOf(value: string | undefined): string {
  return value !== undefined && /^\d{4}-\d{2}-\d{2}/.test(value) ? value : '';
}

/** 缓存里的行可能缺字段，没播放过的时间可能存成 N/A 一类字样 */
function restoredRow(row: LibraryStatsRow): PlayStatsRow {
  return {
    ...row,
    added: timeOf(row.added),
    lastPlayed: timeOf(row.lastPlayed),
    firstPlayed: timeOf(row.firstPlayed),
    playCount: row.playCount ?? 0,
  };
}

/**
 * 播放统计的快照：逐曲统计与宿主修订号，存在后端的镜像库里。读取中断时保留已读完的行，下一轮只补读缺失与
 * 变化的曲目
 */
export function createPlayStatsCache(
  store: Store,
  host: { library: Pick<typeof fb.library, 'getChanges'> },
  backend: PlayStatsBackend | undefined,
) {
  let snapshot: StatsSnapshot | undefined;
  /** 上一次 `read` 核对过的曲目与统计。两者都没换时，下一次只核对变化的几首 */
  let checked:
    | {
        readonly tracks: readonly LibraryTrack[];
        readonly alive: ReadonlyMap<string, LibraryTrack>;
        readonly rows: ReadonlyMap<string, PlayStatsRow>;
        readonly pending: readonly LibraryTrack[];
      }
    | undefined;
  const connected = () =>
    !!backend &&
    store.get(backend.port) !== null &&
    (!backend.enabled || store.get(backend.enabled));
  const request = async (action: string, body?: unknown): Promise<unknown> => {
    if (!backend || !connected()) throw new Error('统计缓存未连接');
    return backend.request(`/library/stats-${action}`, body, { timeoutMs: 5000 });
  };

  async function restore(
    status: LibraryStatsStatus,
    current: () => boolean,
  ): Promise<StatsSnapshot | undefined> {
    const rows = new Map<string, PlayStatsRow>();
    if (status.ready) {
      let after = '';
      for (;;) {
        if (!current()) return undefined;
        const page = readLibraryStatsPage(
          await request('page', { generation: status.generation, after }),
        );
        if (!page || !current()) return undefined;
        for (const row of page.rows) rows.set(row.handle, restoredRow(row));
        if (page.next === null) break;
        if (page.next === after) return undefined;
        after = page.next;
      }
    }
    return {
      ...status,
      rows,
      status,
      reset: !status.ready,
      changed: new Set(),
      removed: new Set(),
    };
  }

  return {
    async read(tracks: readonly LibraryTrack[], current: () => boolean): Promise<PlayStatsRead> {
      await backend?.ready;
      if (current() && connected()) {
        try {
          const status = readLibraryStatsStatus(await request('status'));
          if (status && current() && status.generation !== snapshot?.status?.generation) {
            const restored = await restore(status, current);
            if (current()) snapshot = restored;
          }
        } catch {
          /* 无法读取持久缓存时改从宿主读取 */
        }
      }
      if (!current()) return { rows: new Map(), pending: [] };
      const previous = snapshot;
      const answer = await settle(() =>
        host.library.getChanges(
          previous?.epoch ? { epoch: previous.epoch, since: previous.revision } : {},
        ),
      );
      if (!current()) return { rows: new Map(), pending: [] };
      const known = answer && answer.success !== false;
      const next: StatsSnapshot = {
        epoch: known ? answer.epoch : '',
        revision: known ? answer.revision : 0,
        rows: new Map(known && !answer.resync ? previous?.rows : []),
        status: previous?.status ?? null,
        reset: !previous || previous.reset || !known || !!answer.resync,
        changed: new Set(previous?.changed),
        removed: new Set(previous?.removed),
      };
      const same =
        known && !answer.resync && checked?.tracks === tracks && checked.rows === previous?.rows
          ? checked
          : null;
      const alive = same?.alive ?? new Map(tracks.map((track) => [track.handle, track]));
      if (!same)
        for (const [handle, row] of next.rows) {
          const track = alive.get(handle);
          if (!track || row.path !== trackPathOf(track)) {
            next.rows.delete(handle);
            next.removed.add(handle);
          }
        }
      const moved = known ? [...(answer.changed ?? []), ...(answer.removed ?? [])] : [];
      for (const handle of moved) {
        next.rows.delete(handle);
        next.removed.add(handle);
      }
      const suspects = same
        ? [...new Set([...same.pending.map((track) => track.handle), ...moved])].flatMap(
            (handle) => alive.get(handle) ?? [],
          )
        : tracks;
      const pending = suspects.filter((track) => !next.rows.has(track.handle));
      for (const track of pending) next.changed.add(track.handle);
      snapshot = next;
      checked = { tracks, alive, rows: next.rows, pending };
      return { rows: next.rows, pending };
    },
    /** 存下已读到的行。一轮中途也可以调用，还没读到的曲目留到下一次存 */
    async save(read: PlayStatsRead, current: () => boolean): Promise<void> {
      const next = snapshot;
      if (!next || read.rows !== next.rows || !next.epoch || !current() || !connected()) return;
      try {
        const status = next.status ?? readLibraryStatsStatus(await request('status'));
        if (!status || !current()) return;
        const rows = [...next.changed].flatMap((handle) => next.rows.get(handle) ?? []);
        let result: unknown;
        if (
          !next.reset &&
          status.ready &&
          rows.length <= LIBRARY_STATS_PAGE &&
          next.removed.size <= LIBRARY_STATS_PAGE
        ) {
          if (next.revision === status.revision && rows.length === 0 && next.removed.size === 0)
            return;
          result = await request('apply', {
            generation: status.generation,
            epoch: next.epoch,
            revision: next.revision,
            rows,
            removed: [...next.removed],
          });
        } else {
          const begun = readLibraryStatsStatus(
            await request('begin', { generation: status.generation }),
          );
          if (!begun) return;
          next.status = begun;
          next.reset = true;
          if (!current()) return;
          const all = [...next.rows.values()];
          for (let at = 0; at < all.length; at += LIBRARY_STATS_PAGE) {
            if (!current()) return;
            await request('put', {
              generation: begun.generation,
              rows: all.slice(at, at + LIBRARY_STATS_PAGE),
            });
          }
          if (!current()) return;
          result = await request('commit', {
            generation: begun.generation,
            epoch: next.epoch,
            revision: next.revision,
          });
        }
        const saved = readLibraryStatsStatus(result);
        if (saved && snapshot === next && current()) {
          next.status = saved;
          next.reset = false;
          for (const row of rows) next.changed.delete(row.handle);
          next.removed.clear();
        }
      } catch {
        // 保存失败时（如其他窗口已写入或后端已重启）丢弃快照，下一轮重新读取已提交的缓存
        if (snapshot === next) snapshot = undefined;
      }
    },
  };
}
