import { useCallback, useEffect, useRef, useState } from 'react';
import { SCROLL_IDLE_MS } from '../../covers/fastScroll.ts';
import { keyMenuOpen, onKeyMenuGone } from '../../motion/keyMenu.ts';

// 悬停的反应有两种时候要延后：
// - 滚动时图块从静止的指针下经过，浏览器照样派发悬停。停下时指针还在哪块上，哪块才出悬停键
// - 从「更多」键长出来的菜单开着时页面不接指针，浏览器当作指针离开。键留到菜单收回它里面、弹回停稳，再按指针所在处定

const waiting = new Set<() => void>();
let scrolling = false;
let idle: ReturnType<typeof setTimeout> | undefined;
let users = 0;

function flush() {
  if (scrolling || keyMenuOpen()) return;
  const reactions = [...waiting];
  waiting.clear();
  for (const react of reactions) react();
}

function settle() {
  scrolling = false;
  flush();
}

function onScroll() {
  scrolling = true;
  clearTimeout(idle);
  idle = setTimeout(settle, SCROLL_IDLE_MS);
}

let ignoreMenus: (() => void) | undefined;

/** 各图块共用一份监视：第一块挂上时开始，最后一块卸下时停。scroll 不冒泡，在文档上用捕获监听 */
function retain(): () => void {
  users += 1;
  if (users === 1) {
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    ignoreMenus = onKeyMenuGone(flush);
  }
  return () => {
    users -= 1;
    if (users > 0) return;
    ignoreMenus?.();
    document.removeEventListener('scroll', onScroll, { capture: true });
    clearTimeout(idle);
    scrolling = false;
  };
}

export interface HoverAfterScroll {
  /** 指针进入：当场执行 `show`，滚动中或键的菜单还没收完时延后；替换这一块上一次还没执行的 */
  readonly enter: (show: () => void) => void;
  /** 指针离开：取消还没执行的，再执行 `hide`。键的菜单还没收完时延后，滚动中不延后 */
  readonly leave: (hide?: () => void) => void;
}

/** 悬停的反应避开滚动与从键打开的菜单；两个函数的引用固定 */
export function useHoverAfterScroll(): HoverAfterScroll {
  const pending = useRef<(() => void) | null>(null);
  const react = useCallback((next: (() => void) | undefined, later: boolean) => {
    if (pending.current) waiting.delete(pending.current);
    pending.current = null;
    if (!next) return;
    if (!later) {
      next();
      return;
    }
    pending.current = next;
    waiting.add(next);
  }, []);
  const enter = useCallback((show: () => void) => react(show, scrolling || keyMenuOpen()), [react]);
  const leave = useCallback((hide?: () => void) => react(hide, keyMenuOpen()), [react]);
  useEffect(() => {
    const release = retain();
    return () => {
      leave();
      release();
    };
  }, [leave]);
  return { enter, leave };
}

/** 指针是否停在元素上：滚动中经过的不算，从里面的键打开菜单期间一直算。`hoverProps` 挂在这个元素上 */
export function useSettledHover() {
  const [hovered, setHovered] = useState(false);
  const { enter, leave } = useHoverAfterScroll();
  return {
    hovered,
    hoverProps: {
      onPointerEnter: () => enter(() => setHovered(true)),
      onPointerLeave: () => leave(() => setHovered(false)),
    },
  };
}
