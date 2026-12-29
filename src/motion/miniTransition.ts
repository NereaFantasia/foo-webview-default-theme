import type { LayerMotion } from './pageTransition.ts';
import { CURVE, cubicBezier, DURATION_MS, motionDuration } from './timing.ts';

/**
 * 进出迷你播放器的过渡。窗口逐帧缩放，完整界面与迷你播放器叠在一起随它动，途中一直有内容：
 * 进入时完整界面后退，迷你播放器的底（铺满形态是封面，其余是背景光）盖上来，封面与文字最后出现；离开时反过来
 *
 * 只动底的不透明度，不动完整界面的：外层一有透明度，里面的背景模糊就取不到后面的画面
 */
export const MINI_GLIDE_MS = { enter: 420, leave: 380 } as const;
/** 窗口尺寸的曲线，起步与收尾都缓。起步慢，内容才来得及交接 */
export const miniGlideEase = cubicBezier(0.4, 0, 0.2, 1);

/** 完整界面后退到的大小 */
const AWAY = 0.95;

export interface MiniMotion {
  /** 完整界面 */
  readonly window: LayerMotion;
  /** 迷你播放器盖满窗口的底 */
  readonly fill: LayerMotion;
  /** 迷你播放器其余的内容 */
  readonly content: LayerMotion;
}

/**
 * `overImmersive` 为真时完整界面是沉浸视图。它多为深色，离开时底要在窗口变大之前淡掉，否则浅色的底会铺成一片白
 */
export function miniTransition(
  entering: boolean,
  reduced: boolean,
  overImmersive = false,
): MiniMotion {
  const layer = (
    keyframes: Keyframe[],
    duration: number,
    delay: number,
    easing: string = CURVE.linear.timing,
  ): LayerMotion => ({
    keyframes,
    options: {
      duration: motionDuration(duration, reduced),
      delay: reduced ? 0 : delay,
      easing,
      fill: 'both',
    },
  });
  // 另一端取元素自己的不透明度：铺满形态的文字与按键平时是藏着的
  const shown = [{ opacity: 0, offset: 0 }];
  const hidden = [{ opacity: 0, offset: 1 }];
  const near = { transform: 'scale(1)' };
  const away = { transform: `scale(${AWAY})` };
  return entering
    ? {
        window: layer([near, away], DURATION_MS.normal, 0, CURVE.accelerateMid.timing),
        fill: layer(shown, DURATION_MS.fast, 100),
        content: layer(shown, DURATION_MS.fast, 280),
      }
    : {
        window: layer([away, near], MINI_GLIDE_MS.leave, 0, CURVE.decelerateMid.timing),
        fill: overImmersive
          ? layer(hidden, DURATION_MS.faster, 0)
          : layer(hidden, DURATION_MS.fast, 120),
        content: layer(hidden, DURATION_MS.faster, 0),
      };
}
