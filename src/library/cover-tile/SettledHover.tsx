import type { ComponentProps } from 'react';
import { useSettledHover } from './useHoverAfterScroll.ts';

/** 悬停时带 `data-hovered` 的 div，滚动中经过指针的不算。给逐项渲染、不能各自调 `useSettledHover` 的列表用 */
export function SettledHover(props: ComponentProps<'div'>) {
  const { hovered, hoverProps } = useSettledHover();
  return <div {...props} {...hoverProps} data-hovered={hovered || undefined} />;
}
