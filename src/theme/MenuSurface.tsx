import {
  FluentProvider,
  MenuPopover,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
  type Theme,
} from '@fluentui/react-components';
import {
  createContext,
  useContext,
  type ComponentProps,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useContextMenuStyles } from '../kit/context-menu/contextMenuStyles.ts';
import { pageContextMenu, revealContextMenuItem } from '../kit/context-menu/contextMenuKeyboard.ts';
import {
  OverTitlebarContext,
  useScrollMenuBounds,
} from '../kit/context-menu/useScrollMenuBounds.ts';
import { CAPSULE_WINDOW_FILTER, MENU_TINT_PERCENT, capsuleTint } from './capsuleMaterial.ts';
import { roleVar } from './roles.ts';
import { SCROLLBAR_STYLES } from './scrollbarStyles.ts';
import { useMenuStyles } from './menuStyles.ts';
import styles from './MenuSurface.module.css';

/** 实色背景通过组件树传递，局部封面主题和级联Portal都能取得 */
export const MenuBackgroundContext = createContext<string | undefined>(undefined);

/** 整窗的主题：Fluent 主题、根节点的类（可抄到浮层挂载节点上）、菜单与浮层面板的底色 */
export interface WindowMenuTheme {
  readonly theme: Theme;
  readonly className: string;
  readonly background: string;
  readonly panelBackground: string;
}

/** 整窗的主题，由 `ThemeRoot` 给出 */
export const WindowMenuThemeContext = createContext<WindowMenuTheme | null>(null);

/**
 * 深浅与整窗不同的局部（视频页、沉浸视图的固定深色场景）放进整窗的主题后，里面弹出的菜单与浮层面板
 * 照整窗的深浅、底色与字体画，与别处的一样；局部自己的控件与提示不受影响
 */
export const MenuThemeOverrideContext = createContext<WindowMenuTheme | null>(null);

/** 行的底只叠一层前景色，下面露出菜单自己的底 */
const veil = (percent: number) =>
  `color-mix(in srgb, ${tokens.colorNeutralForeground1} ${percent}%, transparent)`;

/** 菜单项悬停与按下的底。按下由整行往里收表示，底色不变 */
export const MENU_ROW_FILL = veil(7);

const useStyles = makeStyles({
  surface: {
    ...SCROLLBAR_STYLES,
    '& *': SCROLLBAR_STYLES,
  },
  tinted: {
    '@media (forced-colors: none)': {
      ...shorthands.borderColor(tokens.colorNeutralStrokeAlpha),
      '--colorNeutralBackground1': 'transparent',
      '--colorNeutralBackground1Hover': MENU_ROW_FILL,
      '--colorNeutralBackground1Pressed': MENU_ROW_FILL,
      '--colorNeutralBackground1Selected': veil(7),
    },
  },
  solid: {
    '@media (forced-colors: none)': { backgroundColor: roleVar('bg-menu') },
  },
  float: {
    ...shorthands.border(tokens.strokeWidthThin, 'solid', tokens.colorNeutralStrokeAlpha),
  },
  acrylic: {
    '@media (forced-colors: none) and (prefers-reduced-transparency: no-preference)': {
      backgroundColor: capsuleTint(roleVar('bg-menu'), MENU_TINT_PERCENT),
      backdropFilter: CAPSULE_WINDOW_FILTER,
    },
  },
});

/**
 * 应用在菜单或选项列表节点；后代Tooltip和Dialog的Portal仍取自身主题
 *
 * `fill` 是菜单的底，写在画底的那个元素上：弹出层写在底板上，选项列表写在列表自己上
 */
export function useMenuSurface() {
  const classes = useStyles();
  const menu = useMenuStyles();
  const background = useContext(MenuBackgroundContext);
  const style: CSSProperties & { '--bg-menu'?: string } = {};
  if (background) style['--bg-menu'] = background;
  return {
    className: mergeClasses(
      classes.surface,
      menu.typography,
      menu.items,
      background && classes.tinted,
    ),
    fill: background ? mergeClasses(classes.solid, classes.acrylic) : undefined,
    style,
  };
}

/**
 * 悬停提示与通知这类浮在内容上的小块：底与菜单是同一种材质，带一圈细线。`className` 与 `style` 写在同一个元素上
 *
 * 局部主题里取局部自己的底色，与里面文字的深浅配套，不换回整窗的主题。没有主题根的独立窗口是实底
 */
export function useFloatSurface() {
  const classes = useStyles();
  const background = useContext(MenuBackgroundContext);
  const local = useContext(MenuThemeOverrideContext) !== null;
  const style: CSSProperties & { '--bg-menu': string } = {
    '--bg-menu': (!local && background) || tokens.colorNeutralBackground1,
  };
  return {
    className: mergeClasses(
      classes.float,
      classes.solid,
      (local || background !== undefined) && classes.acrylic,
    ),
    style,
  };
}

type SurfaceProps = ComponentProps<typeof MenuPopover>;

/** 弹出层盖住标题栏的那一截退出宿主的拖动区 */
export const OVER_TITLEBAR_CLASS = styles['over-titlebar'] ?? '';

/**
 * 换主题的那一层不占版面：菜单键在控制条里，菜单开着时这一层也在那一行。写成行内样式：FluentProvider 的
 * 类名会抄到里面弹出层的 Portal 挂载节点上，挂载节点成了 `display: contents` 就不再是层叠上下文，
 * 它的 z-index 不生效，弹出层会被先挂上的 Portal（如全窗口的视频页）盖住
 */
const SCOPE_STYLE = { display: 'contents' } as const;

/** 局部主题里弹出的菜单与浮层面板换回整窗的主题（`MenuThemeOverrideContext`） */
export function WindowTheme({ children }: { readonly children: ReactNode }) {
  const override = useContext(MenuThemeOverrideContext);
  if (!override) return children;
  return (
    <FluentProvider theme={override.theme} className={override.className} style={SCOPE_STYLE}>
      <MenuThemeOverrideContext value={null}>
        <MenuBackgroundContext value={override.background}>{children}</MenuBackgroundContext>
      </MenuThemeOverrideContext>
    </FluentProvider>
  );
}

/**
 * 菜单的弹出层：限在可用范围里（`useScrollMenuBounds`，缺省不压到标题栏），条目多时只滚命令区，长菜单不推动页面。
 * 聚焦与 PageUp / PageDown 只滚命令区
 */
export function MenuSurface({ children, className, style, ...props }: SurfaceProps) {
  const classes = useContextMenuStyles();
  const list = useRef<HTMLDivElement>(null);
  const { bounds } = useScrollMenuBounds();
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (list.current && active instanceof HTMLElement && list.current.contains(active))
      revealContextMenuItem(list.current, active);
  }, [bounds.height, bounds.width]);
  return (
    <WindowTheme>
      <Surface
        {...props}
        className={mergeClasses(classes.surface, className)}
        style={{ ...style, maxWidth: bounds.width, maxHeight: bounds.height }}
        data-scroll-menu
      >
        <div
          ref={list}
          className={classes.list}
          data-scroll-menu-list
          onKeyDownCapture={pageContextMenu}
          onFocusCapture={(event) => {
            const item = event.target.closest<HTMLElement>('[role^="menuitem"]');
            if (item && list.current?.contains(item)) revealContextMenuItem(list.current, item);
          }}
        >
          {children}
        </div>
      </Surface>
    </WindowTheme>
  );
}

/** 不带命令滚动区的弹出层：对象菜单（`ContextMenuLayer`）自己排菜单头、返回键与命令列表，自己限高 */
export function MenuFrame(props: SurfaceProps) {
  return (
    <WindowTheme>
      <Surface {...props} />
    </WindowTheme>
  );
}

function Surface({ className, style, children, ...props }: SurfaceProps) {
  const surface = useMenuSurface();
  const classes = useMenuStyles();
  const overTitlebar = useContext(OverTitlebarContext);
  return (
    <MenuPopover
      {...props}
      className={mergeClasses(
        className,
        surface.className,
        classes.root,
        overTitlebar && OVER_TITLEBAR_CLASS,
      )}
      style={{ ...style, ...surface.style }}
    >
      <div
        className={mergeClasses(classes.backplate, surface.fill)}
        data-menu-backplate
        aria-hidden
      />
      <div className={classes.viewport} data-menu-viewport>
        <div className={classes.content} data-menu-content>
          {children}
        </div>
      </div>
    </MenuPopover>
  );
}
