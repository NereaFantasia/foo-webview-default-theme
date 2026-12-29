import type { PositioningRect } from '@fluentui/react-components';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { contextMenuBounds, type ContextMenuViewport } from './contextMenuGeometry.ts';

/** 菜单与下拉列表离可用区域各边的留白，CSS 像素 */
const EDGE = 12;

interface MenuArea {
  readonly window: ContextMenuViewport;
  /** 窗口去掉标题栏的部分，`top` 是标题栏下沿 */
  readonly viewport: ContextMenuViewport;
  /** 标题栏下沿到窗口顶部的距离；没有标题栏（迷你窗口）时为 0 */
  readonly inset: number;
}

/** 服务端渲染没有 `window` 与 `document`，取零；菜单关着不画内容，用不上 */
const NONE: ContextMenuViewport = { width: 0, height: 0, left: 0, top: 0 };
const EMPTY: MenuArea = { window: NONE, viewport: NONE, inset: 0 };

let area = EMPTY;
const listeners = new Set<() => void>();
let titlebar: Element | null = null;
let titlebarObserver: ResizeObserver | null = null;

function read(): MenuArea {
  if (typeof window === 'undefined' || typeof document === 'undefined') return EMPTY;
  const visual = window.visualViewport;
  const bar = document.querySelector('[data-titlebar]');
  const inset = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
  const whole = {
    width: visual?.width ?? window.innerWidth,
    height: visual?.height ?? window.innerHeight,
    left: visual?.offsetLeft ?? 0,
    top: visual?.offsetTop ?? 0,
  };
  return {
    window: whole,
    viewport: { ...whole, top: whole.top + inset, height: Math.max(0, whole.height - inset) },
    inset,
  };
}

function same(a: MenuArea, b: MenuArea): boolean {
  const [x, y] = [a.window, b.window];
  return (
    a.inset === b.inset &&
    x.width === y.width &&
    x.height === y.height &&
    x.left === y.left &&
    x.top === y.top
  );
}

/** 快照只在值变了时换新对象：`useSyncExternalStore` 按引用判断要不要重绘 */
function refresh(): void {
  const next = read();
  if (same(next, area)) return;
  area = next;
  for (const listener of listeners) listener();
}

/** 播放栏挪进、挪出标题栏时标题栏换高度，窗口尺寸不变，要另外观察 */
function update(): void {
  const bar = document.querySelector('[data-titlebar]');
  if (bar !== titlebar) {
    titlebarObserver?.disconnect();
    titlebar = bar;
    if (bar) {
      titlebarObserver ??= new ResizeObserver(update);
      titlebarObserver.observe(bar);
    }
  }
  refresh();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    update();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener('resize', update);
    window.visualViewport?.removeEventListener('resize', update);
    window.visualViewport?.removeEventListener('scroll', update);
    titlebarObserver?.disconnect();
    titlebar = null;
  };
}

/** 没人订阅时窗口事件没人听，快照可能过期，现读一次 */
function snapshot(): MenuArea {
  if (listeners.size === 0) refresh();
  return area;
}

/** 窗口去掉标题栏的部分，现读一次，不订阅变化。给只在显示时才定位的内容用 */
export function areaBelowTitlebar(): PositioningRect {
  const { left, top, width, height } = snapshot().viewport;
  return { x: left, y: top, width, height };
}

/**
 * 标题栏里打开的菜单可以盖住标题栏：可用范围取整个窗口，弹出层退出拖动区（`theme/MenuSurface.tsx`）。
 * 标题栏与占满窗口高度的导航行给出 true
 */
export const OverTitlebarContext = createContext(false);

/**
 * 菜单与下拉列表的可用范围：窗口去掉标题栏，四边各留 `EDGE`。标题栏是宿主的拖动区，浮层压上去的那一段接不到点击，
 * 所以列表的高度与定位边界都从标题栏下沿算起；`OverTitlebarContext` 里取整个窗口。各处菜单共用一份窗口与标题栏的订阅，
 * 尺寸变了跟着重算
 */
export function useScrollMenuBounds() {
  const over = useContext(OverTitlebarContext);
  const area = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  const viewport = over ? area.window : area.viewport;
  return {
    viewport,
    bounds: contextMenuBounds(viewport, EDGE),
    boundaryPadding: { top: (over ? 0 : area.inset) + EDGE, end: EDGE, bottom: EDGE, start: EDGE },
  };
}
