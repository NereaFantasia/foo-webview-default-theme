/** 封面请求尺寸的步长（物理像素）。对齐到固定的步长可以提高宿主缩放缓存的命中率 */
const SIZE_STEP = 128;
const MIN_SIZE = 256;
const MAX_SIZE = 1024;

/** 宿主接受的封面边长上限（像素），超过时宿主拒绝请求。需要按显示尺寸读取大图时，将此值作为 `max` 传入 */
export const HOST_ARTWORK_MAX = 2048;

/**
 * 计算向宿主请求封面时使用的边长（物理像素）
 *
 * 由 CSS 像素宽度与设备像素比换算，向上对齐到 `SIZE_STEP` 的整数倍，再限制在 256 与 `max` 之间。
 * 封面占据大部分窗口时，`max` 应传入 `HOST_ARTWORK_MAX`
 */
export function artworkRequestSize(
  displayWidth: number,
  pixelRatio: number,
  max: number = MAX_SIZE,
): number {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const width = Number.isFinite(displayWidth) && displayWidth > 0 ? displayWidth : 0;
  const stepped = Math.ceil((width * ratio) / SIZE_STEP) * SIZE_STEP;
  return Math.min(max, Math.max(MIN_SIZE, stepped));
}
