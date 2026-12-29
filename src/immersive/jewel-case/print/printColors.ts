import { Contrast, Hct } from '@material/material-color-utilities';
import { MONOCHROME_TONE, type CoverProfile } from '../../../theme/coverPalette.ts';

/** 书脊与封底共用的印刷配色，均为 ARGB 整数 */
export interface PrintColors {
  readonly ground: number;
  /** 题名与曲目的文字颜色 */
  readonly ink: number;
  /** 书脊上艺人的文字颜色 */
  readonly byline: number;
  /** 强调色，用于书脊上题名与艺人之间的细线、题名末尾的期数，以及封底的分隔线 */
  readonly accent: number;
}

/** 没有封面配色时采用的中性暗纸白字 */
export const NEUTRAL_PRINT: PrintColors = {
  ground: Hct.from(0, 0, 18).toInt(),
  ink: Hct.from(0, 0, 100).toInt(),
  byline: Hct.from(0, 0, 70).toInt(),
  accent: Hct.from(0, 0, 34).toInt(),
};

/**
 * 由封面颜色生成印刷配色，使书脊、封面与碟面的纸张观感一致
 *
 * - 色相与彩度取自封面的强调色，彩度只受色域限制
 * - 底色明度取决于封面的平均明度：62 及以上采用浅底；不足 35 采用暗底，彩度不超过 40；其余沿用强调色的明度，限制在 30 到 55
 * - 文字颜色取近白与近黑中与底色对比度较高的一个
 * - 艺人的文字颜色与强调色色相相同，与底色的对比度为 3
 * - 强调色与底色的对比度不足 2 时，细线改用艺人的文字颜色
 */
export function printColors(profile: CoverProfile): PrintColors {
  const accent = profile.accent ?? MONOCHROME_TONE;
  const mean = profile.lightness?.mean ?? 50;
  const [tone, chroma] =
    mean >= 62
      ? [90, accent.chroma]
      : mean < 35
        ? [16, Math.min(accent.chroma, 40)]
        : [Math.min(55, Math.max(30, accent.tone)), accent.chroma];
  const ground = Hct.from(accent.hue, chroma, tone);
  const white = Hct.from(accent.hue, 6, 97);
  const black = Hct.from(accent.hue, 8, 10);
  const ink =
    Contrast.ratioOfTones(ground.tone, white.tone) >= Contrast.ratioOfTones(ground.tone, black.tone)
      ? white
      : black;
  let bylineTone =
    ink === white ? Contrast.lighter(ground.tone, 3) : Contrast.darker(ground.tone, 3);
  // 底色过亮或过暗、无法达到对比度 3 时，采用文字颜色的明度
  if (bylineTone < 0) bylineTone = ink.tone;
  const byline = Hct.from(accent.hue, Math.min(accent.chroma, 20), bylineTone).toInt();
  return {
    ground: ground.toInt(),
    ink: ink.toInt(),
    byline,
    accent: Contrast.ratioOfTones(ground.tone, accent.tone) >= 2 ? accent.argb : byline,
  };
}
