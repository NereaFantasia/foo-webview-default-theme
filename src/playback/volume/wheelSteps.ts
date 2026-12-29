/**
 * 将滚轮事件换算为步数，向上滚动为正。每个使用处应各自创建换算器，避免累积量相互影响
 *
 * 阈值取自 Chromium 在 Windows 上的换算：每行 100/3 像素，系统缺省每格三行，即 100 像素
 *
 * - 鼠标：每格计为一步，不受系统设置的每格行数影响。一次事件合并了多格时，按每格 100 像素折算
 * - 触控板：每次事件不足一行，累积满一格才计为一步。方向改变或停顿超过 `WHEEL_IDLE_MS` 时清除累积量。
 *   若每次事件都计为一步，轻扫一次就会产生数十步
 */
const LINE_PX = 100 / 3;
const NOTCH_PX = 100;
/** 滚轮事件的间隔超过此值（毫秒）时，视为新的一次滚动 */
export const WHEEL_IDLE_MS = 400;

/** 换算所需的成员，与 React 和 DOM 的 `WheelEvent` 兼容 */
export interface WheelInput {
  readonly deltaY: number;
  /** 同 `WheelEvent.deltaMode`：0 为像素，1 为行，2 为页 */
  readonly deltaMode: number;
  /** 事件的时刻（毫秒） */
  readonly timeStamp: number;
}

export type WheelStepper = (event: WheelInput) => number;

export function createWheelStepper(): WheelStepper {
  let carry = 0;
  let lastTime = Number.NEGATIVE_INFINITY;
  return (event) => {
    const px =
      event.deltaMode === 1
        ? event.deltaY * LINE_PX
        : event.deltaMode === 2
          ? Math.sign(event.deltaY) * NOTCH_PX
          : event.deltaY;
    const idle = event.timeStamp - lastTime > WHEEL_IDLE_MS;
    lastTime = event.timeStamp;
    if (px === 0) return 0;
    if (idle || Math.sign(px) !== Math.sign(carry)) carry = 0;
    if (Math.abs(px) >= LINE_PX) {
      carry = 0;
      return -Math.sign(px) * Math.max(1, Math.round(Math.abs(px) / NOTCH_PX));
    }
    carry += px;
    const steps = Math.trunc(carry / NOTCH_PX);
    carry -= steps * NOTCH_PX;
    return steps === 0 ? 0 : -steps;
  };
}
