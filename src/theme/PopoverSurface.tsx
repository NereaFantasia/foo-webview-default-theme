import {
  PopoverSurface as FluentPopoverSurface,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { createContext, useContext, type ComponentProps, type CSSProperties } from 'react';
import { roleVar } from './roles.ts';
import { MenuThemeOverrideContext, WindowTheme } from './MenuSurface.tsx';
import { useMenuStyles } from './menuStyles.ts';

export const PanelBackgroundContext = createContext<string | undefined>(undefined);

/** 覆盖式面板的不透明底与边线。不是 PopoverSurface 却要画成同样面板的（如原地展开的对话框）也用它 */
export const usePanelSurfaceStyles = makeStyles({
  surface: {
    '@media (forced-colors: none)': {
      backgroundColor: roleVar('bg-panel-overlay'),
      ...shorthands.borderColor(tokens.colorNeutralStrokeAlpha),
    },
  },
});

/** 浮层背景由主题根传入Portal；面板内的菜单与选项列表独立选择表面。局部主题里换回整窗的主题 */
export function PopoverSurface(props: ComponentProps<typeof FluentPopoverSurface>) {
  const override = useContext(MenuThemeOverrideContext);
  if (!override) return <Surface {...props} />;
  return (
    <WindowTheme>
      <PanelBackgroundContext value={override.panelBackground}>
        <Surface {...props} />
      </PanelBackgroundContext>
    </WindowTheme>
  );
}

const useStyles = makeStyles({
  // Fluent 用 `filter` 画浮层的阴影，浮层里展开的选项列表因此模糊不到浮层后面的页面，会透出清晰的内容。
  // 主题的浮层都不带箭头，普通阴影与它一样
  shadow: { filter: 'none', boxShadow: tokens.shadow16 },
});

function Surface({ className, style, ...props }: ComponentProps<typeof FluentPopoverSurface>) {
  const classes = usePanelSurfaceStyles();
  const styles = useStyles();
  const menu = useMenuStyles();
  const background = useContext(PanelBackgroundContext);
  const surfaceStyle: CSSProperties & { '--bg-panel-overlay'?: string } = { ...style };
  if (background) surfaceStyle['--bg-panel-overlay'] = background;
  return (
    <FluentPopoverSurface
      {...props}
      className={mergeClasses(styles.shadow, className, classes.surface, menu.typography)}
      style={surfaceStyle}
    />
  );
}
