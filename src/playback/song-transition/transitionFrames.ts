import { LEAD_S, TRAIL_S, type TransitionCue } from './transitionCue.ts';

/** 关键帧的密度，每秒几帧，之间由浏览器线性补足：推进的缓动与原曲线相差不到一像素 */
const RATE = 20;
/** 亮条的宽度，占线长的几成。与 `TransitionGlow.module.css` 里的宽度一致 */
const BAND = 1 / 3;
/** 开始叠之前每一趟扫多久，秒，越来越快。合起来是 `LEAD_S` */
const LEAD_RUNS_S = [3.8, 3.3, 2.9];
/** 亮条扫过时，这一首的底色退到几成 */
const DIM = 0.35;
/** 叠着时铺满整条的光晕的亮度 */
const HALO = 0.5;
/** 叠完后颜色收回到下一首播放位置的时长，秒 */
const GATHER_S = 1.2;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
const smooth = (value: number) => clamp(value) ** 2 * (3 - 2 * clamp(value));
/** 换色推进的缓动：两头慢、中间快，正中仍是一半 */
const glide = (value: number) => mix(clamp(value), smooth(value), 0.85);
const at = (fraction: number) => `translateX(${(fraction * 100).toFixed(3)}%)`;

/** 离开始叠 `time` 秒时，这一趟扫了几成。开始叠之后不扫，为 null */
function sweepAt(time: number): number | null {
  let since = time + LEAD_S;
  for (const run of LEAD_RUNS_S) {
    if (since >= 0 && since < run) return since / run;
    since -= run;
  }
  return null;
}

/** 离开始叠 `time` 秒时的样子，键是元素 `data-light` 的值 */
export type TransitionFrames = Readonly<Record<string, (time: number) => Keyframe>>;

/**
 * 进度线上的光，照 Fluent 进度条不定长时的动画：一段两端渐隐的亮条，带着光晕。
 * 开始叠之前线的底色退后，亮条是这一首的颜色，从左往右一趟趟扫过，越扫越快。叠着时下一首的颜色从左往右填满整条，
 * 亮条停在填到的位置上跟着走；填满时叠完，随后一起收回到下一首的播放位置。
 * 减弱动效时没有亮条，光晕渐亮，两首的颜色交叉淡化
 */
export function glowFrames(cue: TransitionCue, calm: boolean): TransitionFrames {
  const { length, to } = cue;
  const near = (time: number) => clamp(time / LEAD_S + 1);
  const through = (time: number) => time >= 0 && time < length;
  const crossed = (time: number) => (calm ? clamp(time / length) : glide(time / length));
  /** 颜色收回途中保持亮度，到了才退 */
  const fade = (time: number) => 1 - smooth((time - length - 0.7 * GATHER_S) / 0.8);
  const entered = (time: number) => clamp((to.enterAt - length + time) / to.duration);
  /** 底色换到哪里 */
  const front = (time: number) =>
    time < length
      ? crossed(time)
      : mix(1, entered(time), calm ? 1 : smooth((time - length) / GATHER_S));
  const sweep = (time: number) => (calm ? null : sweepAt(time));
  /** 扫动的亮条的浓度，一趟的两头淡到 0，回到左端的那一下才看不见 */
  const shine = (part: number) => smooth(part / 0.15) * smooth((1 - part) / 0.2);
  const gathered = length + GATHER_S;

  return {
    sweep: (time) => ({ transform: at((sweep(time) ?? 0) * (1 + BAND) - BAND) }),
    sweepLight: (time) => ({ opacity: shine(sweep(time) ?? 0) * mix(0.75, 1, near(time)) }),
    front: (time) => ({ transform: at(front(time)) }),
    frontLight: (time) => ({ opacity: calm || time < 0 ? 0 : smooth(time / 0.8) * fade(time) }),
    played: (time) => ({
      opacity:
        time < 0
          ? mix(1, calm ? 1 : DIM, smooth((time + LEAD_S) / 0.6))
          : time < length
            ? mix(calm ? 1 : DIM, 0, smooth(time / 0.4))
            : smooth((time - gathered + 0.3) / 0.3),
    }),
    haloFrom: (time) => ({
      transform: at(calm ? 0 : front(time)),
      opacity: through(time)
        ? HALO * (calm ? 1 - crossed(time) : smooth(time) * smooth((1 - front(time)) / 0.08))
        : calm && time < 0
          ? HALO * near(time)
          : 0,
    }),
    haloTo: (time) => ({
      transform: at(calm ? 0 : front(time) - 1),
      opacity: time < 0 ? 0 : HALO * smooth(time) * fade(time) * (calm ? crossed(time) : 1),
    }),
    lineFrom: (time) => ({
      transform: at(calm ? 0 : front(time)),
      opacity: through(time) ? (calm ? 1 : DIM) * smooth(time / 0.4) : 0,
    }),
    lineTo: (time) => ({
      transform: at(calm && time < length ? 0 : front(time) - 1),
      opacity:
        time < 0
          ? 0
          : (calm ? crossed(time) : smooth(time / 0.3)) * (1 - smooth((time - gathered) / 0.3)),
    }),
    thumb: (time) => {
      const formed = smooth((time - gathered + 0.25) / 0.4);
      const shown = time < length ? 1 - smooth(time / 0.3) : formed;
      return {
        transform: calm ? 'none' : `scale(${mix(0.4, 1, shown).toFixed(3)})`,
        opacity: shown,
      };
    },
  };
}

/** 整段动画的长度，毫秒 */
export const spanOf = (cue: TransitionCue): number => (LEAD_S + cue.length + TRAIL_S) * 1000;

/** 一个元素整段动画的关键帧。停着不动的段落只留两头，浏览器解析关键帧的时间与帧数成正比 */
export function keyframesOf(cue: TransitionCue, frame: (time: number) => Keyframe): Keyframe[] {
  const seconds = spanOf(cue) / 1000;
  const count = Math.round(seconds * RATE);
  const frames = Array.from({ length: count + 1 }, (_, index) => {
    const look = frame((index / count) * seconds - LEAD_S);
    return { look, text: JSON.stringify(look), offset: index / count };
  });
  return frames
    .filter(({ text }, at) => text !== frames[at - 1]?.text || text !== frames[at + 1]?.text)
    .map(({ look, offset }) => ({ ...look, offset }));
}
