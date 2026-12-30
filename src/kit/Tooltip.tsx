import {
  Tooltip as FluentTooltip,
  makeStyles,
  mergeClasses,
  resolvePositioningShorthand,
  slot,
  tokens,
  type TooltipProps as FluentTooltipProps,
} from '@fluentui/react-components';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CURVE, durationVar } from '../motion/timing.ts';
import { useFloatSurface } from '../theme/MenuSurface.tsx';
import { areaBelowTitlebar } from './context-menu/useScrollMenuBounds.ts';

/** 指针停这么久才出提示，毫秒，与 WinUI 相同。旁边的提示还显示着时移过来不用再等 */
export const SHOW_DELAY_MS = 800;

/** 点不动的键：按下它没有结果，提示照旧显示，不可用的原因还要看 */
const INERT = ':disabled, [aria-disabled="true"]';

/** 显示着的提示各自的收起函数，值为真的按下时不收 */
const shown = new Map<() => void, boolean>();
/** 最近一次按下的时刻，与事件的 `timeStamp` 同一条时间轴 */
let pressedAt = -1;
/** 按下后指针挪开这么远才算动过，CSS 像素 */
const STILL = 4;
/** 最近一次按下的位置，指针动过后为空 */
let pressedPoint: { readonly x: number; readonly y: number } | null = null;

/**
 * 收起显示着的提示。要在 Esc 传到文档之前调用：Fluent 的提示显示时会在文档上拦下 Esc，先收起它，
 * 这一下才能传给原本要处理它的内容。同步提交，返回时提示已经撤掉
 */
export function dismissTooltips(): void {
  if (shown.size === 0) return;
  flushSync(() => shown.forEach((_, close) => close()));
}

/**
 * 按下后指针还没动过。按下可能打开盖在指针下的浮层，浮层里的控件因此收到移入事件，但用户没有指向它，不出提示
 */
export const pointerStill = (): boolean => pressedPoint !== null;

/** 此刻有没有显示着的提示 */
export const tooltipShown = (): boolean => shown.size > 0;

/** 按下时收起提示，返回停止监听的函数。触摸除外：触摸时按住才出提示 */
export function watchTooltipPress(root: Document): () => void {
  const move = ({ clientX, clientY }: PointerEvent) => {
    if (pressedPoint && Math.hypot(clientX - pressedPoint.x, clientY - pressedPoint.y) > STILL)
      pressedPoint = null;
  };
  const press = ({ pointerType, target, timeStamp, clientX, clientY }: PointerEvent) => {
    if (pointerType === 'touch' || (target instanceof Element && target.closest(INERT))) return;
    pressedAt = timeStamp;
    pressedPoint = { x: clientX, y: clientY };
    shown.forEach((stay, close) => {
      if (!stay) close();
    });
  };
  root.addEventListener('pointerdown', press, true);
  root.addEventListener('pointermove', move, true);
  return () => {
    root.removeEventListener('pointerdown', press, true);
    root.removeEventListener('pointermove', move, true);
    pressedAt = -1;
    pressedPoint = null;
  };
}

/** 这一次不该出提示：等待期间已经按下，按下后指针没动过，或焦点是点击带来的 */
function stale(event: Parameters<NonNullable<FluentTooltipProps['onVisibleChange']>>[0]): boolean {
  if (!event) return false;
  if (event.type === 'focus')
    return event.target instanceof Element && !event.target.matches(':focus-visible');
  return pointerStill() || event.timeStamp <= pressedAt;
}

const useStyles = makeStyles({
  content: {
    maxWidth: `min(320px, calc(100vw - 2 * ${tokens.spacingHorizontalS}))`,
    padding: `${tokens.spacingVerticalSNudge} ${tokens.spacingHorizontalMNudge}`,
    // Fluent 用 `filter` 画阴影，换成普通阴影，不和背景模糊叠在一起
    filter: 'none',
    boxShadow: tokens.shadow8,
    animationName: { from: { opacity: 0 } },
    animationDuration: durationVar('faster'),
    animationTimingFunction: CURVE.linear.css,
  },
  // 快捷键画在伪元素里，内容仍是一段纯文字：键的名称只取内容，读屏不把快捷键念进名称
  keys: {
    '::after': {
      content: 'attr(data-keys)',
      marginLeft: tokens.spacingHorizontalM,
      color: tokens.colorNeutralForeground2,
    },
  },
});

export interface TooltipProps extends FluentTooltipProps {
  /** 这个键的快捷键，用 `keyHint` 取，以次级色写在后面 */
  readonly keys?: string | undefined;
  /** 按下时不收，按下后停在原处也照常出。用于提示本身就是内容、点按后仍要看的地方 */
  readonly stay?: boolean;
}

/**
 * 悬停提示，全应用都从这里导入。比 Fluent 的多两条：按下即收，指针离开再移入才重新出；
 * 显示时按 Esc 不会只收起提示，这一下照常起作用
 *
 * 缺省出在键的上方；上方要压到标题栏时改到下方，不盖住窗口三键
 *
 * 传了 `visible` 的由调用方决定显隐，按下与 Esc 只经 `onVisibleChange` 告知，调用方可以不收
 */
export function Tooltip({
  visible,
  onVisibleChange,
  content,
  keys,
  stay = false,
  positioning,
  ...props
}: TooltipProps) {
  const classes = useStyles();
  const surface = useFloatSurface();
  const given = slot.resolveShorthand(content);
  const [open, setOpen] = useState(false);
  const box = {
    ...given,
    className: mergeClasses(
      surface.className,
      classes.content,
      keys && classes.keys,
      given?.className,
    ),
    style: { ...surface.style, ...given?.style },
    'data-keys': keys,
  };
  const current = visible ?? open;
  const latest = useRef(onVisibleChange);
  useEffect(() => {
    latest.current = onVisibleChange;
  });
  useEffect(() => {
    if (!current) return;
    const close = () => {
      setOpen(false);
      latest.current?.(undefined, { visible: false });
    };
    // 同一时刻只显示一条。Fluent 只在同一个主题范围里保证这一点
    shown.forEach((_, other) => other());
    shown.set(close, stay);
    return () => void shown.delete(close);
  }, [current, stay]);
  return (
    <FluentTooltip
      showDelay={SHOW_DELAY_MS}
      {...props}
      content={box}
      positioning={{
        flipBoundary: current ? areaBelowTitlebar() : undefined,
        ...resolvePositioningShorthand(positioning),
      }}
      visible={current}
      onVisibleChange={(event, data) => {
        if (data.visible && !stay && stale(event)) return;
        setOpen(data.visible);
        onVisibleChange?.(event, data);
      }}
    />
  );
}
// 菜单与浮层的触发器按这个标记把事件接到提示里面的键上
Tooltip.isFluentTriggerComponent = true;
