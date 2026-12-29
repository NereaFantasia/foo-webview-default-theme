import { expect, it, vi } from 'vitest';
import {
  contextMenuBranch,
  contextMenuChecks,
  contextMenuItems,
  type ContextMenuEntry,
} from '../../../../src/kit/context-menu/contextMenuItems.ts';

it('只压缩首尾和连续分隔线，保留未知命令与正常空子菜单', () => {
  const items: ContextMenuEntry[] = [
    { kind: 'separator', id: 'a' },
    { kind: 'submenu', id: 'empty', label: '空', items: [] },
    { kind: 'separator', id: 'b' },
    { kind: 'separator', id: 'c' },
    { kind: 'command', id: 'run', label: '未知', onSelect: vi.fn() },
    { kind: 'separator', id: 'd' },
  ];
  expect(contextMenuItems(items).map((entry) => entry.id)).toEqual(['empty', 'b', 'run']);
  expect(items).toHaveLength(6);
});

it('同层子菜单仍取得自己的勾选值，不将未知评分当成零', () => {
  expect(
    contextMenuChecks([
      {
        kind: 'submenu',
        id: 'rating',
        label: '评分',
        items: [
          {
            kind: 'command',
            id: '3',
            label: '3 星',
            check: 'radio',
            checked: true,
            onSelect: vi.fn(),
          },
          { kind: 'command', id: '0', label: '清除', onSelect: vi.fn() },
        ],
      },
    ]),
  ).toEqual(['3']);
});

it('命令右侧展开的子菜单与独立一行的一样：能按 id 找到，也取得自己的勾选值', () => {
  const items: ContextMenuEntry[] = [
    {
      kind: 'command',
      id: 'favorite',
      label: '收藏',
      onSelect: vi.fn(),
      branch: {
        kind: 'submenu',
        id: 'favorite-in',
        label: '收藏到',
        items: [
          {
            kind: 'command',
            id: 'local',
            label: '本地',
            check: 'checkbox',
            checked: true,
            onSelect: vi.fn(),
          },
        ],
      },
    },
    { kind: 'submenu', id: 'send-to', label: '发送到', items: [] },
  ];
  expect(contextMenuChecks(items)).toEqual(['local']);
  expect(contextMenuBranch(items, 'favorite-in')?.label).toBe('收藏到');
  expect(contextMenuBranch(items, 'send-to')?.label).toBe('发送到');
  expect(contextMenuBranch(items, 'favorite')).toBeUndefined();
});
