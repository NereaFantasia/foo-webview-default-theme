export interface ContextMenuPoint {
  readonly x: number;
  readonly y: number;
}

export interface ContextMenuViewport {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
}

export const CONTEXT_MENU_WIDTH = 180;
export const CONTEXT_MENU_MAX_WIDTH = 420;
/** 下拉列表的最大高度，CSS 像素。菜单不设上限，可用区域放不下时才滚动 */
export const OPTION_LIST_MAX_HEIGHT = 600;

export function contextMenuBounds(viewport: ContextMenuViewport, edge: number) {
  return {
    width: Math.max(0, Math.min(CONTEXT_MENU_MAX_WIDTH, viewport.width - edge * 2)),
    height: Math.max(0, viewport.height - edge * 2),
  };
}

/** 按父层两侧真实可用宽度判断，不以固定窗口断点代替 */
export function contextMenuCascadeWidth(
  parent: Pick<DOMRect, 'left' | 'right'>,
  viewport: ContextMenuViewport,
  edge: number,
  gap: number,
): number {
  const before = parent.left - viewport.left - edge - gap;
  const after = viewport.left + viewport.width - parent.right - edge - gap;
  return Math.max(0, Math.min(CONTEXT_MENU_MAX_WIDTH, Math.max(before, after)));
}
