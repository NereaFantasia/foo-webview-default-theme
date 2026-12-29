import { useFocusFinders } from '@fluentui/react-components';
import { useEffect, useState, type RefObject } from 'react';

/** 要滚动到的位置：一段滚动距离，或一项设置 */
export type RevealTarget =
  | { readonly top: number }
  | {
      /** 依次查找的名称，定位到第一个显示着的 */
      readonly spots: readonly string[];
      /** 所在的卡。同一页有几个同名的项时，取这张卡里的 */
      readonly card: string | undefined;
      /** 一项都没有找到，或找到的项没有可聚焦的控件时，焦点交给这个 id 的元素 */
      readonly fallback: string;
    };

/** 高亮保持与淡出合计的时长，毫秒 */
const HIGHLIGHT_MS = 1800;
/** 高亮保持到总时长的这个比例，之后淡出 */
const HIGHLIGHT_HOLD = 0.6;

function itemIn(root: Element, title: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-settings-item="${CSS.escape(title)}"]`);
}

function spotIn(column: HTMLElement, spots: readonly string[], card: string | undefined) {
  const inside = card === undefined ? null : itemIn(column, card);
  for (const title of spots) {
    const item = (inside && itemIn(inside, title)) ?? itemIn(column, title);
    if (item) return item;
  }
  return null;
}

/**
 * 换好页面之后滚动到指定的位置。定位到一项设置时，把它滚动到中间并短暂高亮，焦点移到它的第一个控件上。
 * 等到下一帧才执行，那时换上的内容已经挂载，展开卡也已展开
 */
export function useRevealSetting(
  column: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
): (target: RevealTarget) => void {
  const { findFirstFocusable } = useFocusFinders();
  const [target, setTarget] = useState<RevealTarget | null>(null);
  useEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const view = scroller.current;
      if (!view || !column.current) return;
      if ('top' in target) {
        view.scrollTop = target.top;
        return;
      }
      const item = spotIn(column.current, target.spots, target.card);
      const control = item && findFirstFocusable(item);
      (control ?? document.getElementById(target.fallback))?.focus({ preventScroll: true });
      if (!item) return;
      const { top, height } = item.getBoundingClientRect();
      view.scrollTop +=
        top - view.getBoundingClientRect().top - Math.max(0, view.clientHeight - height) / 2;
      const shown = { boxShadow: 'inset 0 0 0 100vmax var(--bg-selected)' };
      item.animate(
        [
          shown,
          { ...shown, offset: HIGHLIGHT_HOLD },
          { boxShadow: 'inset 0 0 0 100vmax transparent' },
        ],
        HIGHLIGHT_MS,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [target, column, scroller, findFirstFocusable]);
  return setTarget;
}
