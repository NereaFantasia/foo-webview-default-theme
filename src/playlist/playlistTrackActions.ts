import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { createPlaylist } from '../host/hostPlaylists.ts';
import type { EnqueuePlace } from '../host/queueCommands.ts';
import { briefNoticeAtom } from '../kit/briefNotice.ts';
import type { Store } from '../kit/store.ts';
import { placeInSequence, type PlaySequenceFace } from '../playback/playSequence.ts';
import { insertedRowsIn } from '../nav/navHistory.ts';
import { countRows, type SelectionRanges } from '../table/rangeSelection.ts';
import { createUndoOffers } from '../track/playlistUndo.ts';
import { MAIN_COMMANDS } from './playlistActions.ts';
import type { PlaylistSelectionService } from './playlistSelection.ts';
import { playlistsAtom } from '../playback/playlists.ts';
import { collectHandles, HANDLE_PAGE, type TrackRef } from './selectionHandles.ts';

/**
 * 内联发送的行数上限。超过就改调宿主的「发送到播放列表…」对话框，由它在内部复制，不把几万条路径塞过桥
 */
export const SEND_TO_INLINE_LIMIT = 2000;
/** 追加到末尾：宿主把超过当前行数的位置截到末尾，不必先读行数 */
const APPEND = 0x7fffffff;

export interface PlaylistTrackActionsFace {
  on: typeof fb.on;
  playlist: Pick<
    typeof fb.playlist,
    | 'getActive'
    | 'getCount'
    | 'removeSelectedTracks'
    | 'sort'
    | 'shuffle'
    | 'reverse'
    | 'reorder'
    | 'getSelection'
    | 'undo'
    | 'redo'
    | 'getTracks'
    | 'insertTracks'
    | 'create'
  > &
    PlaySequenceFace['playlist'];
  queue: Pick<typeof fb.queue, 'getCount' | 'insertNext'>;
  player: PlaySequenceFace['player'];
  menu: Pick<typeof fb.menu, 'runMainMenuCommand'>;
}

export interface PlaylistTrackActionsDeps {
  readonly selection: Pick<PlaylistSelectionService, 'settle'>;
}

export interface PlaylistTrackActions {
  /** 最近一次命令宿主没办成；下一次办成时收起 */
  readonly failedAtom: Atom<boolean>;
  dismissFailure(): void;
  /**
   * 移除选中的曲目：按宿主那份选中删，十万行选中也是一次调用。先等选中推给宿主落地，没落地就不发
   * 锁定的列表宿主答失败，按失败提示；Delete 键要静默，由调用方先按锁挡掉
   */
  remove(guid: string): Promise<boolean>;
  /**
   * 只留选中的、删掉其余的：fb2k 的「裁剪」，按宿主那份选中做、只作用于活动列表。宿主那份若还停在旧的
   * 一批甚至是空的，删掉的就是用户没想删的，所以先等选中落地，再确认这张就是活动列表
   */
  crop(guid: string): Promise<boolean>;
  /** 按 Title Formatting 串排宿主列表，可撤销。锁定的列表不排，也不提示 */
  sort(guid: string, pattern: string, descending: boolean): Promise<boolean>;
  shuffle(guid: string): Promise<boolean>;
  reverse(guid: string): Promise<boolean>;
  /** 宿主当前的内容版本，供 `reorder` 核对；读取失败时为 null */
  versionOf(guid: string): Promise<string | null>;
  /**
   * 按 `order` 重排宿主列表，可撤销。`order[i]` 是重排后位于第 i 行的那一行当前的行号。宿主内容版本
   * 不等于 `expectedVersion` 或列表已锁定时，列表不变，也不提示
   */
  reorder(guid: string, order: readonly number[], expectedVersion: string): Promise<boolean>;
  /**
   * 撤销、重做这张列表的上一步。没有可撤销、可重做的步骤时提示一句，见 `briefNoticeAtom`；列表锁定时不提示。
   * 移除、只保留所选之后另挂一条可撤销的提示，见 `undoOfferAtom`
   */
  undo(guid: string): Promise<boolean>;
  redo(guid: string): Promise<boolean>;
  /** 按行序读取路径并插到队首，插播结束后继续原来源 */
  queueNext(guid: string, ranges: SelectionRanges): Promise<boolean>;
  /** 追加到队列末尾 */
  queueLast(guid: string, ranges: SelectionRanges): Promise<boolean>;
  /** 选中的行复制到另一张列表末尾。行数过了 `SEND_TO_INLINE_LIMIT` 不发，调用方改走宿主对话框 */
  sendTo(guid: string, ranges: SelectionRanges, target: string): Promise<boolean>;
  /** 新建一张列表再复制进去；先收路径再建，读失败时不留下一张空列表 */
  sendToNew(guid: string, ranges: SelectionRanges, name: string): Promise<boolean>;
  dispose(): void;
}

/** 这张列表此刻的序号；不在清单里为 -1 */
function indexOf(store: Store, guid: string): number {
  return store.get(playlistsAtom).items.find((item) => item.guid === guid)?.index ?? -1;
}

/**
 * 播放列表页曲目的命令：把「这一批」变成宿主调用。宿主各端点收的坐标不统一：移除与裁剪按宿主自己的选中，
 * 入队与复制都按区间分页读路径；读取期间来源被编辑就停止入队
 *
 * 一律不乐观更新：删、排、入队之后的样子由宿主事件带回来（行服务按内容事件重取，选中跟着回查），这里只报
 * 成败。起播在 `PlaylistActions.play`，它还负责记下播放来源
 */
export function createPlaylistTrackActions(
  store: Store,
  deps: PlaylistTrackActionsDeps,
  host: PlaylistTrackActionsFace = fb,
): PlaylistTrackActions {
  const failed = atom(false);
  const undoOffers = createUndoOffers(store, host, () => store.set(failed, true));

  async function run(
    command: () => Promise<{ success: boolean; code?: string }>,
    quiet: readonly string[] = [],
  ): Promise<boolean> {
    const answer = await settle(command);
    if (answer?.success === true) {
      store.set(failed, false);
      return true;
    }
    if (!quiet.includes(answer?.code ?? '')) store.set(failed, true);
    return false;
  }

  const fail = () => {
    store.set(failed, true);
    return false;
  };

  async function enqueue(guid: string, ranges: SelectionRanges, place: EnqueuePlace) {
    if (countRows(ranges) === 0) return false;
    const index = indexOf(store, guid);
    if (index < 0) return fail();
    let current = true;
    const invalidate = () => {
      current = false;
    };
    const offs = [
      ...(
        [
          'playlist:itemsAdded',
          'playlist:itemsRemoved',
          'playlist:itemsReordered',
          'playlist:itemsReplaced',
        ] as const
      ).map((event) =>
        host.on(event, ({ playlist }) => {
          if (playlist === index) invalidate();
        }),
      ),
      host.on('playlist:removed', invalidate),
      host.on('playlist:reordered', invalidate),
    ];
    try {
      // 句柄已带绝对路径和分轨身份，直接沿用宿主值，避免从显示路径重新拼接
      const paths: string[] = [];
      for (const range of ranges) {
        for (let start = range.start; start < range.end; start += HANDLE_PAGE) {
          if (!current) return fail();
          const count = Math.min(HANDLE_PAGE, range.end - start);
          const page = await settle(() =>
            host.playlist.getTracks(guid, start, count, undefined, ['handle']),
          );
          if (!current || page?.success !== true || page.tracks.length !== count) return fail();
          for (const track of page.tracks) {
            if (!track.handle) return fail();
            paths.push(track.handle);
          }
        }
      }
      return await run(async () => ({
        success: (await placeInSequence(store, host, paths, place, () => current)) === true,
      }));
    } catch {
      return fail();
    } finally {
      offs.forEach((off) => off());
    }
  }

  /** 先收路径再动目标：读失败或列表途中变了就整批不发 */
  async function send(
    guid: string,
    ranges: SelectionRanges,
    target: () => Promise<string | null>,
  ): Promise<boolean> {
    if (countRows(ranges) === 0 || countRows(ranges) > SEND_TO_INLINE_LIMIT) return false;
    let handles: TrackRef[];
    try {
      handles = await collectHandles(host.playlist, guid, ranges);
    } catch {
      return fail();
    }
    const into = await target();
    if (into === null) return fail();
    const inserted = insertedRowsIn(store, into);
    return run(() => host.playlist.insertTracks(into, APPEND, handles, undefined, inserted));
  }

  const countOf = async (guid: string) => {
    const answer = await settle(() => host.playlist.getCount(guid));
    return answer && answer.success !== false ? answer.count : null;
  };

  /** 移除类命令办成后，按前后行数之差挂出可撤销的提示 */
  async function removing(guid: string, step: () => Promise<boolean>): Promise<boolean> {
    const before = await countOf(guid);
    const ok = await step();
    const after = ok && before !== null ? await countOf(guid) : null;
    if (before !== null && after !== null) void undoOffers.offer('removed', guid, before - after);
    return ok;
  }

  async function travel(guid: string, step: 'undo' | 'redo'): Promise<boolean> {
    store.set(briefNoticeAtom, null);
    const answer = await settle(() =>
      step === 'undo' ? host.playlist.undo(guid) : host.playlist.redo(guid),
    );
    if (answer?.success === false && answer.code === 'NOT_FOUND') {
      store.set(briefNoticeAtom, {
        text: step === 'undo' ? 'playlistPage.undoEmpty' : 'playlistPage.redoEmpty',
      });
      return false;
    }
    return run(() => Promise.resolve(answer ?? { success: false }), ['LOCKED']);
  }

  return {
    failedAtom: atom((get) => get(failed)),
    dismissFailure: () => store.set(failed, false),
    async remove(guid) {
      if (!(await deps.selection.settle(guid))) return fail();
      return removing(guid, () => run(() => host.playlist.removeSelectedTracks(guid)));
    },
    async crop(guid) {
      if (!(await deps.selection.settle(guid))) return fail();
      return removing(guid, () =>
        run(async () => {
          const active = await host.playlist.getActive();
          if (active.success === false || !active.found || active.guid !== guid) {
            return { success: false };
          }
          return host.menu.runMainMenuCommand(MAIN_COMMANDS.cropSelection);
        }),
      );
    },
    sort: (guid, pattern, descending) =>
      run(() => host.playlist.sort(guid, pattern, descending), ['LOCKED']),
    shuffle: (guid) => run(() => host.playlist.shuffle(guid), ['LOCKED']),
    reverse: (guid) => run(() => host.playlist.reverse(guid), ['LOCKED']),
    async versionOf(guid) {
      const answer = await settle(() => host.playlist.getSelection(guid));
      return answer && answer.success !== false ? answer.contentVersion : null;
    },
    reorder: (guid, order, expectedVersion) =>
      run(
        () => host.playlist.reorder(guid, [...order], expectedVersion),
        ['LOCKED', 'STALE_TARGET'],
      ),
    undo: (guid) => travel(guid, 'undo'),
    redo: (guid) => travel(guid, 'redo'),
    queueNext: (guid, ranges) => enqueue(guid, ranges, 'next'),
    queueLast: (guid, ranges) => enqueue(guid, ranges, 'last'),
    async sendTo(guid, ranges, target) {
      const ok = await send(guid, ranges, () => Promise.resolve(target));
      if (ok) void undoOffers.offer('sent', target, countRows(ranges));
      return ok;
    },
    sendToNew: (guid, ranges, name) =>
      send(guid, ranges, async () => {
        const created = await createPlaylist(host, name);
        return created && created.success !== false ? created.guid : null;
      }),
    dispose: () => undoOffers.dispose(),
  };
}
