import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  createDragHover,
  type DragHover,
  type DragHoverOptions,
  type DragHoverSpot,
} from './dragHover.ts';

export interface DragHoverTargets extends DragHoverOptions {
  /** 拖动经过的元素在入口上、在弹出的浮层里，还是在别处 */
  spotOf(target: Node): DragHoverSpot;
}

/** 在整个窗口上听拖动，按 `createDragHover` 的时机弹出与收起浮层。`spotOf` 与各回调取最近一次渲染的 */
export function useDragHover(targets: DragHoverTargets): DragHover {
  const latest = useRef(targets);
  useLayoutEffect(() => {
    latest.current = targets;
  });
  const [hover] = useState(() =>
    createDragHover({
      isOpen: () => latest.current.isOpen(),
      open: () => latest.current.open(),
      close: () => latest.current.close(),
    }),
  );
  useEffect(() => {
    const onOver = ({ target }: DragEvent) =>
      hover.over(target instanceof Node ? latest.current.spotOf(target) : null);
    // 拖出窗口时 relatedTarget 为 null，当作到了别处
    const onLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) hover.over(null);
    };
    const onEnd = () => hover.end();
    document.addEventListener('dragover', onOver);
    document.addEventListener('dragleave', onLeave);
    // 听在 window 的冒泡阶段，排在加入曲目的 `drops.ts` 之后：收起浮层会换掉键里的图标，先收起的话，
    // 指针下的元素已经脱离页面，认不出落在哪个键上
    window.addEventListener('drop', onEnd);
    document.addEventListener('dragend', onEnd, true);
    return () => {
      document.removeEventListener('dragover', onOver);
      document.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onEnd);
      document.removeEventListener('dragend', onEnd, true);
      hover.dispose();
    };
  }, [hover]);
  return hover;
}
