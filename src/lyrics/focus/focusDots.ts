import { element } from './focusLine.ts';
import styles from './FocusLyrics.module.css';

/**
 * 间奏圆点。进场、点亮与退场的编排、时长与曲线取自 AMLL 的间奏点：三点先后淡入、依次点亮，
 * 间奏的最后一秒先涨大，再收小消失，收完时下一句正好进场。时间单位毫秒
 */
const DOTS = 3;
const DOT_DIM = 0.25;
/** 前一句先退场，圆点等这么久再淡入；前奏不用等 */
const DOTS_HOLD = 500;
const DOT_ENTER = 750;
const DOT_STAGGER = 80;
const DOT_ENTER_EASING = 'cubic-bezier(0.33, 0, 0.67, 0.33)';
const DOT_LIT_EASING = 'cubic-bezier(0.56, 0.01, 0.45, 1)';
const SWELL_MS = 750;
const SWELL_SCALE = 1.25;
const SWELL_EASING = 'cubic-bezier(0.14, 0.06, 0.25, 1)';
const SHRINK_MS = 250;
const SHRINK_SCALE = 0.4;
const SHRINK_EASING = 'cubic-bezier(0.29, 0.03, 1, 0.38)';
const SHRINK_FADE_EASING = 'cubic-bezier(0.43, 0.08, 0.83, 0.31)';
/** 一次呼吸大约多久；实际取整数次，涨大之前正好落回原大 */
const BREATH_MS = 4200;
const BREATH_SCALE = 1.14;
/** 吸气占一次呼吸的比例，呼气更慢 */
const INHALE = 0.42;
/** 正弦的一半：两头都慢下来，涨到最大与落回原大时没有折返感 */
const SINE = 'cubic-bezier(0.37, 0, 0.63, 1)';

/**
 * 在 `dots` 里放三个圆点，`from` 到 `to`（播放位置，秒）依次点亮。`root` 包着 `dots`，管涨大与收没。
 * `settle` 为真时圆点直接在场。返回的动画以 `from` 为 0 时刻，由调用方对准播放时钟
 */
export function playDots(
  root: HTMLElement,
  dots: HTMLElement,
  { from, to }: { readonly from: number; readonly to: number },
  reduced: boolean,
  settle: boolean,
): Animation[] {
  const whole = (to - from) * 1000;
  // 最后一个点在涨大到头时才点满
  const span = (whole - SHRINK_MS) / DOTS;
  const sung = Array.from({ length: DOTS }, (_, index) => {
    const cell = element(undefined);
    const dot = element(styles.dot);
    cell.append(dot);
    dots.append(cell);
    if (!settle) {
      cell.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: (from > 0 ? DOTS_HOLD : 0) + DOT_STAGGER * index,
        duration: DOT_ENTER,
        easing: DOT_ENTER_EASING,
        fill: 'backwards',
      });
    }
    return dot.animate([{ opacity: DOT_DIM }, { opacity: 1 }], {
      delay: span * index,
      duration: span,
      easing: DOT_LIT_EASING,
      fill: 'both',
    });
  });
  if (!reduced) {
    const body = whole - SWELL_MS - SHRINK_MS;
    const breaths = Math.max(1, Math.round(body / BREATH_MS));
    const shrink = 1 - SHRINK_MS / whole;
    sung.push(
      dots.animate(
        [
          { transform: 'scale(1)', easing: SINE },
          { transform: `scale(${BREATH_SCALE})`, offset: INHALE, easing: SINE },
          { transform: 'scale(1)' },
        ],
        { duration: body / breaths, iterations: breaths },
      ),
      root.animate(
        [
          { transform: 'scale(1)' },
          { transform: 'scale(1)', offset: body / whole, easing: SWELL_EASING },
          { transform: `scale(${SWELL_SCALE})`, offset: shrink, easing: SHRINK_EASING },
          { transform: `scale(${SHRINK_SCALE})` },
        ],
        { duration: whole, fill: 'both' },
      ),
      root.animate(
        [
          { opacity: 1 },
          { opacity: 1, offset: shrink, easing: SHRINK_FADE_EASING },
          { opacity: 0 },
        ],
        { duration: whole, fill: 'both' },
      ),
    );
  }
  return sung;
}
