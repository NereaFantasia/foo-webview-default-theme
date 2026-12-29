import { settle } from '../host/hostCall.ts';
import { createPlaylist } from '../host/hostPlaylists.ts';
import type { Store } from '../kit/store.ts';
import { insertedRowsIn } from '../nav/navHistory.ts';
import {
  positionsOf,
  readListHandles,
  type HostList,
  type LibraryListsFace,
} from '../host/libraryLists.ts';
import { replaceAndPlayList, type LibraryViewFace } from '../playback/libraryView.ts';
import { LIBRARY_SOURCE } from '../playback/playbackSource.ts';
import type { TrackActionsService } from '../track/trackActions.ts';
import type { TrackMenuHandlers } from '../track/trackMenuEntries.ts';

/**
 * 选中的行少于这么多时仍按路径交出。路径逐条校验约 0.06 ms，建表并读回整份 handle 在 10 万首的库上估计约 0.7 秒，
 * 只在大批量时划算
 */
export const TABLE_LIST_MIN = 2000;

export type TableListFace = LibraryViewFace & LibraryListsFace;

/** 表格里选中的行 */
export interface TableRows {
  /** 表格这一份结果的代次：结果换了，列表跟着换 */
  readonly generation: number;
  /** 这一份结果的查询 */
  readonly query: string;
  /** 选中的行，按表格次序 */
  readonly handles: readonly string[];
}

/**
 * 表格的这一份结果在宿主的列表。第一次要用时按同一串查询建表（不排序）并读回整份 handle，之后留着，结果换了才
 * 释放重建。选中的行按 handle 换成列表里的位置，所以与表格的排序、方向和分组无关；有一首不在列表里（库刚变过）时
 * 不播、不发送
 */
export interface TableList {
  /** 选中的行整份换进专用列表，从第一首起播 */
  play(rows: TableRows): Promise<boolean>;
  /** 选中的行加到 `guid` 那张列表末尾；`guid` 为 null 时先以 `name` 新建一张 */
  send(rows: TableRows, guid: string | null, name: string): Promise<boolean>;
  dispose(): void;
}

interface Held {
  readonly generation: number;
  readonly query: string;
  readonly ready: Promise<{ readonly list: HostList; readonly handles: string[] } | null>;
}

export function startTableList(
  store: Store,
  host: TableListFace,
  current: () => boolean,
): TableList {
  let held: Held | null = null;
  let disposed = false;
  const live = () => !disposed && current();

  async function build(query: string): Promise<Awaited<Held['ready']>> {
    const made = await settle(() => host.library.createList(query, ''));
    if (!made || made.success === false) return null;
    const list = { listId: made.listId, total: made.total };
    const handles = await readListHandles(host, list, live);
    if (handles) return { list, handles };
    await settle(() => host.library.releaseList(list.listId));
    return null;
  }

  function release(entry: Held): void {
    void entry.ready.then((got) => got && settle(() => host.library.releaseList(got.list.listId)));
  }

  async function locate(rows: TableRows): Promise<{ listId: string; indices: number[] } | null> {
    if (!live() || rows.handles.length === 0) return null;
    if (!held || held.generation !== rows.generation || held.query !== rows.query) {
      if (held) release(held);
      held = { generation: rows.generation, query: rows.query, ready: build(rows.query) };
    }
    const entry = held;
    const got = await entry.ready;
    if (!got) {
      if (held === entry) held = null;
      return null;
    }
    const indices = positionsOf(got.handles, rows.handles);
    return live() && indices ? { listId: got.list.listId, indices } : null;
  }

  async function newPlaylist(name: string): Promise<string | null> {
    const created = await createPlaylist(host, name);
    return created && created.success !== false ? created.guid : null;
  }

  return {
    async play(rows) {
      const at = await locate(rows);
      return !!at && replaceAndPlayList(host, at.listId, at.indices, at.indices.length, 0, live);
    },
    async send(rows, guid, name) {
      const at = await locate(rows);
      if (!at) return false;
      const target = guid ?? (await newPlaylist(name));
      if (!target) return false;
      const inserted = guid ? insertedRowsIn(store, guid) : undefined;
      const added = await settle(() =>
        host.library.addListToPlaylist(at.listId, at.indices, target, inserted),
      );
      return !!added && added.success !== false;
    },
    dispose() {
      disposed = true;
      if (held) release(held);
      held = null;
    },
  };
}

/**
 * 选中的行多时，播放与发送改按表格的列表加入；行少时为 null，照旧按路径。下一首与入队仍按路径：宿主没有按列表
 * 入队的接口。忙碌、失败提示与播放来源由 `actions` 管，与按路径时相同
 */
export function tableRowHandlers(
  actions: Pick<TrackActionsService, 'playWith' | 'command' | 'sendWith'>,
  list: TableList,
  rows: TableRows | null,
  name: string,
): Pick<TrackMenuHandlers, 'play' | 'sendTo' | 'sendToNew'> | null {
  if (!rows || rows.handles.length < TABLE_LIST_MIN) return null;
  return {
    play: () => void actions.playWith(() => list.play(rows), LIBRARY_SOURCE),
    sendTo: (target) =>
      void actions.sendWith(() => list.send(rows, target.guid, name), target, rows.handles.length),
    sendToNew: () => void actions.command(() => list.send(rows, null, name)),
  };
}
