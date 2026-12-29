import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import type { Store } from '../../kit/store.ts';
import { exclusive } from '../libraryView.ts';
import type { QueueEntry, QueueStateService } from './queueState.ts';
import {
  applyTransition,
  consumedSince,
  planTransition,
  shapeOf,
  withoutPlayed,
  type QueueShape,
  type QueueTransitionFace,
} from './queueTransition.ts';
import { upListAtom } from './upNext.ts';
import {
  clearRows,
  moveRows,
  redoEdit,
  removeRows,
  shiftRows,
  undoEdit,
  type SequenceEdit,
  type SequenceRow,
  type UpNextEditFace,
} from './upNextEdits.ts';

export interface QueueActionsFace extends QueueTransitionFace, UpNextEditFace {
  queue: QueueTransitionFace['queue'] & Pick<typeof fb.queue, 'moveToTop' | 'playNow'>;
}

/** 刚从「接下来」移除了几首：轻提示写清几首、带「撤销」，提示收起后清掉 */
export interface QueueUndoNotice {
  readonly count: number;
}

/** 撤销那一步的状态，菜单与按键据此置灰 */
export interface QueueUndoState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** 那一步改的是插播队列还是「接下来」（播放序列）；没有可撤销的为 null */
  readonly scope: 'queue' | 'upnext' | null;
  readonly notice: QueueUndoNotice | null;
}

const IDLE: QueueUndoState = { canUndo: false, canRedo: false, scope: null, notice: null };
const undoAtom = atom<QueueUndoState>(IDLE);

export const queueUndoAtom: Atom<QueueUndoState> = atom((get) => get(undoAtom));

export interface QueueActions {
  /** 立即播放这一首，排在它前面的跳过；不进撤销 */
  playNow(key: string): Promise<boolean>;
  moveToTop(key: string): Promise<boolean>;
  remove(keys: readonly string[]): Promise<boolean>;
  /** 只留这一首 */
  keepOnly(key: string): Promise<boolean>;
  /** 把这几首（按队列里的先后）挪到 `before` 那一首前面；`before` 为 null 挪到队尾 */
  move(keys: readonly string[], before: string | null): Promise<boolean>;
  /** 这几首各往前（-1）或往后（1）挪一位，挨着的一起走 */
  shift(keys: readonly string[], delta: -1 | 1): Promise<boolean>;
  /** 从播放序列删掉「接下来」的这几行 */
  removeUpNext(guid: string, rows: readonly SequenceRow[]): Promise<boolean>;
  /** 从播放序列删掉「接下来」的全部曲目；列出的是整个队列时，留下正在播放的那一首 */
  clearUpNext(): Promise<boolean>;
  /** 把「接下来」的这几行按原来的先后挪成一块，放到 `before` 那一行前面；`before` 为 null 放到末尾 */
  moveUpNext(guid: string, rows: readonly SequenceRow[], before: number | null): Promise<boolean>;
  /** 「接下来」的这几行各往前或往后挪一位；往前不越过 `floor`（「接下来」第一行的行号） */
  shiftUpNext(
    guid: string,
    rows: readonly SequenceRow[],
    delta: -1 | 1,
    floor: number,
  ): Promise<boolean>;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  dismissNotice(): void;
}

/**
 * 只记一步，插播队列与「接下来」共用。插播队列记改动前后各一份队列的样子，撤销时从 `after` 回到 `before`，
 * 重做反过来；「接下来」记播放序列上的那一步改动
 */
type Step =
  | {
      readonly kind: 'queue';
      readonly before: QueueShape;
      readonly after: QueueShape;
      readonly undone: boolean;
    }
  | { readonly kind: 'upnext'; readonly edit: SequenceEdit; readonly undone: boolean };

/** 按新顺序重排时的下标表：新顺序里每一条在此刻队列里的下标 */
function reorder(entries: readonly QueueEntry[], next: readonly QueueEntry[]): number[] | null {
  const indices = next.map((entry) => entries.indexOf(entry));
  return indices.some((index, position) => index !== position) ? indices : null;
}

/**
 * 队列的命令。宿主按下标改队列、不校验版本，所以每条命令先现读一次整份队列，把行的身份对成此刻的下标再发；
 * 读回里找不到的行（已经播掉或被别处移除）不算。读与改之间刚好换曲，下标会差一位，窗口只有一次往返，接受
 *
 * 撤销只记最近一步（移除、清空、调顺序、移到队首）。撤销前现读：此刻的队列得是那一步之后的样子、最多从队首
 * 又播掉了几首，否则说明队列在别处被改过，这一步作废。期间播掉的不放回，补回的条目不带列表位置
 *
 * 「接下来」的改动改的是播放序列，带内容版本改，与起播共用专用列表的那把锁；撤销时列表版本已变（别处改过）同样作废
 */
export function createQueueActions(
  store: Store,
  state: Pick<QueueStateService, 'refresh'>,
  host: QueueActionsFace = fb,
): QueueActions {
  store.set(undoAtom, IDLE);
  let step: Step | null = null;
  const ok = (answer: { success?: unknown } | null) => answer?.success === true;

  const publish = (notice: QueueUndoNotice | null = store.get(undoAtom).notice) => {
    store.set(undoAtom, {
      canUndo: step !== null && !step.undone,
      canRedo: step !== null && step.undone,
      scope: step?.kind ?? null,
      notice,
    });
  };

  const record = (before: QueueShape, after: QueueShape) => {
    step = { kind: 'queue', before, after, undone: false };
    publish(null);
  };

  /** 改「接下来」：在专用列表的锁里跑，改成了记这一步；专用列表正忙（起播、换址）时不改，答 false */
  async function editUpNext(
    run: () => Promise<SequenceEdit | true | null>,
    notice: QueueUndoNotice | null = null,
  ): Promise<boolean> {
    const done = await exclusive(store, async () => {
      const edit = await run();
      if (edit === null) return false;
      if (edit !== true) {
        step = { kind: 'upnext', edit, undone: false };
        publish(notice);
      }
      return true;
    });
    return done === true;
  }

  /** 现读，并把这几行对成下标；读不到答 null */
  async function locate(keys: readonly string[]) {
    const entries = await state.refresh();
    if (!entries) return null;
    const wanted = new Set(keys);
    const hits = entries.filter((entry) => wanted.has(entry.key));
    return { entries, hits, indices: hits.map((entry) => entries.indexOf(entry)) };
  }

  async function rearrange(
    entries: readonly QueueEntry[],
    next: readonly QueueEntry[],
  ): Promise<boolean> {
    const indices = reorder(entries, next);
    if (!indices) return true;
    const items = indices.map((queueIndex) => ({ queueIndex }));
    if (!ok(await settle(() => host.queue.setContents(items)))) return false;
    record(shapeOf(entries), shapeOf(next));
    return true;
  }

  async function travel(undo: boolean): Promise<boolean> {
    const current = step;
    if (!current || current.undone !== !undo) return false;
    if (current.kind === 'upnext') {
      const done = await exclusive(store, async () => {
        const next = await (undo ? undoEdit : redoEdit)(host, current.edit);
        if (next === null) return false;
        // 播放序列在别处改过：这一步作废，与插播队列一样不算失败
        step = next === 'stale' ? null : { kind: 'upnext', edit: next, undone: undo };
        publish(null);
        return true;
      });
      return done === true;
    }
    const entries = await state.refresh();
    if (!entries) return false;
    const now = shapeOf(entries);
    const from = undo ? current.after : current.before;
    const taken = consumedSince(from, now);
    if (taken === null) {
      // 队列在别处被改过，这一步作废、什么也不做。这不是命令失败，不答 false，免得提示「请再试一次」
      step = null;
      publish(null);
      return true;
    }
    const target = withoutPlayed(undo ? current.before : current.after, from.slice(0, taken));
    if (!(await applyTransition(host, planTransition(now, target)))) return false;
    // 两端都记扣掉已播放曲目后的序列，否则下一次撤销或重做会把它们放回
    step = undo
      ? { kind: 'queue', before: target, after: now, undone: true }
      : { kind: 'queue', before: now, after: target, undone: false };
    publish(null);
    return true;
  }

  async function remove(keys: readonly string[]): Promise<boolean> {
    const found = await locate(keys);
    if (!found || found.indices.length === 0) return false;
    if (!ok(await settle(() => host.queue.remove([...found.indices])))) return false;
    const gone = new Set(found.hits);
    record(shapeOf(found.entries), shapeOf(found.entries.filter((entry) => !gone.has(entry))));
    return true;
  }

  const direct: QueueActions = {
    async playNow(key) {
      const found = await locate([key]);
      const index = found?.indices[0];
      if (index === undefined) return false;
      const target = found?.entries[index];
      if (!target) return false;
      if (index > 0) {
        const skipped = Array.from({ length: index }, (_, at) => at);
        if (!ok(await settle(() => host.queue.remove(skipped)))) {
          return false;
        }
      }
      const done = ok(await settle(() => host.queue.playNow(0)));
      return done;
    },
    async moveToTop(key) {
      const found = await locate([key]);
      const index = found?.indices[0];
      if (!found || index === undefined) return false;
      if (index === 0) return true;
      if (!ok(await settle(() => host.queue.moveToTop(index)))) return false;
      const hit = found.entries[index];
      const rest = found.entries.filter((_, at) => at !== index);
      record(shapeOf(found.entries), shapeOf(hit ? [hit, ...rest] : rest));
      return true;
    },
    remove,
    async keepOnly(key) {
      const entries = await state.refresh();
      if (!entries?.some((entry) => entry.key === key)) return false;
      const others = entries.filter((entry) => entry.key !== key);
      return others.length === 0 || remove(others.map((entry) => entry.key));
    },
    async move(keys, before) {
      const found = await locate(keys);
      if (!found || found.hits.length === 0) return false;
      const moving = new Set(found.hits);
      const rest = found.entries.filter((entry) => !moving.has(entry));
      // 落点那一首自己也在挪的几首里（比如选中里含着队首，又点「移到队首」）：落到它后面第一首不挪的前面
      const from = before === null ? -1 : found.entries.findIndex((entry) => entry.key === before);
      const landing = from < 0 ? undefined : found.entries.slice(from).find((e) => !moving.has(e));
      const anchor = landing ? rest.indexOf(landing) : -1;
      const at = anchor < 0 ? rest.length : anchor;
      return rearrange(found.entries, [...rest.slice(0, at), ...found.hits, ...rest.slice(at)]);
    },
    async shift(keys, delta) {
      const found = await locate(keys);
      if (!found || found.hits.length === 0) return false;
      const moving = new Set(found.hits);
      const next = [...found.entries];
      const swap = (from: number, to: number) => {
        const [left, right] = [next[from], next[to]];
        if (left && right) [next[from], next[to]] = [right, left];
      };
      if (delta < 0) {
        for (let at = 1; at < next.length; at++) {
          const here = next[at];
          const prior = next[at - 1];
          if (here && prior && moving.has(here) && !moving.has(prior)) swap(at, at - 1);
        }
      } else {
        for (let at = next.length - 2; at >= 0; at--) {
          const here = next[at];
          const after = next[at + 1];
          if (here && after && moving.has(here) && !moving.has(after)) swap(at, at + 1);
        }
      }
      return rearrange(found.entries, next);
    },
    removeUpNext: (guid, rows) =>
      editUpNext(() => removeRows(host, guid, rows), { count: rows.length }),
    async clearUpNext() {
      const { list, total, sourceCount, whole } = store.get(upListAtom);
      if (!list) return false;
      const keep = whole?.playing ?? null;
      const span = { from: whole ? 0 : sourceCount - total, total: sourceCount, keep };
      const count = keep === null ? total : total - 1;
      return editUpNext(() => clearRows(host, list.guid, span), { count });
    },
    moveUpNext: (guid, rows, before) => editUpNext(() => moveRows(host, guid, rows, before)),
    shiftUpNext: (guid, rows, delta, floor) =>
      editUpNext(() => shiftRows(host, guid, rows, delta, floor)),
    undo: () => travel(true),
    redo: () => travel(false),
    dismissNotice() {
      if (store.get(undoAtom).notice !== null) publish(null);
    },
  };

  // 命令一条接一条跑：每条都是「现读、对成下标、再改」几步，两条交错时后一条会按已经过时的下标改到别的行
  let chain: Promise<unknown> = Promise.resolve();
  const serial =
    <A extends unknown[]>(run: (...args: A) => Promise<boolean>) =>
    (...args: A): Promise<boolean> => {
      const next = chain.then(() => run(...args));
      chain = next.catch(() => undefined);
      return next;
    };
  return {
    playNow: serial(direct.playNow),
    moveToTop: serial(direct.moveToTop),
    remove: serial(direct.remove),
    keepOnly: serial(direct.keepOnly),
    move: serial(direct.move),
    shift: serial(direct.shift),
    removeUpNext: serial(direct.removeUpNext),
    clearUpNext: serial(direct.clearUpNext),
    moveUpNext: serial(direct.moveUpNext),
    shiftUpNext: serial(direct.shiftUpNext),
    undo: serial(direct.undo),
    redo: serial(direct.redo),
    dismissNotice: direct.dismissNotice,
  };
}
