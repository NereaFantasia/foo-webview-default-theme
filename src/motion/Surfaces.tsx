import {
  Dialog as FluentDialog,
  makeStyles,
  Menu as FluentMenu,
  mergeClasses,
  resolvePositioningShorthand,
  useMenuContext_unstable,
  OverlayDrawer as FluentOverlayDrawer,
  Popover as FluentPopover,
  TabList as FluentTabList,
  type DialogProps,
  type MenuProps,
  type OverlayDrawerProps,
  type PopoverProps,
  type PresenceComponentProps,
  type PositioningProps,
  usePopoverContext_unstable,
} from '@fluentui/react-components';
import { useContext, useEffect, useMemo, useState, type ComponentProps } from 'react';
import { SurfacePresence } from './SurfacePresence.tsx';
import { CURVE, durationVar } from './timing.ts';
import { MENU_SURFACE_MOTION, MenuOriginContext, type MenuOrigin } from './MenuMotion.tsx';
import { useBlockPage } from './useBlockPage.ts';
import { MENU_OVERLAP } from '../theme/menuStyles.ts';
import { useScrollMenuBounds } from '../kit/context-menu/useScrollMenuBounds.ts';

/**
 * Popover 这类锚在控件上的浮层：打开时 83 ms 线性淡入，同时从锚点一侧移动 10 px
 * 到位，250 ms、`(0,0,0,1)`；关闭按直接退场，167 ms 反向移动，同时 83 ms 淡出，期间不接指针，
 * 选了命令的那一下之后不会再点中别的项
 *
 * 替掉 Fluent 缺省的那一套：它的淡入长 400 ms，要过一百多毫秒才接近不透明。窗口底下是宿主提供的
 * Mica，页面层是透明的，半透明的菜单在这段时间里透出底下的内容与材质，看上去像背景在闪
 *
 * 位移方向读 Fluent 定位层写在弹出层上的方向变量（`@fluentui/react-positioning` 的
 * `POSITIONING_SLIDE_DIRECTION_VAR_X` / `_Y`，按弹出方向取 -1、0、1），没有时不位移；位移叠加在定位层
 * 自己的 transform 之外，不顶掉它。减弱动效时缩成 1 ms，退场保护与完成回调照常执行
 */
export function FlyoutMotion(props: PresenceComponentProps) {
  return <SurfacePresence {...props} kind="flyout" />;
}

/** 菜单与 Popover 的 `surfaceMotion`，两者的插槽类型相同 */
export const FLYOUT_MOTION: MenuProps['surfaceMotion'] = {
  children: (_, props) => <FlyoutMotion {...props} />,
};

/**
 * 对话框照 WinUI ContentDialog：打开时从 1.05 缩到原大，250 ms、`(0,0,0,1)`，配 83 ms 淡入；
 * 关闭反着放大到 1.05，167 ms，配 83 ms 淡出
 */
function dialogMotion(
  onMotionFinish?: PresenceComponentProps['onMotionFinish'],
): DialogProps['surfaceMotion'] {
  return {
    children: (_, props) => <SurfacePresence {...props} kind="dialog" />,
    onMotionFinish,
  };
}

const DIALOG_MOTION = dialogMotion();

/**
 * 关闭时由调用方卸载的对话框：调用方一卸载，退场就来不及播。关闭一律调 `close`，对话框先收起，
 * 退场播完（减弱动效时也照常）再调 `onClosed`，调用方在那时卸载。返回的 `open`、`surfaceMotion` 交给 `Dialog`
 */
export function useDialogExit(onClosed: () => void): {
  readonly open: boolean;
  readonly close: () => void;
  readonly surfaceMotion: DialogProps['surfaceMotion'];
} {
  const [open, setOpen] = useState(true);
  return {
    open,
    close: () => setOpen(false),
    surfaceMotion: dialogMotion((_, data) => {
      if (data.direction === 'exit') onClosed();
    }),
  };
}

const SUBMENU_OFFSET: PositioningProps['offset'] = ({ alignment }) => ({
  mainAxis: -MENU_OVERLAP,
  crossAxis: alignment === 'bottom' ? 2 : -2,
});

/** 只有图标的键最大有这么大，再大的是卡片或封面 */
const KEY_SIZE = 64;

/**
 * 落点是某颗键的左下角时，菜单是按这颗键打开的，改从键长出来。先看当前焦点键，再看自成一块的键
 * （`data-key-shell`）：封面上的键按下时不接焦点
 */
function sourceOf(origin: MenuOrigin | null): MenuOrigin | null {
  if (origin === null || origin === 'trigger' || origin instanceof HTMLElement) return origin;
  const near = (one: number, other: number) => Math.abs(one - other) < 3;
  const opened = (key: Element) => {
    const box = key.getBoundingClientRect();
    const small = Math.max(box.width, box.height) <= KEY_SIZE;
    return small && near(box.left, origin.x) && near(box.bottom, origin.y);
  };
  const focused = document.activeElement;
  if (focused instanceof HTMLButtonElement && !focused.textContent?.trim() && opened(focused))
    return focused;
  const shells = document.querySelectorAll<HTMLElement>('[data-key-shell]');
  return [...shells].find(opened) ?? origin;
}

/**
 * 从键长出来的菜单盖在键上，从指针弹开的菜单以那一点为角。键的位置在打开时记下：封面上的键随悬停撤掉后量到的是
 * 零点，菜单会跟着跳到窗口左上角
 */
function placementOf(source: MenuOrigin | null): PositioningProps {
  if (source === null) return {};
  if (source === 'trigger') return { coverTarget: true };
  if (source instanceof HTMLElement) {
    const rect = source.getBoundingClientRect();
    return {
      target: { getBoundingClientRect: () => rect },
      coverTarget: true,
      position: 'below',
      align: 'start',
    };
  }
  const { x, y } = source;
  return {
    target: { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) },
    position: 'below',
    align: 'start',
  };
}

type OpenEvent =
  | Parameters<NonNullable<MenuProps['onOpenChange']>>[0]
  | Parameters<NonNullable<PopoverProps['onOpenChange']>>[0];

/**
 * 没有指定来处的菜单与 Popover 按打开它的操作定：右键从指针处弹开；键上没有文字时从键长出来，图标上的角标不算文字；
 * 键上有文字、子菜单与其他方式打开的照 Windows 11 展开
 */
function originOf(event: OpenEvent): MenuOrigin | null {
  if (event.type === 'contextmenu' && 'clientX' in event)
    return { x: event.clientX, y: event.clientY };
  const key = event.target instanceof Element ? event.target.closest('button') : null;
  if (!key) return null;
  const badge = key.querySelector('.fui-Button__icon')?.textContent ?? '';
  return key.textContent === badge ? 'trigger' : null;
}

/** 菜单或面板盖在打开它的键上时，双击键的第二下会落在里面的项上，不算点它 */
export function useIgnoreSecondClick(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const swallow = (event: MouseEvent) => {
      if (event.detail < 2) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('click', swallow, true);
    const timer = setTimeout(() => window.removeEventListener('click', swallow, true), 500);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('click', swallow, true);
    };
  }, [active]);
}

/**
 * 菜单限在可用范围里（`useScrollMenuBounds`，缺省不压到标题栏），放不下时允许移过锚点；
 * 弹出层（`theme/MenuSurface.tsx`）按同一范围限高，多出的在命令区里滚
 *
 * 菜单从哪里长出来，同时决定它的位置，缺省按打开它的操作定（`originOf`）。不经 `MenuTrigger` 打开的右键菜单用
 * `origin` 给落点，关闭后保留到退场结束。键上写的就是菜单的标题时给 `trigger`，两边各用 `data-menu-anchor` 标出它
 * （见 `menuGrowth.ts`）
 */
export function Menu({
  origin: given,
  ...props
}: ComponentProps<typeof FluentMenu> & { readonly origin?: MenuOrigin | null }) {
  const [found, setFound] = useState<MenuOrigin | null>(null);
  const origin = given === undefined ? found : given;
  const [opened, setOpened] = useState(() => ({ origin, source: sourceOf(origin) }));
  if (opened.origin !== origin) setOpened({ origin, source: sourceOf(origin) });
  const { source } = opened;
  const placement = useMemo(() => placementOf(source), [source]);
  const { boundaryPadding } = useScrollMenuBounds();
  const parentId = useMenuContext_unstable((context) => context.triggerId);
  const parentOpen = useMenuContext_unstable((context) => context.open);
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  useEffect(() => {
    if (parentId && !parentOpen) setOpen(false);
  }, [parentId, parentOpen]);
  const shown = parentId && !parentOpen ? false : (props.open ?? open);
  // 子菜单随上一级：页面由最外一级挡
  useBlockPage(shown && !parentId);
  useIgnoreSecondClick(shown && (source === 'trigger' || source instanceof HTMLElement));
  const menu = (
    <FluentMenu
      hoverDelay={400}
      {...props}
      open={shown}
      onOpenChange={(event, data) => {
        if (data.open) setFound(originOf(event));
        setOpen(data.open);
        props.onOpenChange?.(event, data);
      }}
      surfaceMotion={props.surfaceMotion ?? MENU_SURFACE_MOTION}
      positioning={{
        overflowBoundaryPadding: boundaryPadding,
        shiftToCoverTarget: true,
        // 菜单项通栏，锚点的左右两边就是上一级菜单的内沿
        ...(parentId ? { offset: SUBMENU_OFFSET } : {}),
        ...resolvePositioningShorthand(props.positioning),
        ...placement,
      }}
    />
  );
  return <MenuOriginContext value={source}>{menu}</MenuOriginContext>;
}

/** 有来处的从键长出来，其余照通用浮层 */
function PopoverMotion(props: PresenceComponentProps) {
  const trigger = usePopoverContext_unstable((context) => context.triggerRef);
  const origin = useContext(MenuOriginContext);
  if (origin === null) return <FlyoutMotion {...props} />;
  return <SurfacePresence {...props} kind="growth" source={() => trigger.current} />;
}

const POPOVER_MOTION: PopoverProps['surfaceMotion'] = {
  children: (_, props) => <PopoverMotion {...props} />,
};

/**
 * 从键打开的浮层，弹出层用 `KeyPopoverSurface` 或 `MenuPopoverSurface`。键上没有文字时浮层盖在键上长出来，
 * 判断同 `Menu`，此时不要给 `offset`；键上有文字时照通用浮层展开
 */
export function Popover(props: ComponentProps<typeof FluentPopover>) {
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  const [origin, setOrigin] = useState<MenuOrigin | null>(null);
  const shown = props.open ?? open;
  useBlockPage(shown);
  useIgnoreSecondClick(shown && origin !== null);
  return (
    <MenuOriginContext value={origin}>
      <FluentPopover
        surfaceMotion={POPOVER_MOTION}
        {...props}
        onOpenChange={(event, data) => {
          if (data.open) setOrigin(originOf(event));
          setOpen(data.open);
          props.onOpenChange?.(event, data);
        }}
        positioning={{
          ...resolvePositioningShorthand(props.positioning),
          ...(origin !== null && { coverTarget: true }),
        }}
      />
    </MenuOriginContext>
  );
}

/**
 * 对话框打开时，焦点落在标了 `data-dialog-focus` 的键上，没有标的落在第一个可聚焦的元素上。破坏性确认把这个属性
 * 标在取消键上
 *
 * Fluent 打开对话框时在 effect 里聚焦第一个可聚焦的元素，React 的 `autoFocus` 先生效，随即被它盖掉。这里的 effect
 * 在 Fluent 那个之后跑（父组件的 effect 在子组件之后），从 Fluent 聚焦的元素找到所在的对话框再改聚焦
 */
export function Dialog(props: ComponentProps<typeof FluentDialog>) {
  const { open = false } = props;
  useEffect(() => {
    if (!open) return;
    const surface = document.activeElement?.closest('[role="dialog"], [role="alertdialog"]');
    surface?.querySelector<HTMLElement>('[data-dialog-focus]')?.focus();
  }, [open]);
  return <FluentDialog surfaceMotion={DIALOG_MOTION} {...props} />;
}

const DRAWER_MOTION: Record<'start' | 'end', OverlayDrawerProps['surfaceMotion']> = {
  start: { children: (_, presence) => <SurfacePresence {...presence} kind="start" /> },
  end: { children: (_, presence) => <SurfacePresence {...presence} kind="end" /> },
};

export function OverlayDrawer(props: ComponentProps<typeof FluentOverlayDrawer>) {
  const side = props.position === 'end' ? 'end' : 'start';
  return <FluentOverlayDrawer surfaceMotion={DRAWER_MOTION[side]} {...props} />;
}

/**
 * Tab 选中条照 WinUI SelectorBar：不在两项之间滑动，新选中项的条从中间横向展开、同时淡入，
 * 167 ms、`(0,0,0,1)`；旧的条直接消失。Fluent 的条画在选中项的 `::after` 上，自带的滑动是 `transform`
 * 过渡；这里关掉过渡，换成新选中项上的一段 CSS 动画。动画期间 Fluent 量位置时写的偏移被动画盖住，
 * 播完它已归零。只在用户换到另一项时播；首次显示、状态恢复与重复点击不播
 */
const useTabListStyles = makeStyles({
  still: {
    '& .fui-Tab::after': { transitionProperty: 'none' },
  },
  moved: {
    '& .fui-Tab[aria-selected="true"]::after': {
      transformOrigin: 'center',
      animationName: {
        from: { transform: 'scaleX(0.25)', opacity: 0 },
        to: { transform: 'none', opacity: 1 },
      },
      animationDuration: durationVar('fast'),
      animationTimingFunction: CURVE.decelerateMid.css,
    },
  },
});

export function TabList({
  className,
  onTabSelect,
  onAnimationEnd,
  ...props
}: ComponentProps<typeof FluentTabList>) {
  const classes = useTabListStyles();
  const [selection, setSelection] = useState({
    value: props.selectedValue ?? props.defaultSelectedValue,
    moved: false,
  });
  const selected = props.selectedValue !== undefined ? props.selectedValue : selection.value;
  if (!Object.is(selected, selection.value)) setSelection({ value: selected, moved: false });
  return (
    <FluentTabList
      {...props}
      className={mergeClasses(classes.still, selection.moved && classes.moved, className)}
      onTabSelect={(event, data) => {
        if (!Object.is(selected, data.value)) setSelection({ value: data.value, moved: true });
        onTabSelect?.(event, data);
      }}
      onAnimationEnd={(event) => {
        if (event.nativeEvent.pseudoElement === '::after') {
          setSelection({ value: selected, moved: false });
        }
        onAnimationEnd?.(event);
      }}
    />
  );
}
