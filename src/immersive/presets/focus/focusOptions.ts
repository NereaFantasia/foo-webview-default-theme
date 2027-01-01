import { FOCUS_MOTIONS } from '../../../lyrics/focus/focusStage.ts';
import type { OptionSchema } from '../../scene/presetOptions.ts';

/** 译文排在哪里：歌词下方、窗口底部 */
export const TRANSLATION_PLACES = ['below', 'bottom'] as const;

/** 聚焦歌词的可调项。存档键是持久化契约，已发布的不改名 */
export const FOCUS_SCHEMA = {
  motion: { kind: 'choice', choices: FOCUS_MOTIONS, default: 'depth' },
  /** 相对缺省字号的百分数 */
  size: { kind: 'range', min: 60, max: 140, step: 5, default: 100 },
  translation: { kind: 'choice', choices: TRANSLATION_PLACES, default: 'below' },
  /** 未唱的字变淡的百分比，0 为不变淡 */
  unsungFade: { kind: 'range', min: 20, max: 80, step: 2, default: 66 },
  /** 背景压暗的百分比 */
  dim: { kind: 'range', min: 0, max: 60, step: 2, default: 22 },
  /** 译文字号，正文的百分数 */
  translationSize: { kind: 'range', min: 24, max: 60, step: 2, default: 34 },
  /** 换句的倍速，百分数，越大越快 */
  speed: { kind: 'range', min: 50, max: 150, step: 5, default: 100 },
  interlude: { kind: 'switch', default: true },
} as const satisfies OptionSchema;
