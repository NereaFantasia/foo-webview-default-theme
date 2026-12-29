import { useEffect } from 'react';

/** 此刻开着几个浮层；为 0 时页面恢复接指针 */
let opened = 0;
/** 右键临时放行期间，最后一个浮层关闭时也要撤销监听 */
let endLift: (() => void) | undefined;

function sync(): void {
  document.getElementById('root')?.toggleAttribute('data-outside-blocked', opened > 0 && !endLift);
}

function lift(): void {
  if (endLift) return;
  const listeners = new AbortController();
  const options = { capture: true, once: true, signal: listeners.signal };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drop = () => {
    clearTimeout(timer);
    listeners.abort();
    endLift = undefined;
    sync();
  };
  endLift = drop;
  sync();
  // contextmenu 在松开之后同一个任务里发出，所以松开后的下一个宏任务再放回
  window.addEventListener(
    'pointerup',
    () => {
      timer = setTimeout(drop);
    },
    options,
  );
  window.addEventListener('pointercancel', drop, options);
  window.addEventListener('blur', drop, { signal: listeners.signal });
}

/**
 * 菜单或 Popover 打开时，根容器的透明层拦住背景悬停和点击。右键按下时临时放行，
 * 让新对象收到 contextmenu，直接切换菜单
 *
 * 命中伪元素的事件以根容器为目标。只在捕获阶段拦下 pointerdown，避免下层面板一起关闭。
 * 后续 click 仍由 Fluent 在 document 上接收并关闭浮层
 */
export function useBlockPage(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    opened += 1;
    sync();
    const onDown = (event: PointerEvent) => {
      if (event.button === 2) {
        lift();
        return;
      }
      if (event.button !== 0) return;
      const target = event.target;
      if (
        target !== document.getElementById('root') &&
        target !== document.body &&
        target !== document.documentElement
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      opened -= 1;
      if (!opened && endLift) endLift();
      else sync();
    };
  }, [open]);
}
