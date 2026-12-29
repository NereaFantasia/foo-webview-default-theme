import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

interface HoverPanelOptions {
  readonly enabled: boolean;
  readonly open: boolean;
  readonly trigger: string;
  readonly panel: RefObject<HTMLElement | null>;
  /** 悬停多久打开、移出多久关闭，毫秒；缺省 `OPEN_MS`、`CLOSE_MS` */
  readonly openMs?: number;
  readonly closeMs?: number;
  held?(): boolean;
  onOpen(trigger: Element): void;
  onClose(): void;
}

/** 悬停触发展开的延迟防抖时间（毫秒） */
const OPEN_MS = 300;
/** 指针移出触发区与面板后的关闭宽限时长（毫秒） */
const CLOSE_MS = 500;

/**
 * 悬停浮层展示状态管理的 Hook
 * 指针自己移到触发入口上才计时；指针没动、入口换到它下面时（例如盖在上面的视图退场），等它移动后再计时
 * 触发入口与浮层面板共用移出关闭宽限；利用 React 事件冒泡树管理焦点与指针状态，可覆盖通过 Portal 挂载的子浮层
 */
export function useHoverPanel(options: HoverPanelOptions) {
  const latest = useRef(options);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inside = useRef(false);
  const focused = useRef(false);
  const clear = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useLayoutEffect(() => {
    latest.current = options;
  });
  useEffect(() => {
    clear();
    if (!options.open) focused.current = false;
    return clear;
  }, [clear, options.enabled, options.open]);

  const leave = useCallback(() => {
    inside.current = false;
    clear();
    if (!latest.current.open || focused.current) return;
    timer.current = setTimeout(() => {
      if (
        !inside.current &&
        !focused.current &&
        latest.current.open &&
        !latest.current.held?.() &&
        !latest.current.panel.current?.contains(document.activeElement)
      )
        latest.current.onClose();
    }, latest.current.closeMs ?? CLOSE_MS);
  }, [clear]);

  useEffect(() => {
    if (!options.enabled) return;
    const triggerOf = (target: EventTarget | null) =>
      target instanceof Element ? target.closest(options.trigger) : null;
    // 指针最近一次移动到的位置。界面在静止的指针下变化时，浏览器补发的 `pointerover` 仍带这个位置
    let at: { readonly x: number; readonly y: number } | null = null;
    let resting: Element | null = null;
    const isAt = (event: PointerEvent) => at?.x === event.screenX && at.y === event.screenY;
    const arm = (trigger: Element) => {
      timer.current = setTimeout(() => {
        if (latest.current.enabled && trigger.isConnected) latest.current.onOpen(trigger);
      }, latest.current.openMs ?? OPEN_MS);
    };
    const move = (event: PointerEvent) => {
      if (isAt(event)) return;
      at = { x: event.screenX, y: event.screenY };
      if (resting) arm(resting);
      resting = null;
    };
    const enter = (event: PointerEvent) => {
      const trigger = triggerOf(event.target);
      if (!trigger || trigger === triggerOf(event.relatedTarget) || event.pointerType === 'touch')
        return;
      if (event.buttons !== 0) return;
      inside.current = true;
      clear();
      if (isAt(event)) resting = trigger;
      else arm(trigger);
    };
    const exit = (event: PointerEvent) => {
      const trigger = triggerOf(event.target);
      if (!trigger || trigger === triggerOf(event.relatedTarget)) return;
      resting = null;
      if (
        event.relatedTarget instanceof Node &&
        latest.current.panel.current?.contains(event.relatedTarget)
      ) {
        inside.current = true;
        clear();
      } else leave();
    };
    // 入口随播放栏位置切换而重挂，委托监听避免持有已经卸载的按钮
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerover', enter);
    document.addEventListener('pointerout', exit);
    return () => {
      clear();
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerover', enter);
      document.removeEventListener('pointerout', exit);
    };
  }, [clear, leave, options.enabled, options.trigger]);

  return {
    onPointerEnter: () => {
      inside.current = true;
      clear();
    },
    onPointerLeave: leave,
    onFocusCapture: () => {
      focused.current = true;
      clear();
    },
    onBlurCapture: () => {
      focused.current = false;
      if (!inside.current) leave();
    },
  };
}
