import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react';
import { useCommand } from '../nav/useCommand.ts';
import { trackDisplayTitle } from '../track/trackDisplayTitle.ts';
import type { ColumnId } from './columns/columns.ts';
import { countRows, type SelectionRanges } from './rangeSelection.ts';
import type { RowSelection } from './rowSelection.ts';
import type { TableItem } from './tableItems.ts';
import type { ScrollFrame } from './useScrollFrame.ts';

/** 按下后移动超过这个距离才开始拖动，CSS 像素；距离更短时按单击处理 */
const DRAG_SLOP = 4;
/** 视口边缘的滚动感应宽度（CSS 像素）与最高速度（CSS 像素／秒）；指针越过边缘时按最高速度滚动 */
const SCROLL_EDGE = 56;
const SCROLL_SPEED = 900;
/** 拖动提示块的最大宽度，CSS 像素 */
const GHOST_MAX_WIDTH = 360;

/**
 * 行手柄重排的接口：表格负责手势、落点线与提示块，调用方决定是否接受并负责写入。不传时表格没有手柄
 */
export interface TableReorder {
  /** 为 false 时手柄置灰，拖过阈值时只调用 `blocked` */
  readonly enabled: boolean;
  /** 手柄的悬浮提示：可拖动时说明用法，置灰时说明原因 */
  readonly label: string;
  /** 拖动提起时调用，调用方在此记下落下时要核对的状态 */
  readonly begin: () => void;
  /**
   * 在有效区域内松开时调用。`ranges` 是拖动的行；`boundary` 是落点之后那一条的显示位，落在末尾时为
   * 最后一条的显示位加一
   */
  readonly drop: (ranges: SelectionRanges, boundary: number) => void;
  /** 在置灰的手柄上按下并拖过阈值时调用 */
  readonly blocked: () => void;
}

/** 交给每一行的手柄参数 */
export interface RowReorder {
  /** 手柄占用的列：序号列，序号列不在时是状态列 */
  readonly column: 'number' | 'status';
  readonly enabled: boolean;
  readonly label: string;
  readonly down: (event: PointerEvent<HTMLElement>, index: number) => void;
}

/** 拖动中绘制的落点线与提示块 */
export interface RowReorderDrag {
  /** 落点线在行带里的纵坐标；指针在有效落区之外时为 null */
  readonly lineTop: number | null;
  /** 提示块左上角的视口坐标 */
  readonly ghostX: number;
  readonly ghostY: number;
  readonly width: number;
  readonly title: string;
  readonly count: number;
}

/** 视口里一条的位置，纵坐标取视口坐标 */
export interface DropSlot {
  readonly index: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * 指针在哪两条之间：答它下面那一条的显示位与落点线的纵坐标。指针在一条的上半落在它前面，下半落在它后面；
 * 没有更靠下的条时落在最后一条后面。`slots` 按纵坐标升序，空答 null
 */
export function dropBoundary(
  slots: readonly DropSlot[],
  y: number,
): { boundary: number; line: number } | null {
  for (const slot of slots) {
    if (y < (slot.top + slot.bottom) / 2) return { boundary: slot.index, line: slot.top };
  }
  const last = slots.at(-1);
  return last ? { boundary: last.index + 1, line: last.bottom } : null;
}

/** 读出已绘制的各条在视口中的位置，按纵坐标升序。键到显示位的映射留到条目流更换时才重建 */
function createSlotReader<G>() {
  let indexes: { items: readonly TableItem<G>[]; byKey: Map<string, number> } | null = null;
  return (strip: HTMLElement, items: readonly TableItem<G>[]): DropSlot[] => {
    if (indexes?.items !== items) {
      indexes = { items, byKey: new Map(items.map((entry, at) => [entry.key, at])) };
    }
    const { byKey } = indexes;
    const slots: DropSlot[] = [];
    for (const node of strip.querySelectorAll<HTMLElement>('[data-table-item-key]')) {
      const at = byKey.get(node.dataset['tableItemKey'] ?? '');
      if (at === undefined) continue;
      const box = node.getBoundingClientRect();
      slots.push({ index: at, top: box.top, bottom: box.bottom });
    }
    return slots.sort((left, right) => left.top - right.top);
  };
}

/**
 * 自动滚动的速度，取值 -1 到 1，负数向上：指针进了可见区上下缘的感应带，越深越快，越过边缘按最高速；
 * 在感应带之外为 0
 */
export function edgeSpeed(y: number, top: number, bottom: number): number {
  const edge = Math.min(SCROLL_EDGE, (bottom - top) / 2);
  if (y < top + edge) return -Math.min(1, (top + edge - y) / edge);
  if (y > bottom - edge) return Math.min(1, (y - bottom + edge) / edge);
  return 0;
}

export interface RowReorderOptions<G> {
  readonly reorder: TableReorder | undefined;
  readonly items: readonly TableItem<G>[];
  readonly selection: RowSelection;
  /** 行跟着滚的元素 */
  readonly scroller: RefObject<HTMLElement | null>;
  /** 装行的行带，落点线画在它里面 */
  readonly strip: RefObject<HTMLElement | null>;
  readonly frame: ScrollFrame;
  /** 此刻画出来的列：手柄占序号列，序号列不在时占状态列，两列都没有就不出手柄 */
  readonly cells: readonly ColumnId[];
}

export interface RowReorderControl {
  readonly drag: RowReorderDrag | null;
  /** 落点线在行带里的纵坐标：正在拖动行时是它的落点，否则是 `dropAt` 画的那一条；不画时为 null */
  readonly lineTop: number | null;
  /** 见 `TrackTableHandle` 的同名方法 */
  readonly dropAt: (target: Element | null, y: number) => number | null;
  readonly dropAtEnd: () => number | null;
  /** 交给每一行的手柄参数；未传 `reorder` 或没有可放手柄的列时为 undefined */
  readonly rowReorder: RowReorder | undefined;
}

/**
 * 表格行的拖动重排。按住手柄移动超过阈值后提起，拖动选中的行；按下的行不在选中范围内时只拖动这一行。
 * 拖动中用主色线标出落点，提示块跟随指针，指针靠近可见区上下边缘时自动滚动。松开时把结果一次交给调用方；
 * 落在有效区域之外、按 Esc 或指针被取消时放弃。置灰的手柄拖过阈值时只通知调用方
 */
export function useRowReorder<G>(options: RowReorderOptions<G>): RowReorderControl {
  const [drag, setDrag] = useState<RowReorderDrag | null>(null);
  const [dropLine, setDropLine] = useState<number | null>(null);
  const [slotsOf] = useState(() => createSlotReader<G>());
  const scope = useId();
  const latest = useRef(options);
  const cancel = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    latest.current = options;
  });
  useLayoutEffect(() => () => cancel.current?.(), []);

  useCommand({
    id: `table.cancelReorder.${scope}`,
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    enabled: () => cancel.current !== null,
    run: () => cancel.current?.(),
  });

  const [onHandleDown] = useState(() => (event: PointerEvent<HTMLElement>, index: number) => {
    const start = latest.current;
    const item = start.items[index];
    if (event.button !== 0 || cancel.current || !start.reorder || item?.kind !== 'row') return;
    const handle = event.currentTarget;
    const rowBox = handle.closest('[data-table-item-key]')?.getBoundingClientRect();
    if (!rowBox) return;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const offsetX = startX - rowBox.left;
    const offsetY = startY - rowBox.top;
    let lifted: SelectionRanges | null = null;
    let boundary: number | null = null;
    let valid = false;
    let pointerX = startX;
    let pointerY = startY;
    let frame = 0;
    let lastTime = 0;
    // 指针捕获与监听放在滚动区上：手柄所在的行滚出虚拟列表范围后会被卸载，挂在手柄上的监听随之失效
    const holder = start.scroller.current ?? handle;
    holder.setPointerCapture(pointerId);
    let settled = 0;

    /** 行的可见区域：滚动元素减去吸顶的列头与底部被遮挡的部分 */
    const shown = () => {
      const area = latest.current.scroller.current;
      if (!area) return null;
      const box = area.getBoundingClientRect();
      const { stickyTop, bottomInset } = latest.current.frame;
      return {
        left: box.left,
        right: box.right,
        top: box.top + stickyTop,
        bottom: box.bottom - bottomInset,
      };
    };
    const update = () => {
      const strip = latest.current.strip.current;
      const area = shown();
      if (!lifted || !strip || !area) return;
      // 指针横向移出表格时不接受落点；纵向越过可见区时按边缘计算，自动滚动期间落点线停在最上或最下一条
      valid = pointerX >= area.left && pointerX <= area.right;
      const edgeY = Math.min(area.bottom, Math.max(area.top, pointerY));
      const slot = valid ? dropBoundary(slotsOf(strip, latest.current.items), edgeY) : null;
      boundary = slot?.boundary ?? null;
      const title = item.track ? trackDisplayTitle(item.track) : '';
      setDrag({
        lineTop: slot ? slot.line - strip.getBoundingClientRect().top : null,
        ghostX: pointerX - offsetX,
        ghostY: pointerY - offsetY,
        width: Math.min(rowBox.width, GHOST_MAX_WIDTH),
        title,
        count: countRows(lifted),
      });
    };
    const scroll = (time: number) => {
      frame = 0;
      const element = latest.current.scroller.current;
      const area = shown();
      if (!lifted || !element || !area || !valid) return;
      const speed = edgeSpeed(pointerY, area.top, area.bottom);
      const elapsed = lastTime ? Math.min(32, time - lastTime) : 16;
      lastTime = time;
      const before = element.scrollTop;
      element.scrollTop = before + (speed * SCROLL_SPEED * elapsed) / 1000;
      if (element.scrollTop !== before) {
        update();
        frame = requestAnimationFrame(scroll);
      }
    };
    // 滚动后行带里的条目要等下一次提交才更新，因此滚动时计算一次，下一帧再计算一次
    const onScroll = () => {
      update();
      cancelAnimationFrame(settled);
      settled = requestAnimationFrame(update);
    };
    const end = (commit: boolean) => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settled);
      holder.removeEventListener('scroll', onScroll);
      holder.removeEventListener('pointermove', move);
      holder.removeEventListener('pointerup', up);
      holder.removeEventListener('pointercancel', abort);
      holder.removeEventListener('lostpointercapture', abort);
      if (holder.hasPointerCapture(pointerId)) holder.releasePointerCapture(pointerId);
      cancel.current = null;
      setDrag(null);
      if (lifted && commit && valid && boundary !== null)
        latest.current.reorder?.drop(lifted, boundary);
    };
    const move = (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      // 未收到松开事件（指针被系统占用或窗口失焦）时按放弃处理，退出拖动状态
      if (moved.buttons === 0 && moved.pointerType === 'mouse') {
        end(false);
        return;
      }
      pointerX = moved.clientX;
      pointerY = moved.clientY;
      if (!lifted) {
        if (Math.hypot(pointerX - startX, pointerY - startY) < DRAG_SLOP) return;
        const { reorder, selection } = latest.current;
        if (!reorder?.enabled) {
          reorder?.blocked();
          end(false);
          return;
        }
        // 按下的行不在选中范围内时，这一步把选中改为只有这一行，使拖动的行与当前选中一致
        const taken = selection.menuAt(item.order);
        if (countRows(taken) === 0) {
          end(false);
          return;
        }
        lifted = taken;
        reorder.begin();
      }
      update();
      if (!frame) {
        lastTime = 0;
        frame = requestAnimationFrame(scroll);
      }
    };
    const up = (released: globalThis.PointerEvent) => {
      if (released.pointerId !== pointerId) return;
      pointerX = released.clientX;
      pointerY = released.clientY;
      if (lifted) update();
      end(true);
    };
    const abort = () => end(false);
    cancel.current = abort;
    holder.addEventListener('pointermove', move);
    holder.addEventListener('pointerup', up);
    holder.addEventListener('pointercancel', abort);
    holder.addEventListener('lostpointercapture', abort);
    holder.addEventListener('scroll', onScroll, { passive: true });
  });

  const dropAt = useCallback(
    (target: Element | null, y: number) => {
      const strip = latest.current.strip.current;
      const slot =
        strip && target && latest.current.scroller.current?.contains(target)
          ? dropBoundary(slotsOf(strip, latest.current.items), y)
          : null;
      setDropLine(strip && slot ? slot.line - strip.getBoundingClientRect().top : null);
      return slot?.boundary ?? null;
    },
    [slotsOf],
  );

  const dropAtEnd = useCallback(() => {
    const { strip, items, frame } = latest.current;
    const body = strip.current?.closest('[data-table-body]');
    if (!strip.current || !body) return null;
    const last = slotsOf(strip.current, items).at(-1);
    const reached =
      last && !items.some((item, index) => index > last.index && item.kind !== 'filler');
    setDropLine(reached ? last.bottom - strip.current.getBoundingClientRect().top : null);
    return body.getBoundingClientRect().bottom + frame.bottomInset;
  }, [slotsOf]);

  const column = options.cells.includes('number')
    ? 'number'
    : options.cells.includes('status')
      ? 'status'
      : null;
  const present = options.reorder !== undefined;
  const enabled = options.reorder?.enabled ?? false;
  const label = options.reorder?.label ?? '';
  const rowReorder = useMemo<RowReorder | undefined>(
    () => (present && column ? { column, enabled, label, down: onHandleDown } : undefined),
    [present, column, enabled, label, onHandleDown],
  );

  return { drag, lineTop: drag ? drag.lineTop : dropLine, dropAt, dropAtEnd, rowReorder };
}
