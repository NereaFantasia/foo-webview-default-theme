import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { reducedMotionAtom } from './reducedMotion.ts';
import { STEADY_REST, STEADY_SCALE } from './steadyText.ts';
import { CURVE, DURATION_MS } from './timing.ts';

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement)
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  return null;
}

/**
 * 竖排的几块陆续取到内容时，已有的几块平移到新位置让位；新的一块由自己的样式淡入。块是 `target` 里匹配 `parts` 的元素
 *
 * 只在所在的滚动区停在顶端时播：滚动过之后浏览器会锚定滚动位置，可见内容的位置不变。宽度变化引起的重排直接到位
 */
export function useArrivalMotion(target: RefObject<HTMLElement | null>, parts: string): void {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const latest = useRef(reduced);
  useLayoutEffect(() => {
    latest.current = reduced;
  });
  useLayoutEffect(() => {
    const element = target.current;
    if (!element) return;
    const scroller = scrollerOf(element);
    let tops = new Map<HTMLElement, number>();
    let width = element.clientWidth;
    // 回调在排版之后、绘制之前，新位置不会先露出一帧
    const observer = new ResizeObserver(() => {
      const next = new Map<HTMLElement, number>();
      // 从 `element` 的上缘量起：外层播位移动画期间会临时成为 `offsetTop` 的参照，直接比较前后两次会多出一段距离
      for (const part of element.querySelectorAll<HTMLElement>(parts))
        next.set(part, part.offsetTop - (part.offsetParent === element ? 0 : element.offsetTop));
      const still = !latest.current && !scroller?.scrollTop && element.clientWidth === width;
      for (const [part, top] of next) {
        const from = tops.get(part);
        if (!still || from === undefined || from === top) continue;
        // 叠加播放：上一次让位尚未结束时，从当前可见的位置继续
        part.animate(
          [
            { transform: `translateY(${from - top}px) scale(${STEADY_SCALE})` },
            { transform: STEADY_REST },
          ],
          {
            duration: DURATION_MS.normal,
            easing: CURVE.pointToPoint.timing,
            composite: 'add',
          },
        );
      }
      tops = next;
      width = element.clientWidth;
    });
    // 分栏时较短的一栏变高不改变外层的高度，各栏也要看
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [target, parts]);
}
