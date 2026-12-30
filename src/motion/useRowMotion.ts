import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { reducedMotionAtom } from './reducedMotion.ts';
import { STEADY_REST, STEADY_SCALE } from './steadyText.ts';
import { CURVE, DURATION_MS } from './timing.ts';

/**
 * 竖排的几行按列表增删播放：留下的行从原位置平移到新位置，167 ms 点到点；新的一行等让位播完再 83 ms 淡入，没有行要让位时
 * 当即淡入。行是 `target` 的直接子元素，在调用它的组件每次渲染后比对；行自己的状态引起的高度变化不在此列。首次挂载不播
 */
export function useRowMotion(target: RefObject<HTMLElement | null>): void {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const tops = useRef<ReadonlyMap<Element, number>>(new Map());
  useLayoutEffect(() => {
    const before = tops.current;
    const rows = [...(target.current?.children ?? [])].filter((row) => row instanceof HTMLElement);
    // 布局位置，不含变换：上一次让位还没播完时也量得准
    const origin = rows[0]?.offsetTop ?? 0;
    tops.current = new Map(rows.map((row) => [row, row.offsetTop - origin]));
    if (!before.size || reduced) return;
    const shifts = rows.map((row) => {
      const from = before.get(row);
      return from === undefined ? null : from - (tops.current.get(row) ?? from);
    });
    const making = shifts.some((shift) => shift);
    rows.forEach((row, at) => {
      const shift = shifts[at];
      if (shift === null)
        row.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: DURATION_MS.faster,
          delay: making ? DURATION_MS.fast : 0,
          easing: CURVE.linear.timing,
          fill: 'backwards',
        });
      else if (shift)
        row.animate(
          [
            { transform: `translateY(${shift}px) scale(${STEADY_SCALE})` },
            { transform: STEADY_REST },
          ],
          // 叠加播放：上一次让位尚未结束时，从当前可见的位置继续
          { duration: DURATION_MS.fast, easing: CURVE.pointToPoint.timing, composite: 'add' },
        );
    });
  });
}
