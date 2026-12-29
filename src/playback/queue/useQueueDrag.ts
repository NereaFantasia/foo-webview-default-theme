import { useId, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { useCommand } from '../../nav/useCommand.ts';
import { closeDropGap, holdDropGap, openDropGap } from './queueMotionDom.ts';
import { SPLIT_HEAD_HEIGHT } from './queueRowHeight.ts';
import type { QueueListRow } from './useQueueList.ts';

/** 按下后挪过这么多才算拖，CSS 像素；挪得少是单击 */
const DRAG_SLOP = 4;
/** 视口边缘的滚动感应宽度（CSS 像素）与最高速度（CSS 像素／秒） */
const SCROLL_EDGE = 40;
const SCROLL_SPEED = 720;
/**
 * 松手后空位最多留多久，毫秒。改动答应之后数据一般很快读回，那时补位接着空位走；到时还没读回（没挪动、读得慢）
 * 就让行按过渡回原位
 */
const HOLD_MS = 400;

export interface QueueDragState {
  /** 正被拖着的几行 */
  readonly lifted: ReadonlySet<string>;
  /** 副本左上角的视口坐标，保留按下时的抓取偏移，单位为 CSS 像素 */
  readonly ghostX: number;
  readonly ghostY: number;
  readonly width: number;
  /** 提起的那一行，画副本用 */
  readonly grabbed: QueueListRow;
}

export interface QueueDragOptions {
  /** 这一段那张列表的根，行按 `data-queue-row` 认 */
  readonly list: RefObject<HTMLElement | null>;
  /** 这一段已读到的行 */
  readonly rows: readonly QueueListRow[];
  /** 这一段一共几行，含还没读到的 */
  readonly count: number;
  /** 一行的高，CSS 像素；这一段的行等高、首尾相接，从列表上缘排起 */
  readonly rowHeight: number;
  /** 在第几行之前隔着标题，见 `withoutHead`；缺省没有 */
  readonly splitAt?: number | null;
  /** 这一行是这一段的第几行，从 0 起 */
  indexOf(key: string): number;
  /** 按下的这一行此刻选中的这一段的行，按列表顺序；没选中它时只拖它一行。答 null 时拖不动，松手按单击处理 */
  lift(key: string): readonly QueueListRow[] | null;
  /** 松手：提起的几行挪到这一段第 `at` 行前面，`at` 等于 `count` 时放到末尾；答改动成没成 */
  drop(keys: readonly string[], at: number): Promise<boolean>;
  /** 没拖起来就松手：当单击处理 */
  click(key: string, event: globalThis.PointerEvent): void;
}

/**
 * 落点是第几行之前。按行高算、不读行的位置：行被让位挪开后再读会来回跳。空位开在 `open` 时，空位之后的行按
 * 下移一行后的中线比，指针停在空位里时落点不变
 */
export function dropIndex(
  y: number,
  rowHeight: number,
  count: number,
  open: number | null,
): number {
  const rows = y / rowHeight;
  const below = (limit: number, at: number) => Math.max(0, Math.min(limit, Math.ceil(at)));
  if (open === null) return below(count, rows - 0.5);
  return below(open, rows - 0.5) + below(count - open, rows - 1.5 - open);
}

/** 减去第 `splitAt` 行之前那行标题占的高，换成行首尾相接时的位置；落在标题上时算在它前面。`open` 同 `dropIndex` */
export function withoutHead(
  y: number,
  rowHeight: number,
  splitAt: number | null,
  open: number | null,
): number {
  if (splitAt === null) return y;
  const head = (open !== null && open <= splitAt ? splitAt + 1 : splitAt) * rowHeight;
  return y <= head ? y : Math.max(head, y - SPLIT_HEAD_HEIGHT);
}

/**
 * 队列页一段（插播队列、「接下来」）的拖动排序：按住行或手柄、挪过几像素才提起；提起时连同选中的几行一起走，
 * 原位变淡。拖动中落点让出一行空位，后面的行下移，提起的那一行跟着指针；松手后一次提交，空位留到数据读回、
 * 由补位接着走。只拖一行又落回原处时不提交。拖动中按 Esc 放下、不提交
 */
export function useQueueDrag(options: QueueDragOptions) {
  const [state, setState] = useState<QueueDragState | null>(null);
  const scope = useId();
  const latest = useRef(options);
  const cancel = useRef<(() => void) | null>(null);
  const finish = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    latest.current = options;
  });
  useLayoutEffect(() => () => finish.current?.(), []);

  useCommand({
    id: `queue.cancelDrag.${scope}`,
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    enabled: () => cancel.current !== null,
    run: () => cancel.current?.(),
  });

  const onPointerDown = (event: PointerEvent<HTMLDivElement>, key: string) => {
    if (event.button !== 0 || finish.current) return;
    const element = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const grabbedBox = element.getBoundingClientRect();
    const offsetX = startX - grabbedBox.left;
    const offsetY = startY - grabbedBox.top;
    const root = latest.current.list.current;
    const scroller = root?.closest('[data-queue-page]')?.parentElement;
    const row = latest.current.rows.find((item) => item.key === key);
    let lifted: readonly QueueListRow[] | null = null;
    let at: number | null = null;
    let validDrop = false;
    let pointerX = event.clientX;
    let pointerY = startY;
    let frame = 0;
    let lastTime = 0;
    element.setPointerCapture(pointerId);

    const place = (next: number | null) => {
      if (!root || next === at) return;
      at = next;
      if (next === null) closeDropGap(root);
      else openDropGap(root, next);
    };

    const update = () => {
      if (!row || !lifted || !root || !scroller) return;
      const bounds = root.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      validDrop =
        pointerX >= Math.max(bounds.left, viewport.left) &&
        pointerX <= Math.min(bounds.right, viewport.right) &&
        pointerY >= Math.max(bounds.top, viewport.top) &&
        pointerY <= Math.min(bounds.bottom, viewport.bottom);
      const { rowHeight, count, splitAt = null } = latest.current;
      const y = withoutHead(pointerY - bounds.top, rowHeight, splitAt, at);
      const next = validDrop ? dropIndex(y, rowHeight, count, at) : null;
      // 落回原处时顺序不变，不为它自己的原位让位
      place(next !== null && unmoved(lifted, next) ? null : next);
      setState({
        lifted: new Set(lifted.map((item) => item.key)),
        ghostX: pointerX - offsetX,
        ghostY: pointerY - offsetY,
        width: grabbedBox.width,
        grabbed: row,
      });
    };
    const scroll = (time: number) => {
      frame = 0;
      if (!lifted || !root || !scroller || !validDrop) return;
      const bounds = scroller.getBoundingClientRect();
      if (pointerX < bounds.left || pointerX > bounds.right) return;
      const edge = Math.min(SCROLL_EDGE, bounds.height / 2);
      const speed =
        pointerY < bounds.top + edge
          ? -Math.min(1, (bounds.top + edge - pointerY) / edge)
          : pointerY > bounds.bottom - edge
            ? Math.min(1, (pointerY - bounds.bottom + edge) / edge)
            : 0;
      if (speed === 0) return;
      const elapsed = lastTime ? Math.min(32, time - lastTime) : 16;
      lastTime = time;
      const before = scroller.scrollTop;
      // 落点只在这一段里找，往下滚到它的下沿露出为止；下沿已经露出时不动，不把视口拉回去
      const end = Math.max(before, root.getBoundingClientRect().bottom - bounds.bottom + before);
      scroller.scrollTop = Math.max(
        0,
        Math.min(end, before + (speed * SCROLL_SPEED * elapsed) / 1000),
      );
      if (scroller.scrollTop !== before) {
        update();
        frame = requestAnimationFrame(scroll);
      }
    };
    const move = (moved: globalThis.PointerEvent) => {
      if (!row || moved.pointerId !== pointerId) return;
      pointerX = moved.clientX;
      pointerY = moved.clientY;
      if (!lifted) {
        if (Math.hypot(pointerX - startX, pointerY - startY) < DRAG_SLOP) return;
        lifted = latest.current.lift(key);
      }
      update();
      if (!frame) {
        lastTime = 0;
        frame = requestAnimationFrame(scroll);
      }
    };
    /** 只拖一行、落点就在它的上沿或下沿：顺序不变 */
    const unmoved = (picked: readonly QueueListRow[], target: number) => {
      const only = picked.length === 1 ? picked[0] : undefined;
      const from = only ? latest.current.indexOf(only.key) : -1;
      return from >= 0 && (target === from || target === from + 1);
    };
    const end = (commit: boolean, released?: globalThis.PointerEvent) => {
      cancelAnimationFrame(frame);
      scroller?.removeEventListener('scroll', update);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', abort);
      element.removeEventListener('lostpointercapture', abort);
      if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
      cancel.current = null;
      finish.current = null;
      setState(null);
      if (!lifted) {
        if (commit && released) latest.current.click(key, released);
        return;
      }
      const target = at;
      if (!commit || target === null || !root || unmoved(lifted, target)) {
        place(null);
        return;
      }
      holdDropGap(root);
      void latest.current
        .drop(
          lifted.map((item) => item.key),
          target,
        )
        .then((done) => {
          setTimeout(() => closeDropGap(root, 'held'), done ? HOLD_MS : 0);
        });
    };
    const up = (released: globalThis.PointerEvent) => {
      if (released.pointerId !== pointerId) return;
      pointerX = released.clientX;
      pointerY = released.clientY;
      if (lifted) update();
      end(lifted ? validDrop : true, released);
    };
    const abort = () => end(false);
    cancel.current = abort;
    finish.current = abort;
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', abort);
    element.addEventListener('lostpointercapture', abort);
    scroller?.addEventListener('scroll', update, { passive: true });
  };

  return { drag: state, onPointerDown };
}
