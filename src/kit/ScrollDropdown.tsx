import {
  Dropdown,
  mergeClasses,
  resolvePositioningShorthand,
  type DropdownProps,
} from '@fluentui/react-components';
import { useMenuSurface } from '../theme/MenuSurface.tsx';
import { OPTION_LIST_MAX_HEIGHT } from './context-menu/contextMenuGeometry.ts';
import { useLongListPositioning } from './context-menu/listPositioning.ts';
import { useScrollMenuBounds } from './context-menu/useScrollMenuBounds.ts';
import { useContextMenuStyles } from './context-menu/contextMenuStyles.ts';

/** 选项列表沿用对象菜单的视口边界和滚动样式；选项导航仍由 Fluent 管理 */
export function ScrollDropdown(props: Omit<DropdownProps, 'listbox'>) {
  const { bounds, boundaryPadding } = useScrollMenuBounds();
  const classes = useContextMenuStyles();
  const surface = useMenuSurface();
  // 选项多的列表不盖住触发控件、不挪位置，固定在它下面，下面不够高时固定在上面；其余沿用「盖住触发控件」的摆法
  const long = useLongListPositioning(props.children);
  return (
    <Dropdown
      {...props}
      onOpenChange={(event, data) => {
        if (data.open) long.place(event.currentTarget);
        props.onOpenChange?.(event, data);
      }}
      positioning={{
        overflowBoundaryPadding: boundaryPadding,
        ...(long.positioning ?? { shiftToCoverTarget: true }),
        ...resolvePositioningShorthand(props.positioning),
      }}
      listbox={{
        className: mergeClasses(classes.list, surface.className, surface.fill),
        style: {
          ...surface.style,
          maxHeight: Math.min(bounds.height, OPTION_LIST_MAX_HEIGHT),
          maxWidth: bounds.width,
        },
      }}
    />
  );
}
