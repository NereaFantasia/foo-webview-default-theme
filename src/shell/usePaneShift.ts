import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { createPaneShift, type PaneShift } from '../motion/paneShift.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';

/** 分栏此刻的样子。两次的 `tier` 不同是窗口跨档，直接到位 */
export interface PaneLayout {
  readonly tier: string;
  readonly panes: string;
}

/** 左右分栏开合时移动主视图的各部件。`layout` 的值变了就播一次，`root` 是同时包着分栏与主视图的那一层 */
export function usePaneShift(root: RefObject<HTMLElement | null>, layout: Atom<PaneLayout>): void {
  const store = useStore();
  const { panes, tier } = useAtomValueRawSync(layout);
  const shift = useRef<PaneShift | null>(null);
  useLayoutEffect(() => {
    if (!root.current) return;
    const current = createPaneShift(root.current);
    shift.current = current;
    let last = store.get(layout);
    // 订阅回调先于 React 提交，此时界面还是旧的版式
    const release = store.sub(layout, () => {
      const next = store.get(layout);
      const moved = next.panes !== last.panes && next.tier === last.tier;
      last = next;
      if (moved && !store.get(reducedMotionAtom)) current.capture();
    });
    return () => {
      release();
      current.dispose();
    };
  }, [root, layout, store]);
  const shown = useRef(`${tier} ${panes}`);
  useLayoutEffect(() => {
    const next = `${tier} ${panes}`;
    if (shown.current === next) return;
    shown.current = next;
    shift.current?.play();
  }, [tier, panes]);
}
