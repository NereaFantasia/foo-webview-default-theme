import {
  useMenuContext_unstable,
  type MenuProps,
  type PresenceComponentProps,
} from '@fluentui/react-components';
import { createContext, useContext } from 'react';
import type { MenuSource } from './menuGrowth.ts';
import { SurfacePresence } from './SurfacePresence.tsx';

/** 菜单从哪里长出来：触发它的键、另给的一颗键，或指针所在的一点；为 null 时按 Windows 11 展开 */
export type MenuOrigin = 'trigger' | MenuSource;

export const MenuOriginContext = createContext<MenuOrigin | null>(null);

/**
 * 给了来处的主菜单从那里长出来（`menuGrowth.ts`）。其余照 Windows 11：主菜单初始露出一半，子菜单约三分之一；
 * 关闭冻结展开形态后淡出
 */
export function MenuMotion(props: PresenceComponentProps) {
  const submenu = useMenuContext_unstable((context) => context.isSubmenu);
  const trigger = useMenuContext_unstable((context) => context.triggerRef);
  const origin = useContext(MenuOriginContext);
  if (submenu) return <SurfacePresence {...props} kind="submenu" />;
  if (origin === null) return <SurfacePresence {...props} kind="menu" />;
  return (
    <SurfacePresence
      {...props}
      kind="growth"
      source={() => (origin === 'trigger' ? trigger.current : origin)}
    />
  );
}

export const MENU_SURFACE_MOTION: MenuProps['surfaceMotion'] = {
  children: (_, props) => <MenuMotion {...props} />,
};
