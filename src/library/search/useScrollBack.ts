import { useCallback, useEffect, useRef } from 'react';
import { RESTORE_WINDOW_MS } from '../../kit/scrollRestore.ts';

const TAKEN_OVER = ['wheel', 'pointerdown', 'keydown'] as const;

function scrollBack(scroller: HTMLElement, top: number): () => void {
  const reached = () => {
    scroller.scrollTop = top;
    return Math.abs(scroller.scrollTop - top) < 1;
  };
  reached();
  const observer = new ResizeObserver(() => {
    if (reached()) stop();
  });
  // 同一帧里晚挂上的列表还可能动滚动区，所以到位了也等这一帧排版后再核对一次
  for (const child of scroller.children) observer.observe(child);
  const timer = setTimeout(() => stop(), RESTORE_WINDOW_MS);
  function stop(): void {
    observer.disconnect();
    clearTimeout(timer);
    for (const type of TAKEN_OVER) scroller.removeEventListener(type, stop);
  }
  for (const type of TAKEN_OVER) scroller.addEventListener(type, stop, { passive: true });
  return stop;
}

/**
 * 把滚动区放回离开时的位置。封面网格量过宽度才有高度，内容还不够高时随它变高再试，
 * 直到到位、用户自己操作这块滚动区，或超过 `RESTORE_WINDOW_MS`
 */
export function useScrollBack() {
  const stop = useRef(() => {});
  const cancel = useCallback(() => stop.current(), []);
  useEffect(() => cancel, [cancel]);
  const restore = useCallback((scroller: HTMLElement, top: number) => {
    stop.current();
    stop.current = scrollBack(scroller, top);
  }, []);
  return { restore, cancel };
}
