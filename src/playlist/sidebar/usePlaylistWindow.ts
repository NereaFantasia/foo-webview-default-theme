import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import type { PlaylistInfo } from 'foo-webview-sdk';
import { useLayoutEffect, useState, type RefObject } from 'react';

/** 列表超过这么多张时按视口渲染，不到时全部画出 */
export const VIEWPORT_MIN = 200;

/** 一行加行距的估计高度；实际高度画出来后按行量 */
const ROW_ESTIMATE = 34;

export interface PlaylistRow {
  readonly entry: PlaylistInfo;
  /** 在筛选后的清单里的位置 */
  readonly index: number;
  /** 按视口渲染时这一行在行容器里的纵向位置；全部画出时为 null */
  readonly top: number | null;
}

export interface PlaylistWindow {
  readonly windowed: boolean;
  readonly rows: readonly PlaylistRow[];
  /** 行容器的总高 */
  readonly height: number;
  /** 交给每一行外那一层的 ref，量出实际高度 */
  readonly measure: (element: HTMLElement | null) => void;
}

/**
 * 播放列表节画哪几行。超过 `VIEWPORT_MIN` 张时只画视口附近的一段，`pinned` 里的几张（焦点所在、改名中、
 * 拖着的、菜单开着的、等着聚焦的）不论在哪都画：卸掉焦点所在的那一行，焦点会掉到页面上
 *
 * `scroller` 是整节的滚动区，`list` 是行容器。行容器上面还有筛选框、提示条与「新建」等几项，量出它们的总高
 * 交给虚拟器作滚动起点；`head` 是这几项此刻的状态，变了就重量
 */
export function usePlaylistWindow(
  scroller: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  shown: readonly PlaylistInfo[],
  pinned: readonly (string | null | undefined)[],
  head: string,
): PlaylistWindow {
  const windowed = shown.length > VIEWPORT_MIN;
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const area = scroller.current;
    const box = list.current;
    if (!windowed || !area || !box) return;
    const next =
      box.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop;
    if (Math.abs(next - margin) > 0.5) setMargin(next);
  }, [scroller, list, windowed, margin, head]);
  // 钉住的行连同上下各一行：焦点行滚出视口后，方向键按文档顺序找到的仍是它在清单里的邻行
  const pins = pinned.flatMap((guid) => {
    const at = guid ? shown.findIndex((entry) => entry.guid === guid) : -1;
    return at < 0 ? [] : [at - 1, at, at + 1].filter((index) => index >= 0 && index < shown.length);
  });
  const virtual = useVirtualizer({
    count: windowed ? shown.length : 0,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_ESTIMATE,
    overscan: 8,
    scrollMargin: margin,
    getItemKey: (index) => shown[index]?.guid ?? index,
    // 钉住的行也按位置排进去，文档顺序与清单顺序一致，方向键与拖动按文档顺序找行
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...pins])].sort((a, b) => a - b),
  });
  if (!windowed) {
    return {
      windowed,
      rows: shown.map((entry, index) => ({ entry, index, top: null })),
      height: 0,
      measure: () => undefined,
    };
  }
  return {
    windowed,
    rows: virtual.getVirtualItems().flatMap((item) => {
      const entry = shown[item.index];
      return entry ? [{ entry, index: item.index, top: item.start - margin }] : [];
    }),
    height: virtual.getTotalSize(),
    measure: virtual.measureElement,
  };
}
