/**
 * 按键归拿着焦点的元素，还是归页面与全局命令。打字、选择、菜单与对话框里的键一律归元素；
 * 键盘移到的滑块与按钮也自己用键，鼠标点过的不用
 *
 * 焦点的来源由 `trackFocusOrigin` 记下，不看 `:focus-visible`：焦点在点过的按钮上时，按下任何键它都随即成立
 */

/** 播放控件的标记属性。焦点在带它的元素上时，整页媒体的按键照常归页面 */
export const MEDIA_CONTROL_ATTR = 'data-player-key';

/** 这些元素里所有键都归元素 */
const OWNS_ALL = [
  'input:not([type="range"])',
  'textarea',
  'select',
  '[contenteditable]',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
].join(',');
/** 用方向键在项之间移动的部件，方向与翻页键归它 */
const ARROW_LISTS = [
  '[role="grid"]',
  '[role="treegrid"]',
  '[role="tree"]',
  '[role="tablist"]',
  '[role="radiogroup"]',
  '[role="menubar"]',
  '[role="toolbar"]',
].join(',');
const NAV_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const SLIDERS = 'input[type="range"],[role="slider"]';
const BUTTONS = 'button,[role="button"],[role="tab"]';

/** 最近一次输入是不是指针；焦点移动时据此记下来源 */
let pointerInput = false;
/** 当前焦点是不是指针点出来的 */
let pointerFocus = false;

/** 跟踪焦点的来源，全页一份，返回注销函数。不跟踪时焦点都按键盘移来算 */
export function trackFocusOrigin(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
): () => void {
  // 点已经拿着焦点的元素不触发 focusin，按下时就记下
  const pointer = () => {
    pointerInput = true;
    pointerFocus = true;
  };
  // 按 Enter 是在操作拿着焦点的元素，之后它按键盘聚焦算
  const key = (event: KeyboardEvent) => {
    pointerInput = false;
    if (event.key === 'Enter') pointerFocus = false;
  };
  const focus = () => {
    pointerFocus = pointerInput;
  };
  target.addEventListener('pointerdown', pointer, true);
  target.addEventListener('keydown', key, true);
  target.addEventListener('focusin', focus, true);
  return () => {
    target.removeEventListener('pointerdown', pointer, true);
    target.removeEventListener('keydown', key, true);
    target.removeEventListener('focusin', focus, true);
    pointerInput = false;
    pointerFocus = false;
  };
}

/** 拿着焦点的元素自己用不用这个键；`key` 取 `KeyboardEvent.key` */
export function focusKeepsKey(focused: Element, key: string): boolean {
  if (focused.closest(OWNS_ALL)) return true;
  if (NAV_KEYS.has(key) && focused.closest(ARROW_LISTS)) return true;
  if (pointerFocus) return false;
  return !!focused.closest(SLIDERS) || (key === ' ' && !!focused.closest(BUTTONS));
}

/**
 * 整页媒体（视频页）此刻认不认领这个键：焦点在页面里、播放控件上或不在任何元素上，
 * 且拿着焦点的元素不用这个键。页面是不是当前地点由调用方判断
 */
export function pageOwnsKey(root: Element | null, key: string): boolean {
  const focused = document.activeElement;
  if (!root) return false;
  if (!focused || focused === document.body) return true;
  const reached =
    root.contains(focused) ||
    (!!focused.closest(`[${MEDIA_CONTROL_ATTR}]`) && !focused.closest('[data-portal-node]'));
  return reached && !focusKeepsKey(focused, key);
}
