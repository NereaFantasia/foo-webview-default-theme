import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useRef, type RefObject } from 'react';
import type { InsertSpot } from '../../host/hostPlaylists.ts';
import { useService } from '../../kit/useService.ts';
import { QUEUE_DROP } from '../../track/drop/dropTarget.ts';
import { useDropSlots } from '../../track/drop/useDropSlots.ts';
import { autoplaySplitAtom, autoplayStartAtom } from '../autoplayTail.ts';
import { playNextBlockedAtom } from '../playSequence.ts';
import { closeDropGap, markDropEnd, openDropGap } from './queueMotionDom.ts';
import { queueKey } from './queueServices.ts';
import { queueViewAtom } from './queueState.ts';
import { upListAtom } from './upNext.ts';
import { upNextEditable } from './upNextEdits.ts';
import { dropIndex, withoutHead } from './useQueueDrag.ts';

interface QueueDropOptions {
  /** 队列页的根 */
  readonly root: RefObject<HTMLElement | null>;
  /** 插播队列那一段的列表 */
  readonly queued: RefObject<HTMLElement | null>;
  /** 「接下来」那一段的列表 */
  readonly upcoming: RefObject<HTMLElement | null>;
  readonly rowHeight: number;
}

/**
 * 外部文件拖到队列页的行上时，在两行之间让出空位，松手插在那里；松手会加到队列末尾时，不论拖在窗口哪里，都在末尾
 * 让出空位并画线，后面还有自动播放接上的曲目时只让出空位。「接下来」按随机类顺序播放、或不来自播放序列时不能插进它中间
 */
export function useQueueDrop({ root, queued, upcoming, rowHeight }: QueueDropOptions): void {
  const store = useStore();
  const { deps } = useService(queueKey);
  const queueLength = useAtomValueRawSync(queueViewAtom).entries.length;
  const { sourceCount } = useAtomValueRawSync(upListAtom);
  const open = useRef<{ readonly list: HTMLElement; readonly at: number } | null>(null);

  const close = () => {
    if (open.current) closeDropGap(open.current.list);
    open.current = null;
  };
  const place = (list: HTMLElement, at: number, count: number) => {
    if (open.current?.list !== list) close();
    if (open.current?.at !== at) openDropGap(list, at);
    markDropEnd(list, at === count);
    open.current = { list, at };
    return at;
  };
  /** 在这一段里让出空位，答空位之后是第几行 */
  const gap = (list: HTMLElement, y: number, count: number, splitAt: number | null = null) => {
    const held = open.current?.list === list ? open.current.at : null;
    const top = list.getBoundingClientRect().top;
    const at = withoutHead(y - top, rowHeight, splitAt, held);
    return place(list, dropIndex(at, rowHeight, count, held), count);
  };

  useDropSlots(root, {
    target: QUEUE_DROP,
    // 加进播放序列或插播队列都会变大
    length: queueLength + sourceCount,
    scroller: () => root.current?.parentElement ?? null,
    over(target, y): InsertSpot | null {
      const queue = queued.current;
      if (queue?.contains(target)) {
        const total = store.get(queueViewAtom).entries.length;
        return { list: null, before: gap(queue, y, total), total };
      }
      const list = upcoming.current;
      const view = store.get(upListAtom);
      const first = view.rows[0];
      if (
        list?.contains(target) &&
        view.list &&
        first &&
        upNextEditable(view, deps.libraryList) &&
        !store.get(playNextBlockedAtom)
      ) {
        // 「接下来」第一行在播放序列里的行号
        const floor = first.row - first.offset;
        const before = floor + gap(list, y, view.total, store.get(autoplaySplitAtom));
        return { list: view.list.guid, before, total: view.sourceCount };
      }
      return null;
    },
    tail() {
      const view = store.get(upListAtom);
      // 没有列出的列表时，不知道会加进播放序列还是插播队列
      if (!view.list || view.refreshing || !root.current) return null;
      const sequence = view.list.name === deps.libraryList;
      const list = (sequence ? upcoming : queued).current;
      const count = sequence ? view.total : store.get(queueViewAtom).entries.length;
      if (!list || count === 0) return null;
      // 自动播放接上的曲目排在新加的后面
      const at = (sequence ? store.get(autoplayStartAtom) : null) ?? count;
      place(list, at, count);
      if (at < count) return list.getBoundingClientRect().top + (at + 1) * rowHeight;
      const below = Number.parseFloat(getComputedStyle(root.current).paddingBottom) || 0;
      return list.getBoundingClientRect().bottom + below;
    },
    clear: close,
  });
}
