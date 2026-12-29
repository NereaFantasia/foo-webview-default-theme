/** 菜单打开时离那次右键最多多久还算同一次，毫秒：多数入口在同一个任务里打开，个别要先等一次宿主调用 */
const OPEN_WINDOW_MS = 500;

/** 最近一次右键：是否按着 Shift 用鼠标右键，与事件时刻（`performance.now()` 的时基） */
let last = { shift: false, at: Number.NEGATIVE_INFINITY };

/**
 * 在捕获阶段记下每次右键时是否按着 Shift，返回撤销函数。只认鼠标右键（`button` 为 2）：Shift+F10 与菜单键
 * 打开菜单时，浏览器发出的 `contextmenu` 的 `button` 是 -1。捕获阶段先于页面的右键处理，菜单渲染时已经记下
 */
export function watchMenuShift(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = document,
): () => void {
  const record = (event: Event) => {
    const shift = event instanceof MouseEvent && event.button === 2 && event.shiftKey;
    last = { shift, at: event.timeStamp };
  };
  target.addEventListener('contextmenu', record, { capture: true });
  return () => target.removeEventListener('contextmenu', record, { capture: true });
}

/** 刚打开的菜单是不是按着 Shift 用鼠标右键打开的；菜单打开时读一次 */
export function openedWithShift(now: number = performance.now()): boolean {
  return last.shift && now - last.at < OPEN_WINDOW_MS;
}
