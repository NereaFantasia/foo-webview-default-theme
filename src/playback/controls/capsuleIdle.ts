import { useStore } from 'jotai/react';
import { atom, type Atom } from 'jotai/vanilla';
import { useEffect } from 'react';
import { PLAYER_SURFACE_ATTR } from './playerFocus.ts';

const idleAtom = atom(false);

/**
 * 悬浮胶囊盖在视频画面上时，随画面上的控件闲置收起。视频页给出，胶囊读。
 * 底部通栏与标题栏里的控制不在画面上，不读它
 */
export const capsuleIdleAtom: Atom<boolean> = idleAtom;

/** `idle` 为真时让胶囊收起；变假或卸下时还原 */
export function usePublishCapsuleIdle(idle: boolean): void {
  const store = useStore();
  useEffect(() => {
    if (!idle) return;
    store.set(idleAtom, true);
    return () => store.set(idleAtom, false);
  }, [idle, store]);
}

const roots = new Set<HTMLElement>();

/** 登记胶囊的根节点，答注销函数。换版式时根节点重建，新旧两个会同时登记一小段时间 */
export function registerCapsuleRoot(node: HTMLElement): () => void {
  roots.add(node);
  return () => roots.delete(node);
}

/**
 * 胶囊此刻在用：指针停在上面、焦点在它或它弹出的浮层里、它的菜单或浮层开着、正按着。
 * 视频页判闲置时把这些算作活动，胶囊不在用户手下收起
 */
export function capsuleInUse(): boolean {
  if (document.activeElement?.closest(`[${PLAYER_SURFACE_ATTR}]`) && roots.size > 0) return true;
  for (const node of roots)
    if (
      node.matches(':hover, :focus-within') ||
      node.querySelector('[aria-expanded="true"], :active')
    )
      return true;
  return false;
}
