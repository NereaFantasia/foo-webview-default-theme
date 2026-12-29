import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useService } from '../../kit/useService.ts';
import { dropsKey, type DropSlots } from './drops.ts';

export interface DropList extends Pick<DropSlots, 'target' | 'over' | 'clear'> {
  /** 列表的长度，加入曲目后变大；用来认新加的几首画出来了没有 */
  readonly length: number;
  /** 列表跟着滚的元素 */
  scroller(): HTMLElement | null;
  /**
   * 画出末尾的位置，答末尾连同它下面留白的下沿，视口纵坐标，CSS 像素。画不出时答 null；末尾没滚进视口时位置可以不画，
   * 滚到之后会再调一次
   */
  tail(): number | null;
}

/** 在 `element` 挂载期间登记成能插入的列表，见 `DropSlots`。`element` 须与所在组件一同挂载 */
export function useDropSlots(element: RefObject<Element | null>, list: DropList): void {
  const drops = useService(dropsKey);
  const latest = useRef(list);
  useLayoutEffect(() => {
    latest.current = list;
  });
  const [follow] = useState(() => createTailFollow(() => latest.current));
  const { target, length } = list;
  useLayoutEffect(() => follow.grew(), [follow, length]);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return undefined;
    return drops.addSlots(node, {
      target,
      over(at, y) {
        const spot = latest.current.over(at, y);
        // 从末尾回到两行之间：先滚回原处，位置在下一次经过时按新的行算
        if (spot) follow.back();
        return spot;
      },
      tail: (scroll) => follow.tail(scroll),
      clear() {
        latest.current.clear();
        follow.back();
      },
      land(added) {
        latest.current.clear();
        follow.land(added);
      },
    });
  }, [drops, element, follow, target]);
}

/** 加入成功之后，列表最迟这么久画出新加的几首，毫秒 */
const SETTLE_MS = 2000;

/** 拖着时把列表滚到末尾、离开时滚回原处，加入之后跟到新加的几首 */
function createTailFollow(list: () => DropList) {
  // 滚到末尾之前的位置，没有滚过时为 null
  let home: number | null = null;
  // 松手时列表的长度，等它变大；没有在等时为 null。只挪了位置时长度不变，等到 `until` 为止
  let waiting: { readonly length: number; until: number } | null = null;

  function toEnd(): void {
    const scroller = list().scroller();
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }
  function back(): void {
    const scroller = list().scroller();
    if (scroller && home !== null) scroller.scrollTop = home;
    home = null;
  }
  return {
    back,
    tail(scroll: boolean): boolean {
      const bottom = list().tail();
      const scroller = list().scroller();
      if (bottom === null || !scroller) return false;
      if (scroll && home === null && bottom > scroller.getBoundingClientRect().bottom + 1) {
        home = scroller.scrollTop;
        toEnd();
      }
      return true;
    },
    land(added: Promise<boolean>): void {
      const mine = { length: list().length, until: Infinity };
      waiting = mine;
      void added.then((done) => {
        if (done) mine.until = performance.now() + SETTLE_MS;
        else {
          waiting = null;
          back();
        }
        home = null;
      });
    },
    /** 列表的长度变了 */
    grew(): void {
      if (waiting === null || list().length <= waiting.length) return;
      if (performance.now() < waiting.until) toEnd();
      waiting = null;
    },
  };
}
