import type { DomLyricPlayer } from '@applemusic-like-lyrics/core';

/** 歌词变淡的程度，百分比，0 为不变淡。当前行已唱的字始终不变淡 */
export interface LyricsFade {
  readonly rest: number;
  /** 译文与音译相对所在行正文变淡的程度 */
  readonly translation: number;
}

export const LYRICS_REST_FADE_RANGE = { min: 20, max: 80, step: 5 } as const;
export const LYRICS_TRANSLATION_FADE_RANGE = { min: 0, max: 70, step: 5 } as const;
/** 沉浸视图显示歌词时背景压暗的百分比 */
export const LYRICS_DIM_RANGE = { min: 0, max: 60, step: 5 } as const;

/** 当前行未唱的字比非当前行略浓，不透明度再高则看不出唱到哪里（百分比） */
const UNSUNG_LEAD = 5;
const UNSUNG_MAX = 65;

/** 样式表用的不透明度 */
export function lyricsFadeStyle({ rest, translation }: LyricsFade): Record<`--${string}`, string> {
  return {
    '--lyrics-rest': String((100 - rest) / 100),
    '--lyrics-unsung': String(Math.min(100 - rest + UNSUNG_LEAD, UNSUNG_MAX) / 100),
    '--lyrics-translation': String((100 - translation) / 100),
  };
}

/**
 * 去掉 AMLL 写在每行外层的行内透明度，改由样式表按 `LyricsFade` 给出。逐行歌词的非当前行在外层
 * 固定为 0.2，样式表无法覆盖。AMLL 没有对应的设置项，这里替换实例上的 `resolveOpacity`。
 * 屏外的行与隐藏的已唱行接近 0，保持原值
 */
export function levelLyricRows(player: DomLyricPlayer): void {
  const resolve: unknown = Reflect.get(player, 'resolveOpacity');
  if (typeof resolve !== 'function') return;
  Reflect.set(player, 'resolveOpacity', (...args: unknown[]) => {
    const opacity: unknown = Reflect.apply(resolve, player, args);
    return typeof opacity === 'number' && opacity >= 0.2 ? 1 : opacity;
  });
}
