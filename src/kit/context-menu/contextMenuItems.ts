import type { ReactElement } from 'react';

interface ContextItemLabel {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactElement;
  readonly detail?: string;
  /** 名称后的徽章，用于标明该项的身份（如「默认」），不用于说明文字 */
  readonly badge?: string;
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly data?: Readonly<Record<`data-${string}`, string | number>>;
}

export interface ContextMenuCommand extends ContextItemLabel {
  readonly kind: 'command';
  /** 显示在右侧的快捷键。已登记的命令使用 `nav/commandRegistry.ts` 的 `keyHint` 生成 */
  readonly keys?: string;
  /** 画在名称的位置，代替文字，自带无障碍名称 */
  readonly view?: ReactElement;
  readonly checked?: boolean;
  readonly check?: 'radio' | 'checkbox';
  readonly onSelect: () => void;
  readonly keepOpen?: boolean;
  /** 同一行右侧的展开键打开的子菜单，用于这条命令的其他选项。展开键只画箭头，无障碍名称取子菜单的 `label` */
  readonly branch?: ContextMenuBranch;
}

export interface ContextMenuBranch extends ContextItemLabel {
  readonly kind: 'submenu';
  /** 画在右侧，代替 `detail` 的文字，自带无障碍名称 */
  readonly mark?: ReactElement;
  readonly items: readonly ContextMenuEntry[];
}

export interface ContextMenuSeparator {
  readonly kind: 'separator';
  readonly id: string;
}

export interface ContextMenuStatus {
  readonly kind: 'status';
  readonly id: string;
  readonly label: string;
  /** 代替文字画出来的内容 */
  readonly view?: ReactElement;
}

export type ContextMenuEntry =
  ContextMenuCommand | ContextMenuBranch | ContextMenuSeparator | ContextMenuStatus;

/** 移除首尾与连续重复的分隔线，其余条目保持不变，包括空的子菜单 */
export function contextMenuItems(items: readonly ContextMenuEntry[]): ContextMenuEntry[] {
  const result: ContextMenuEntry[] = [];
  for (const item of items) {
    if (item.kind === 'separator' && (!result.length || result.at(-1)?.kind === 'separator')) {
      continue;
    }
    result.push(item);
  }
  if (result.at(-1)?.kind === 'separator') result.pop();
  return result;
}

export function contextMenuChecks(items: readonly ContextMenuEntry[]): string[] {
  return items.flatMap((item) => {
    if (item.kind === 'submenu') return contextMenuChecks(item.items);
    if (item.kind !== 'command') return [];
    return [...(item.checked ? [item.id] : []), ...contextMenuChecks(item.branch?.items ?? [])];
  });
}

/** 按 id 找这一层的子菜单，包括命令右侧展开的 */
export function contextMenuBranch(
  items: readonly ContextMenuEntry[],
  id: string,
): ContextMenuBranch | undefined {
  return items
    .map((item) => (item.kind === 'command' ? item.branch : item))
    .find((item): item is ContextMenuBranch => item?.kind === 'submenu' && item.id === id);
}
