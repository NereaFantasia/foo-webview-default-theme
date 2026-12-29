import { Tooltip } from './Tooltip.tsx';
import type { ReactElement } from 'react';

/**
 * 不可用的项包一层提示，写它为什么不可用；没有原因时原样返回。项要保持可聚焦（菜单项禁用后本来就可聚焦，
 * 按钮用 `disabledFocusable`），键盘移到它上面时才读得到原因
 */
export function ReasonTooltip({
  reason,
  children,
}: {
  readonly reason: string | undefined;
  readonly children: ReactElement;
}) {
  return reason ? (
    // 菜单里提示贴着上一项出，不接指针，才不会挡住它
    <Tooltip
      content={{ children: reason, style: { pointerEvents: 'none' } }}
      relationship="description"
    >
      {children}
    </Tooltip>
  ) : (
    children
  );
}
