import { useStore } from 'jotai/react';
import { useLayoutEffect, type RefObject } from 'react';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { springPath, type SpringPath, type SpringShape } from '../motion/spring.ts';

// 临界阻尼不回弹，约 0.3 秒到位
const GLIDE: SpringShape = { damping: 1, response: 0.22 };

/** 列头与虚拟行带共用原生横向滚动位置；纵向仍由各页面原有的滚动容器负责 */
export function useTableHorizontalScroll(
  root: RefObject<HTMLElement | null>,
  horizontal: RefObject<HTMLElement | null>,
): void {
  const store = useStore();
  useLayoutEffect(() => {
    const table = root.current;
    const bar = horizontal.current;
    if (!table || !bar) return;
    const follow = () => {
      table.style.setProperty('--table-scroll-left', `${bar.scrollLeft}px`);
      bar.dataset['overflow'] = String(bar.scrollWidth > bar.clientWidth);
    };
    // `written` 是上次写入后读回的位置：读到别的值，说明拖滚动条、拖列等别处改过滚动位置
    let glide:
      { path: SpringPath; since: number; to: number; written: number; frame: number } | undefined;
    const step = () => {
      if (!glide) return;
      if (Math.abs(bar.scrollLeft - glide.written) > 1) {
        glide = undefined;
        return;
      }
      const seconds = (performance.now() - glide.since) / 1000;
      const done = seconds >= glide.path.seconds;
      bar.scrollLeft = done ? glide.to : glide.path.at(seconds).value;
      follow();
      if (done) glide = undefined;
      else {
        glide.written = bar.scrollLeft;
        glide.frame = requestAnimationFrame(step);
      }
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      const delta = event.deltaX || (event.shiftKey ? event.deltaY : 0);
      if (!delta) return;
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bar.clientWidth : 1;
      const live = glide && Math.abs(bar.scrollLeft - glide.written) <= 1 ? glide : undefined;
      // 滑行途中接着滚，距离从上一次的终点累加
      const from = live?.to ?? bar.scrollLeft;
      const to = Math.max(0, Math.min(bar.scrollWidth - bar.clientWidth, from + delta * scale));
      if (!live && Math.abs(to - from) < 1) return;
      event.preventDefault();
      const now = performance.now();
      const velocity = live ? live.path.at((now - live.since) / 1000).velocity : 0;
      if (glide) cancelAnimationFrame(glide.frame);
      glide = undefined;
      if (store.get(reducedMotionAtom)) {
        bar.scrollLeft = to;
        follow();
        return;
      }
      const written = bar.scrollLeft;
      const path = springPath(GLIDE, written, velocity, to);
      glide = { path, since: now, to, written, frame: requestAnimationFrame(step) };
    };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      const cell =
        target instanceof Element ? target.closest<HTMLElement>('[data-column-id]') : null;
      if (!cell) return;
      const bounds =
        table.firstElementChild?.getBoundingClientRect() ?? bar.getBoundingClientRect();
      const box = cell.getBoundingClientRect();
      if (box.left < bounds.left) bar.scrollLeft += box.left - bounds.left;
      else if (box.right > bounds.right)
        bar.scrollLeft += Math.min(box.right - bounds.right, box.left - bounds.left);
      follow();
    };
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = undefined;
        follow();
      });
    });
    observer.observe(bar);
    if (bar.firstElementChild) observer.observe(bar.firstElementChild);
    bar.addEventListener('scroll', follow, { passive: true });
    table.addEventListener('wheel', wheel, { passive: false });
    table.addEventListener('focusin', focus);
    follow();
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (glide) cancelAnimationFrame(glide.frame);
      bar.removeEventListener('scroll', follow);
      table.removeEventListener('wheel', wheel);
      table.removeEventListener('focusin', focus);
    };
  }, [root, horizontal, store]);

  useLayoutEffect(() => {
    const bar = horizontal.current;
    if (bar) root.current?.style.setProperty('--table-scroll-left', `${bar.scrollLeft}px`);
  });
}
