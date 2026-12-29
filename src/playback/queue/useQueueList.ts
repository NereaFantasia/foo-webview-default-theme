import { useAtomValueRawSync } from 'jotai/react';
import { useMemo, useState } from 'react';
import {
  activate,
  emptySelection,
  menuSelection,
  orderedSelection,
  pruneSelection,
  selectAll,
  type KeyedSelection,
  type Modifiers,
} from '../../kit/keyedSelection.ts';
import { queueViewAtom } from './queueState.ts';
import { upListAtom, type UpNextTrack, type UpNextRow } from './upNext.ts';
import { useService } from '../../kit/useService.ts';
import { queueKey } from './queueServices.ts';
import { activateQueueIndex } from './queueIndexSelection.ts';

export type QueueRowKind = 'queued' | 'upnext' | 'earlier' | 'review';

export interface QueueListRow {
  /** 「队列」段用条目的身份；「接下来」段加前缀，免得与队列里同一首撞上 */
  readonly key: string;
  readonly kind: QueueRowKind;
  /** 第几个播，从 1 起，两段接着数 */
  readonly number: number;
  readonly track: UpNextTrack;
  /** 「接下来」这一行在来源列表里的行号；「队列」段为 null */
  readonly row: number | null;
}

const UP_NEXT_PREFIX = 'next:';

export interface QueueList {
  readonly queued: readonly QueueListRow[];
  readonly upNext: readonly QueueListRow[];
  readonly rows: readonly QueueListRow[];
  isSelected(row: QueueListRow): boolean;
  /** 「队列」段里选中的行的键；没选中时引用不变 */
  readonly queuedSelected: ReadonlySet<string>;
  /** 键盘焦点停的那一行，也是列表里唯一能 Tab 进来的一行 */
  readonly current: string | null;
  setCurrent(key: string | null): void;
  /** 单击或方向键落到这一行；修饰键的语义同表格。选中只在一段之内，跨段时当没按修饰键 */
  activate(key: string, modifiers: Modifiers): void;
  /** 全选焦点所在段；「接下来」按逻辑位置选取，包含尚未读取的行 */
  selectAll(): void;
  /** 右键落在这一行：答菜单作用于哪几行（按列表顺序，都在同一段） */
  menuTargets(key: string): Promise<QueueListRow[] | null>;
  /** 「队列」段里选中的几行；没有时为焦点那一行（它在「队列」段时） */
  queuedTargets(): QueueListRow[];
  /**
   * 「接下来」里选中的几行，按列表顺序，含还没读到的行；没有时为焦点那一行（它在「接下来」时）。
   * 来源正在刷新或读取失败时答 null
   */
  upNextTargets(): Promise<QueueListRow[] | null>;
  rowOf(key: string): QueueListRow | undefined;
}

/**
 * 队列页的列表：「队列」段在前、「接下来」在后，键盘上下穿过两段。选中与焦点按行的身份记，队首被取走、
 * 别处改了队列时，看不见的行从选中里去掉；焦点那一行没了就落到原来位置上的那一行
 */
export function useQueueList(): QueueList {
  const services = useService(queueKey);
  const { entries } = useAtomValueRawSync(queueViewAtom);
  const upNext = useAtomValueRawSync(upListAtom);
  const [stored, setSelection] = useState(() => emptySelection<string>());
  const [focus, setFocus] = useState<{ row: QueueListRow; version: number; offset: number } | null>(
    null,
  );
  const [nextStored, setNextSelection] = useState<{
    version: number;
    selection: KeyedSelection<number>;
  } | null>(null);
  const nextSelection =
    nextStored?.version === upNext.version ? nextStored.selection : emptySelection<number>();
  const nextRow = (item: UpNextRow): QueueListRow => ({
    key: `${UP_NEXT_PREFIX}${item.key}`,
    kind: 'upnext',
    number: entries.length + item.offset + 1,
    track: item.track,
    row: item.row,
  });

  // 「队列」段只随队列变，「接下来」随已读的页变；分开记，翻页读到新的页时「队列」段的行与顺序表保持原样
  const queued = useMemo(
    () =>
      entries.map((entry, index): QueueListRow => ({
        key: entry.key,
        kind: 'queued',
        number: index + 1,
        track: entry.track,
        row: null,
      })),
    [entries],
  );
  const order = useMemo(() => queued.map((row) => row.key), [queued]);
  const queuedCount = entries.length;
  const next = useMemo(
    () =>
      upNext.rows.map((item): QueueListRow => ({
        key: `${UP_NEXT_PREFIX}${item.key}`,
        kind: 'upnext',
        number: queuedCount + item.offset + 1,
        track: item.track,
        row: item.row,
      })),
    [queuedCount, upNext.rows],
  );
  const rows = useMemo(() => [...queued, ...next], [queued, next]);

  const selection = pruneSelection(stored, order);
  const byKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  // 焦点只保留一份曲目快照；离屏回收 DOM 后仍知道键盘应从哪个逻辑位置继续
  const focused = !focus
    ? undefined
    : focus.row.kind === 'upnext'
      ? focus.version === upNext.version && focus.offset < upNext.total
        ? { ...focus.row, number: entries.length + focus.offset + 1 }
        : undefined
      : (byKey.get(focus.row.key) ?? queued[Math.min(focus.offset, queued.length - 1)] ?? next[0]);
  const current = focused?.key ?? null;
  const rowOf = (key: string) => byKey.get(key) ?? (focused?.key === key ? focused : undefined);
  const remember = (row: QueueListRow) =>
    setFocus({
      row,
      version: upNext.version,
      offset: row.number - 1 - (row.kind === 'upnext' ? queued.length : 0),
    });

  return {
    queued,
    upNext: next,
    rows,
    queuedSelected: selection.selected,
    isSelected: (row) =>
      row.kind === 'queued'
        ? selection.selected.has(row.key)
        : nextSelection.selected.has(row.number - queued.length - 1),
    current,
    setCurrent(key) {
      const row = key ? rowOf(key) : undefined;
      if (row) remember(row);
      else setFocus(null);
    },
    activate(key, modifiers) {
      const row = rowOf(key);
      if (!row || (row.kind === 'upnext' && upNext.refreshing)) return;
      if (row.kind === 'queued') {
        setSelection(activate(selection, order, key, modifiers));
        setNextSelection(null);
      } else {
        setNextSelection({
          version: upNext.version,
          selection: activateQueueIndex(nextSelection, row.number - queued.length - 1, modifiers),
        });
        setSelection(emptySelection());
      }
      remember(row);
    },
    selectAll() {
      if (focused?.kind === 'upnext') {
        if (upNext.refreshing) return;
        const count = upNext.total;
        setNextSelection({
          version: upNext.version,
          selection: selectAll(Array.from({ length: count }, (_, index) => index)),
        });
        setSelection(emptySelection());
      } else {
        setSelection(selectAll(order));
        setNextSelection(null);
      }
    },
    async menuTargets(key) {
      const row = rowOf(key);
      if (!row || (row.kind === 'upnext' && upNext.refreshing)) return null;
      if (row.kind === 'upnext') {
        const offset = row.number - queued.length - 1;
        const picked = nextSelection.selected.has(offset)
          ? nextSelection
          : activateQueueIndex(nextSelection, offset, { ctrl: false, shift: false });
        setNextSelection({ version: upNext.version, selection: picked });
        setSelection(emptySelection());
        const answer = await services.upNext.readSelection(
          [...picked.selected].filter((offset) => offset < upNext.total),
          upNext.version,
        );
        return answer?.map(nextRow) ?? null;
      }
      const picked = menuSelection(selection, order, key);
      setSelection(picked.selection);
      setNextSelection(null);
      return picked.targets
        .map((target) => byKey.get(target))
        .filter((row): row is QueueListRow => row !== undefined && row.kind === 'queued');
    },
    async upNextTargets() {
      if (upNext.refreshing) return null;
      const picked = [...nextSelection.selected].filter((offset) => offset < upNext.total);
      const offsets =
        picked.length > 0
          ? picked
          : focused?.kind === 'upnext'
            ? [focused.number - queued.length - 1]
            : [];
      if (offsets.length === 0) return [];
      const answer = await services.upNext.readSelection(offsets, upNext.version);
      return answer?.map(nextRow) ?? null;
    },
    queuedTargets() {
      const picked = orderedSelection(selection, order)
        .map((key) => byKey.get(key))
        .filter((row): row is QueueListRow => row?.kind === 'queued');
      if (picked.length > 0) return picked;
      const focused = current ? byKey.get(current) : undefined;
      return focused?.kind === 'queued' ? [focused] : [];
    },
    rowOf,
  };
}
