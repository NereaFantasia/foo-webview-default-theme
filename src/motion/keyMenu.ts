import { settled } from './steadyText.ts';

/** 从一颗键长出来、还没完全收回的菜单有几个 */
let open = 0;
const listeners = new Set<() => void>();

export const keyMenuOpen = (): boolean => open > 0;

/** 最后一个菜单收回键里、键也弹回停稳时调 `listener`。返回停止监听的函数 */
export function onKeyMenuGone(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** 菜单开始从 `key` 长出来时登记，返回的函数在菜单收回后调：键上余下的回弹（`menuGrowth.ts`）播完才算收完 */
export function trackKeyMenu(key: HTMLElement): () => void {
  open += 1;
  return () => {
    void settled(key.getAnimations()).then(() => {
      open -= 1;
      if (open === 0) for (const listener of [...listeners]) listener();
    });
  };
}
