import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { registerCapsuleRoot } from '../../playback/controls/capsuleIdle.ts';
import { handOffPlayerFocus } from '../../playback/controls/playerFocus.ts';

export interface CapsulePresence {
  /** 胶囊此刻在不在文档里：不显示后要等淡出结束才卸下 */
  readonly present: boolean;
  /** 挂在胶囊根节点的 ref；换版式时根节点重建，新的节点照样接上 */
  readonly attach: (node: HTMLDivElement | null) => (() => void) | undefined;
}

/**
 * 胶囊的出现与收起：没有当前曲目时淡出，淡出前把焦点交给另一套播放控件（没有就交给标题栏的 ⋯），
 * 并禁用胶囊；淡出完成后卸载，中途重新出现就取消卸载。各种版式的胶囊共用这一套
 */
export function useCapsulePresence(visible: boolean): CapsulePresence {
  const [present, setPresent] = useState(visible);
  if (visible && !present) setPresent(true);
  const element = useRef<HTMLDivElement | null>(null);
  const attach = useCallback((node: HTMLDivElement | null) => {
    element.current = node;
    if (!node) return undefined;
    const handOff = handOffPlayerFocus(node);
    const unregister = registerCapsuleRoot(node);
    return () => {
      handOff?.();
      unregister();
      element.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    if (visible) {
      node.inert = false;
      node.removeAttribute('aria-hidden');
      return;
    }
    // 禁用前保存焦点。同名控件的查找在微任务中进行，会跳过仍在淡出的胶囊
    handOffPlayerFocus(node)?.();
    node.inert = true;
    node.setAttribute('aria-hidden', 'true');
    const fading = node
      .getAnimations()
      .filter(
        (animation) =>
          animation instanceof CSSTransition && animation.transitionProperty === 'opacity',
      );
    let current = true;
    void Promise.allSettled(fading.map((animation) => animation.finished)).then(() => {
      if (current) setPresent(false);
    });
    return () => {
      current = false;
    };
  }, [present, visible]);
  return { present, attach };
}
