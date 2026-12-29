import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react';
import { createHoverReveal } from './hoverReveal.ts';

export interface SeekPreview {
  readonly seconds: number;
  readonly fraction: number;
  readonly generation: number;
  readonly keyboard: boolean;
  readonly descriptionId: string;
  readonly anchor: { getBoundingClientRect(): DOMRect };
  /**
   * 收起这次预览，焦点不动（Esc）。预览画在 Fluent `Tooltip` 里时，显示着的 Tooltip 先在文档上接走 Esc，
   * 要在它的 `onVisibleChange` 里见到 `documentKeyboardEvent` 时调这个
   */
  dismiss(): void;
}

interface PreviewOptions {
  readonly enabled: boolean;
  readonly generation: number;
  readonly duration: number;
  readonly position: number;
  readonly dragging: boolean;
  readonly descriptionId: string;
  /** 指针停够多久才出预览，毫秒；缺省 50 */
  readonly openMs?: number;
  /** Esc 收起预览时一并调用：外面随这条线展开的内容跟着收起 */
  readonly onDismiss?: () => void;
}

/**
 * 键盘寻轨的预览在最后一次按键后留这么久，毫秒：连按时一直在，停手后自己收起，焦点仍留在进度条上。
 * 聚焦后出现的内容要能不挪开焦点就收起，Esc 立刻收起（`escape`、`dismiss`）
 */
const KEY_PREVIEW_MS = 1500;

/**
 * 悬停等待从进入时开始；显示后跟随输入，拖动与键盘共用真实目标而非动画位置。键盘预览只随按键出现，
 * 单是聚焦不出
 */
export function useSeekPreview(element: RefObject<HTMLElement | null>, options: PreviewOptions) {
  const { enabled, generation, duration, position, dragging, openMs = 50 } = options;
  const [open, setOpen] = useState(false);
  const [epoch, setEpoch] = useState(generation);
  const [hover, setHover] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const inside = useRef(false);
  const pointerType = useRef('');
  const wasDragging = useRef(false);
  const touchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reveal = useMemo(
    () => createHoverReveal({ openMs, closeMs: 100, onChange: setOpen }),
    [openMs],
  );
  // 收起键盘预览。拖动中不动拖动的保留理由；指针还停在线上时，下一次移动重新算作进入，悬停预览照常再出
  const endKey = () => {
    clearTimeout(keyTimer.current);
    setKeyboard(false);
    reveal.hold('focus', false);
    if (wasDragging.current) return;
    inside.current = false;
    reveal.dismiss();
  };
  const escape = () => {
    endKey();
    options.onDismiss?.();
  };
  const at = (clientX: number) => {
    const box = element.current?.getBoundingClientRect();
    return box?.width ? Math.min(1, Math.max(0, (clientX - box.left) / box.width)) : 0;
  };
  useLayoutEffect(() => {
    setEpoch(generation);
    setHover(null);
    setKeyboard(false);
    inside.current = false;
    reveal.dismiss();
    clearTimeout(touchTimer.current);
    clearTimeout(keyTimer.current);
  }, [generation, enabled, reveal]);
  useLayoutEffect(() => {
    const node = element.current;
    if (!enabled || !node) return;
    const enter = (event: globalThis.PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const box = node.getBoundingClientRect();
      setHover(box.width ? Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) : 0);
      inside.current = true;
      reveal.enter();
    };
    const leave = () => {
      inside.current = false;
      reveal.leave();
    };
    node.addEventListener('pointerenter', enter);
    node.addEventListener('pointerleave', leave);
    return () => {
      node.removeEventListener('pointerenter', enter);
      node.removeEventListener('pointerleave', leave);
    };
  }, [enabled, element, reveal]);
  useLayoutEffect(() => {
    // 普通进度更新不能重新安排关闭计时，只在拖动状态变化时交接保留理由
    if (dragging === wasDragging.current) return;
    reveal.hold('drag', dragging);
    if (dragging) reveal.show();
    else if (wasDragging.current && pointerType.current === 'touch') {
      setHover(duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0);
      clearTimeout(touchTimer.current);
      reveal.hold('touch', true);
      touchTimer.current = setTimeout(() => reveal.hold('touch', false), 3000);
    }
    wasDragging.current = dragging;
  }, [dragging, duration, position, reveal]);
  useLayoutEffect(() => {
    const visibility = () => {
      if (!document.hidden) return;
      reveal.dismiss();
      setKeyboard(false);
      setHover(null);
      inside.current = false;
      clearTimeout(touchTimer.current);
      clearTimeout(keyTimer.current);
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      reveal.dispose();
      clearTimeout(touchTimer.current);
      clearTimeout(keyTimer.current);
    };
  }, [reveal]);

  const fraction = dragging || keyboard ? (duration > 0 ? position / duration : 0) : (hover ?? 0);
  const target: SeekPreview | null =
    enabled && open && epoch === generation && (dragging || keyboard || hover !== null)
      ? {
          seconds: fraction * duration,
          fraction,
          generation,
          keyboard,
          descriptionId: options.descriptionId,
          dismiss: escape,
          anchor: {
            getBoundingClientRect() {
              const node = element.current;
              const box = node?.getBoundingClientRect();
              const rail = node
                ?.querySelector('[data-seek-fill]')
                ?.parentElement?.getBoundingClientRect();
              return new DOMRect(
                (box?.left ?? 0) + fraction * (box?.width ?? 0),
                rail?.top ?? box?.top ?? 0,
                0,
                rail?.height ?? 0,
              );
            },
          },
        }
      : null;
  return {
    target,
    key() {
      if (!enabled) return;
      setKeyboard(true);
      reveal.hold('focus', true);
      reveal.show();
      clearTimeout(keyTimer.current);
      keyTimer.current = setTimeout(endKey, KEY_PREVIEW_MS);
    },
    /** Esc：收起键盘预览，焦点不动 */
    escape,
    press(event: PointerEvent<HTMLElement>) {
      if (!enabled || event.button !== 0) return;
      clearTimeout(keyTimer.current);
      pointerType.current = event.pointerType;
      setKeyboard(false);
      setHover(at(event.clientX));
      reveal.hold('focus', false);
      reveal.show();
      if (event.pointerType === 'touch') {
        clearTimeout(touchTimer.current);
        reveal.hold('touch', true);
        touchTimer.current = setTimeout(() => reveal.hold('touch', false), 3000);
      }
    },
    move(event: PointerEvent<HTMLElement>) {
      if (!enabled || event.pointerType === 'touch') return;
      setHover(at(event.clientX));
      clearTimeout(keyTimer.current);
      setKeyboard(false);
      reveal.hold('focus', false);
      if (!inside.current && !dragging) {
        inside.current = true;
        reveal.enter();
      }
    },
    blur() {
      clearTimeout(keyTimer.current);
      setKeyboard(false);
      reveal.hold('focus', false);
    },
  };
}
