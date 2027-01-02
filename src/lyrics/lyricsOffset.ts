/** 时间校正值的上下限（秒），与存储允许的范围一致 */
const OFFSET_LIMIT = 600;

/** 步进调整时间校正值。结果四舍五入到 0.1 秒以免浮点误差累积，并限制在 `OFFSET_LIMIT` 内 */
export function stepOffset(offset: number, delta: number): number {
  const next = Math.round((offset + delta) * 10) / 10;
  return Math.min(OFFSET_LIMIT, Math.max(-OFFSET_LIMIT, next));
}

/** 时间校正值的显示文字：非零值带正负号，单位为秒，最多两位小数 */
export function formatOffset(offset: number): string {
  const sign = offset > 0 ? '+' : offset < 0 ? '−' : '';
  return `${sign}${Number(Math.abs(offset).toFixed(2))} s`;
}
