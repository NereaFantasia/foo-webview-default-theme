import { useState, type RefCallback } from 'react';
import type { CommandBarTier } from '../../kit/CommandBar.tsx';
import { useElementWidth } from '../../kit/useElementWidth.ts';

/** 页签与命令之间的空隙，像素 */
const GAP = 16;

/** 命令栏在两档下各要多宽，像素 */
export interface TabsRowNeeds {
  /** 键都带文字 */
  readonly labelled: number;
  /** 键只留图标 */
  readonly icons: number;
}

/**
 * 页签与命令同一行时的档位。页签各格等宽，宽度随语言与个数变，所以按量到的宽度算，不用固定断点：
 * 页签加图标键都放不下时是 `narrow`，页签收成下拉。收起后量不到页签，沿用收起前的宽度
 */
export function tabsRowTier(
  row: number | null,
  tabs: number | null,
  needs: TabsRowNeeds,
): CommandBarTier {
  if (row === null || tabs === null) return 'wide';
  const room = row - tabs - GAP;
  if (room >= needs.labelled) return 'wide';
  return room >= needs.icons ? 'medium' : 'narrow';
}

export function useTabsTier(needs: TabsRowNeeds): {
  readonly tier: CommandBarTier;
  /** 挂在整行上 */
  readonly row: RefCallback<HTMLElement>;
  /** 挂在包住页签的元素上；收成下拉时不挂 */
  readonly tabs: RefCallback<HTMLElement>;
} {
  const [rowWidth, setRow] = useState<number | null>(null);
  const [tabsWidth, setTabs] = useState<number | null>(null);
  return {
    tier: tabsRowTier(rowWidth, tabsWidth, needs),
    row: useElementWidth<HTMLElement>(setRow),
    tabs: useElementWidth<HTMLElement>(setTabs),
  };
}
