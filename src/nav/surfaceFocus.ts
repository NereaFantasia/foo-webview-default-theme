import { editFieldOf } from '../kit/edit-menu/editField.ts';
import type { KeyInput } from './commandRegistry.ts';

/**
 * 焦点是否落在 `root` 之外的另一处界面上：外面的文本框里，或 Portal 挂出的弹出层（搜索下拉、菜单、对话框）里
 *
 * 视频页、消息中心这类界面把 Esc 登记在浮层层，先于输入框层分派；同一层按登记先后问，不按打开先后，
 * 之后在它们上面打开的搜索下拉反而排在后面。焦点在别处时 Esc 归那边，这些界面不认领。
 * `root` 为 null 时只看焦点在不在文本框或弹出层里；Fluent 的对话框与 Popover 自己处理面板里的 Esc，可以传 null
 */
export function focusOnOtherSurface(root: Element | null): boolean {
  const focused = document.activeElement;
  if (!focused || root?.contains(focused)) return false;
  return editFieldOf(focused) !== null || focused.closest('[data-portal-node]') !== null;
}

/**
 * 关闭命令同时认领后退键与鼠标后退键时用：只有 Esc 按焦点所在让出。后退照常关掉这一层，
 * 否则后退会落到全局命令，让背后的页面后退
 */
export function escapeOnOtherSurface(input: KeyInput | undefined, root: Element | null): boolean {
  return input?.key === 'Escape' && focusOnOtherSurface(root);
}
