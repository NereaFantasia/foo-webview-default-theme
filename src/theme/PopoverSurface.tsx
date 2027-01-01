import {
  PopoverSurface as FluentPopoverSurface,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  createContext,
  useContext,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { roleVar } from './roles.ts';
import {
  MENU_ROW_FILL,
  MenuThemeOverrideContext,
  OVER_TITLEBAR_CLASS,
  useMenuSurface,
  WindowTheme,
} from './MenuSurface.tsx';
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

type SurfaceProps = ComponentProps<typeof FluentPopoverSurface>;

/** 局部主题里换回整窗的主题与面板底色 */
function PanelTheme({ children }: { readonly children: ReactNode }) {
  const override = useContext(MenuThemeOverrideContext);
  if (!override) return children;
  return (
    <WindowTheme>
      <PanelBackgroundContext value={override.panelBackground}>{children}</PanelBackgroundContext>
    </WindowTheme>
  );
}

/**
 * 浮层背景由主题根传入Portal；面板内的菜单与选项列表独立选择表面。局部主题里换回整窗的主题
 *
 * `local` 用于贴在局部控件上的面板：沿用局部的主题，底色不取主题根的面板实底，由 `className` 写
 * `--bg-panel-overlay`
 */
export function PopoverSurface({ local, ...props }: SurfaceProps & { readonly local?: boolean }) {
  if (local)
    return (
      <PanelBackgroundContext value={undefined}>
        <Surface {...props} />
      </PanelBackgroundContext>
    );
  return (
    <PanelTheme>
      <Surface {...props} />
    </PanelTheme>
  );
}

const useStyles = makeStyles({
  // Fluent 用 `filter` 画浮层的阴影，浮层里展开的选项列表因此模糊不到浮层后面的页面，会透出清晰的内容。
  // 主题的浮层都不带箭头，普通阴影与它一样
  shadow: { filter: 'none', boxShadow: tokens.shadow16 },
  // 分层的弹出层自己什么都不画
  bare: {
    display: 'flex',
    flexDirection: 'column',
    padding: 0,
    ...shorthands.borderWidth(0),
    backgroundColor: 'transparent',
    filter: 'none',
  },
  plate: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    borderRadius: tokens.borderRadiusXLarge,
    ...shorthands.border(tokens.strokeWidthThin, 'solid', tokens.colorTransparentStroke),
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow16,
  },
  body: {
    position: 'relative',
    flex: '1 1 auto',
    minHeight: 0,
    padding: tokens.spacingHorizontalL,
  },
});

/** 主题根给的面板底色，写成角色变量 */
function usePanelTint(): CSSProperties {
  const background = useContext(PanelBackgroundContext);
  const style: CSSProperties & { '--bg-panel-overlay'?: string } = {};
  if (background) style['--bg-panel-overlay'] = background;
  return style;
}

function Surface({ className, style, ...props }: SurfaceProps) {
  const classes = usePanelSurfaceStyles();
  const styles = useStyles();
  const menu = useMenuStyles();
  const tint = usePanelTint();
  return (
    <FluentPopoverSurface
      {...props}
      className={mergeClasses(styles.shadow, className, classes.surface, menu.typography)}
      style={{ ...style, ...tint }}
    />
  );
}

/**
 * 底板与正文分成两层的弹出层，能由键长出来（`motion/menuGrowth.ts`）。`className` 与 `style` 写在正文上，
 * 尺寸与滚动由它定，其余属性在外层
 */
function Layers({
  plate,
  tint,
  className,
  style,
  children,
  ...props
}: SurfaceProps & { readonly plate: string; readonly tint: CSSProperties }) {
  const styles = useStyles();
  const menu = useMenuStyles();
  return (
    <FluentPopoverSurface
      {...props}
      className={mergeClasses(styles.bare, menu.typography, OVER_TITLEBAR_CLASS)}
      // 定位层限高时会让外层滚动，底板会跟着滚走。写明之后它不再改，由正文里能缩的一段滚
      style={{ ...tint, overflow: 'visible' }}
    >
      <div className={plate} data-menu-backplate aria-hidden />
      <div className={menu.viewport} data-menu-viewport>
        <div className={mergeClasses(styles.body, className)} style={style} data-menu-content>
          {children}
        </div>
      </div>
    </FluentPopoverSurface>
  );
}

/** 从键打开的面板，配 `motion/Surfaces.tsx` 的 `Popover`。底与 `PopoverSurface` 相同 */
export function KeyPopoverSurface(props: SurfaceProps) {
  return (
    <PanelTheme>
      <PanelLayers {...props} />
    </PanelTheme>
  );
}

function PanelLayers(props: SurfaceProps) {
  const classes = usePanelSurfaceStyles();
  const styles = useStyles();
  const tint = usePanelTint();
  return <Layers {...props} plate={mergeClasses(styles.plate, classes.surface)} tint={tint} />;
}

/** 从键打开、内容排成菜单样子的面板：底与菜单是同一种材质，里面行与键的悬停、按下底色也取菜单项那一档 */
export function MenuPopoverSurface(props: SurfaceProps) {
  return (
    <WindowTheme>
      <MenuLayers {...props} />
    </WindowTheme>
  );
}

function MenuLayers(props: SurfaceProps) {
  const { fill, style } = useMenuSurface();
  const menu = useMenuStyles();
  // 两个变量都要写：`--state-pressed` 在主题根上已按那里的 `--state-hover` 算好
  const tint: CSSProperties & Record<'--state-hover' | '--state-pressed', string> = {
    ...style,
    '--state-hover': MENU_ROW_FILL,
    '--state-pressed': MENU_ROW_FILL,
  };
  return <Layers {...props} plate={mergeClasses(menu.backplate, fill)} tint={tint} />;
}
