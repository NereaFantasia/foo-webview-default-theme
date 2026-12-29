import { DURATION_MS } from '../motion/timing.ts';

/**
 * 超长文本单行传送带滚动的排版模型：整行是首份字、间隔与相同的次份字，连续左移一圈后次份落在首份原来的位置，
 * 看上去绕一圈回到原点，停顿后再来；时间单位为毫秒，位移按整行宽度的比例给
 */

/** 每一圈开始前的停顿，首次出现时也停这么久 */
export const MARQUEE_REST_MS = 3000;
/** 滚动速度，CSS 像素每秒：播放栏的字 12–14，这个速度读得过来 */
export const MARQUEE_SPEED = 36;
/** `MARQUEE_SPEED` 是按这个字号定的；更大的字按字号等比加快，一秒里读过的字数才不变 */
const MARQUEE_REFERENCE_FONT_PX = 13;

/** 字号为 `fontPx` 的一行字的滚动速度，CSS 像素每秒；不小于播放栏那一档 */
export function marqueeSpeedFor(fontPx: number): number {
  return Math.max(MARQUEE_SPEED, (MARQUEE_SPEED * fontPx) / MARQUEE_REFERENCE_FONT_PX);
}
/** 只差这么一点时不滚，渐隐已经够了 */
export const MARQUEE_MIN_OVERFLOW = 2;
/** 渐隐的宽，与 `TruncatedText.module.css` 里放不下时的那一截相同 */
export const FADE_PX = 24;

/** 左缘渐隐的宽，由动画推它：不滚时是 0，滚动中是 `FADE_PX`（`TruncatedText.module.css` 注册了这个属性） */
export const MARQUEE_LEFT_FADE = '--marquee-left';

export interface MarqueeCycle {
  /** 一圈的时长 */
  readonly duration: number;
  /** 给字本身：位移 */
  readonly text: Keyframe[];
  /** 给裁切字的那一层：左缘渐隐的宽 */
  readonly mask: Keyframe[];
}

/**
 * 一圈的关键帧。`share` 是一圈占整行宽的比例，即两份字的左缘之差除以整行宽：两个量取同一种单位量，
 * 祖先的 `scale` 与 `zoom` 在比值里抵消，位移写成整行宽的百分比，两份才总能落在彼此的位置上。
 * `width` 是整行的排版宽度，CSS 像素，只用来按 `speed`（CSS 像素每秒）定时长；`share` 不是正数时不滚，答 null
 */
export function conveyorCycle(
  share: number,
  width: number,
  speed = MARQUEE_SPEED,
): MarqueeCycle | null {
  if (!(share > 0) || !(width > 0)) return null;
  const duration = ((share * width) / speed) * 1000;
  const ramp = Math.min(DURATION_MS.normal / duration, 0.5);
  return {
    duration,
    text: [
      { offset: 0, transform: 'translateX(0)' },
      { offset: 1, transform: `translateX(${-share * 100}%)` },
    ],
    mask: [
      { offset: 0, [MARQUEE_LEFT_FADE]: '0px' },
      { offset: ramp, [MARQUEE_LEFT_FADE]: `${FADE_PX}px` },
      { offset: 1 - ramp, [MARQUEE_LEFT_FADE]: `${FADE_PX}px` },
      { offset: 1, [MARQUEE_LEFT_FADE]: '0px' },
    ],
  };
}
