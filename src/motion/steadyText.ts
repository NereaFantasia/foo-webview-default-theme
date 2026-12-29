/**
 * 动画停稳后文字发虚的几种避法。常驻图层（`global.css` 的 `--press-layer`）在自己或外层的动画起播时重画一次，停稳后
 * 不再重画：那一刻外层正在平移，文字按半路的小数位置对齐；关键帧里有比原大还大的缩放，文字按其中最大的尺寸画
 *
 * - 平移：带上 `STEADY_SCALE`，不拆图层。整块进场用 `steadyLegs`，单独平移一块用 `steadyScaleOf`
 * - 新内容从放大的样子缩回原大：`holdPressLayers`，停稳后才建图层。平移不要用：落在小数位置上的键，建图层前后各自取整，
 *   停稳时会跳一格
 * - 缩放途中会超过原大，例如弹簧的回弹：`playScale`
 */

/** 平移的每个关键帧都带上这点缩放，浏览器便不按半路的位置对齐文字。缩小的量看不出来 */
export const STEADY_SCALE = 0.9999;

/** 同上，只在横向缩小。文字的基线与图标在竖直方向对齐整像素，压在半格上的，缩小这一点也会差一格 */
const STEADY_WIDTH = `${STEADY_SCALE} 1`;

/** 有常驻图层的键，见 `global.css` */
const LAYERED = 'button:not([data-press]), .fui-Dropdown';

/**
 * 左上角是否落在整个设备像素上。不在的不能带缩放：带缩放的元素起点按整像素算，停稳后又回到小数位置，里面的图标各自对齐
 * 整像素，会跳一格。布局的精度是 1/64 像素，差这么点仍算整数
 */
function onWholePixel(element: Element): boolean {
  const { left, top } = element.getBoundingClientRect();
  return [left, top].every((at) => Math.abs(at - toDevicePixel(at)) < 0.02);
}

/**
 * 单独平移一块时用的缩放，要在起播之前量。里面没有常驻图层的不缩放。得到 1 的块位移要取整到设备像素，图层起播时才对得准
 */
export const steadyScaleOf = (element: Element): string =>
  (element.matches(LAYERED) || element.querySelector(LAYERED)) && onWholePixel(element)
    ? STEADY_WIDTH
    : '1';

/** 整块进场的各段动画，移动的那段带上缩放。途中才到的内容也不发虚 */
export function steadyLegs<T extends { readonly keyframes: Keyframe[] }>(
  element: Element,
  legs: readonly T[],
): readonly T[] {
  if (!onWholePixel(element)) return legs;
  const steady = (frame: Keyframe): Keyframe =>
    'transform' in frame ? { ...frame, scale: STEADY_WIDTH } : frame;
  return legs.map((leg) => ({ ...leg, keyframes: leg.keyframes.map(steady) }));
}

/** 取整到设备像素，单位 CSS 像素 */
export function toDevicePixel(value: number): number {
  const ratio = window.devicePixelRatio || 1;
  return Math.round(value * ratio) / ratio;
}

/**
 * 依次走过 `values` 里的缩放，间隔相等。关键帧只写 0 与 1，各个值写在缓动里：浏览器只看关键帧来定按多大的尺寸画，
 * 途中超过原大也仍按原大画
 */
export function playScale(
  element: Element,
  values: readonly number[],
  options: KeyframeAnimationOptions,
  property: 'scale' | 'transform' = 'scale',
): Animation {
  const frame = (value: number): Keyframe =>
    property === 'scale' ? { scale: String(value) } : { transform: `scale(${value})` };
  const easing = `linear(${values.map((value) => value.toFixed(5)).join(',')})`;
  return element.animate([frame(0), frame(1)], { ...options, easing });
}

/** 用 `transform` 写的平移的终点。写成 `none` 的话，快结束时才出现的内容照样发虚 */
export const STEADY_REST = `scale(${STEADY_SCALE})`;

const PRESS_LAYER = '--press-layer';
const holds = new WeakMap<HTMLElement, Promise<unknown>>();

/** 全部播完或被取消 */
export const settled = (animations: readonly Animation[]): Promise<unknown> =>
  Promise.allSettled(animations.map((animation) => animation.finished));

/**
 * 到 `done` 为止，`element` 里的按键不建图层。`done` 要跟着动画的结束走，不能按时长算：位移与缩放在合成线程上，
 * 起步比主线程晚一两帧，早一帧建图层就赶上还没停稳的那一刻
 *
 * 停稳后先画一帧再建。没建图层时几个键画在同一层里，建的时候浏览器把这一层留给其中第一个键；动画结束的同一帧就建，
 * 留下的仍是半路画的，结果只有第一个键发虚
 */
export function holdPressLayers(element: HTMLElement, done: Promise<unknown>): void {
  holds.set(element, done);
  element.style.setProperty(PRESS_LAYER, 'auto');
  const release = () => {
    if (holds.get(element) !== done) return;
    holds.delete(element);
    element.style.removeProperty(PRESS_LAYER);
  };
  // 第一次回调与动画结束同在一帧，第二次才是画过之后
  const later = () => requestAnimationFrame(() => requestAnimationFrame(release));
  done.then(later, later);
}

/**
 * `root` 播放动画期间焦点移到其中一颗键上时，到 `done` 为止这颗键不建图层。焦点框把图层撑大，浏览器按途中的位置重画，
 * 停稳后图标发虚
 */
export function holdFocusedLayer(root: HTMLElement, done: Promise<unknown>): void {
  const hold = ({ target }: Event) => {
    if (target instanceof HTMLElement) holdPressLayers(target, done);
  };
  root.addEventListener('focusin', hold);
  const stop = () => root.removeEventListener('focusin', hold);
  done.then(stop, stop);
}
