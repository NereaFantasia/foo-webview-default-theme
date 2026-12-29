import { useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { focusLost } from '../kit/focusLost.ts';
import { choice, finite, textOrNull } from '../kit/jsonRead.ts';
import { recordOf } from '../kit/localPref.ts';
import type { SnapshotCodec, SnapshotSlot } from '../nav/navHistory.ts';
import { PageEntryContext, usePageSnapshot } from '../nav/usePageSnapshot.ts';
import { createScrollRestore } from '../kit/scrollRestore.ts';
import { COLUMN_IDS } from './columns/columns.ts';
import type { TrackTableHandle } from './TrackTable.tsx';
import type { TableSort } from './TrackTableHeader.tsx';

/** 一张表离开时记下、回来时交还的样子 */
export interface TableView<E> {
  readonly scrollTop: number;
  readonly scrollLeft?: number;
  /** 焦点行的条目键 */
  readonly focus: string | null;
  /** 选中行的条目键。只在后退、前进时带着，刷新的记录里不写 */
  readonly selected?: readonly string[];
  /** 调用方另要记的，例如排序 */
  readonly extra: E;
}

/** 表格快照的编解码；`extra` 由调用方给 */
export function tableViewCodec<E>(extra: SnapshotCodec<E>): SnapshotCodec<TableView<E>> {
  return {
    encode: ({ scrollTop, scrollLeft, focus, extra: saved }) => ({
      scrollTop,
      ...(scrollLeft === undefined ? {} : { scrollLeft }),
      focus,
      extra: extra.encode(saved),
    }),
    decode(value) {
      const saved = recordOf(value);
      const scrollTop = finite(saved.scrollTop);
      const scrollLeft = finite(saved.scrollLeft);
      const focus = textOrNull(saved.focus);
      const decoded = extra.decode(saved.extra);
      if (scrollTop === undefined || focus === undefined || decoded === undefined) return undefined;
      return {
        scrollTop,
        ...(scrollLeft === undefined ? {} : { scrollLeft }),
        focus,
        extra: decoded,
      };
    },
  };
}

/** 读回一份排序；`null` 是不排序，认不出的列答 undefined */
export function readTableSort(value: unknown): TableSort | null | undefined {
  if (value === null) return null;
  const saved = recordOf(value);
  const column = choice(COLUMN_IDS, saved.column);
  if (column === undefined || typeof saved.descending !== 'boolean') return undefined;
  return { column, descending: saved.descending };
}

export interface TableSnapshotOptions<E> {
  readonly handle: RefObject<TrackTableHandle | null>;
  /** 此刻的条目流，只按身份比：交还的滚动挂着等它排定，见 `createScrollRestore` */
  readonly items: object;
  /** 要的数据到齐了：这时才登记快照，回来时交还的滚动落在已取回的数据上 */
  readonly ready: boolean;
  readonly extra: () => E;
  /** 交还的那一刻调，例如把排序换回去 */
  readonly apply?: (extra: E) => void;
  /** 条目流是不是已经按快照排好了（排序换回去了）；不给就是交还当时就算排好 */
  readonly matches?: (extra: E) => boolean;
  /** 后退、前进回来时恢复选中。选中跟宿主同步的表不给 */
  readonly keepSelection?: boolean;
}

/**
 * 交还的选中在 effect 阶段落下：页面换了一批行时在 effect 里清空选中，落下要排在它后面。
 * 清空选中的 effect 要在调用本 hook 的组件的下层，或在同一组件里先于本 hook 声明
 */
export function useSelectionRestore(
  handle: RefObject<Pick<TrackTableHandle, 'selectKeys'> | null>,
): (keys: readonly string[] | undefined) => void {
  const held = useRef<readonly string[] | undefined>(undefined);
  /** 每交还一份加一，effect 只在交还后跑一次 */
  const [ticket, setTicket] = useState(0);
  useEffect(() => {
    const keys = held.current;
    if (keys === undefined) return;
    held.current = undefined;
    handle.current?.selectKeys(keys);
    // 挂上的那次提交里就交还时，StrictMode 会清理后把 effect 再跑一遍，清空选中的 effect 也在其中：
    // 把这份放回去，再跑时重新落下
    return () => {
      held.current ??= keys;
    };
  }, [handle, ticket]);
  const [hold] = useState(() => (keys: readonly string[] | undefined) => {
    held.current = keys;
    if (keys !== undefined) setTicket((count) => count + 1);
  });
  return hold;
}

/** 用键盘操作时，Fluent 给焦点所在的元素标上这个属性 */
const KEYBOARD_FOCUS = '[data-fui-focus-visible]';

/** 这几种输入是用户在滚动区上动了：挂着的滚动作罢。捕获阶段听，行里的按钮上的也算 */
const USER_INPUT = ['keydown', 'pointerdown', 'wheel'] as const;
const LISTEN: AddEventListenerOptions = { capture: true, passive: true };

/**
 * 表格所在页面的快照：离开这条历史记录时记下滚动、焦点行与调用方要的其余几项，回来时交还。交还的那份先收着，
 * 等条目流按快照排好再落焦点与滚动；滚动还可能要等条目流再变一次，用户先动了就作罢。落下时 DOM 焦点没有
 * 着落（旧页面带着它卸掉了），或者用户正在用键盘（如 Alt+← 后退），就把焦点交给表格：键盘接得着，焦点行描圈。
 * 用鼠标点后退键回来时焦点留在原处，只显示选中底色
 */
export function useTableSnapshot<E>(
  slot: SnapshotSlot<TableView<E>>,
  options: TableSnapshotOptions<E>,
): void {
  const { handle, items, ready } = options;
  const [restore] = useState(() => createScrollRestore());
  const waiting = useRef<TableView<E> | null>(null);
  /** 挂着「用户动了」监听的那个滚动元素 */
  const watched = useRef<HTMLElement | null>(null);
  const scroller = () => handle.current?.scrollElement() ?? null;
  // 交还了、还没落下就又离开时，原样记回去
  const capture = (): TableView<E> =>
    waiting.current ?? {
      scrollTop: scroller()?.scrollTop ?? 0,
      scrollLeft: handle.current?.horizontalScrollElement()?.scrollLeft ?? 0,
      focus: handle.current?.focusedKey() ?? null,
      ...(options.keepSelection ? { selected: handle.current?.selectedKeys() ?? [] } : {}),
      extra: options.extra(),
    };

  usePageSnapshot(
    slot,
    {
      capture,
      restore(view) {
        waiting.current = view;
        options.apply?.(view.extra);
      },
    },
    ready,
  );

  const holdSelection = useSelectionRestore(handle);
  const [cancel] = useState(() => () => restore.cancel());
  useLayoutEffect(() => {
    const view = waiting.current;
    if (view && ready && (options.matches?.(view.extra) ?? true)) {
      waiting.current = null;
      handle.current?.setFocusKey(view.focus);
      holdSelection(view.selected);
      if (view.focus !== null && (focusLost() || document.activeElement?.matches(KEYBOARD_FOCUS)))
        handle.current?.focus();
      restore.hold(view.scrollTop, items);
      const horizontal = handle.current?.horizontalScrollElement();
      if (horizontal) horizontal.scrollLeft = view.scrollLeft ?? 0;
    }
    const element = scroller();
    if (element !== watched.current) {
      for (const type of USER_INPUT) watched.current?.removeEventListener(type, cancel, LISTEN);
      for (const type of USER_INPUT) element?.addEventListener(type, cancel, LISTEN);
      watched.current = element;
    }
    if (element) restore.commit(element, items);
  });
  useLayoutEffect(
    () => () => {
      for (const type of USER_INPUT) watched.current?.removeEventListener(type, cancel, LISTEN);
      watched.current = null;
    },
    [cancel],
  );

  // 页面还在、表格先卸掉（专辑页从列表形态切到封面墙）时，把此刻的样子记回槽里：之后回到这条记录时表格
  // 不在，这个槽没有交还，再切回来挂上时交还的该是切走时的样子，而不是更早离开这条记录时记下的那份
  // 数据没到齐时记下的是空样子，不记
  const entry = useContext(PageEntryContext);
  const leave = useRef({ ready, capture });
  useLayoutEffect(() => {
    leave.current = { ready, capture };
  });
  useLayoutEffect(
    () => () => {
      if (entry && leave.current.ready) slot.values.set(entry, leave.current.capture());
    },
    [entry, slot],
  );
}
