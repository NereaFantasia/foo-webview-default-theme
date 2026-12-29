import {
  blueFromArgb,
  Contrast,
  greenFromArgb,
  Hct,
  redFromArgb,
} from '@material/material-color-utilities';
import { describe, expect, it } from 'vitest';
import { printColors } from '../../../../../src/immersive/jewel-case/print/printColors.ts';
import type { CoverProfile, CoverTone } from '../../../../../src/theme/coverPalette.ts';

function tone(hue: number, chroma: number, lightness: number): CoverTone {
  const color = Hct.from(hue, chroma, lightness);
  return { hue: color.hue, chroma: color.chroma, tone: color.tone, argb: color.toInt() };
}

function profile(accent: CoverTone | null, mean: number): CoverProfile {
  return {
    accent,
    dominant: accent ?? tone(0, 0, mean),
    secondary: [],
    gray: accent === null,
    pixelCount: 4096,
    lightness: { min: 0, max: 100, mean },
  };
}

const hct = (argb: number) => Hct.fromInt(argb);

describe('printColors', () => {
  it('浅封面印浅底深字，暗封面印暗底浅字', () => {
    const light = printColors(profile(tone(200, 40, 60), 75));
    expect(hct(light.ground).tone).toBeCloseTo(90, 0);
    expect(hct(light.ink).tone).toBeLessThan(20);

    const dark = printColors(profile(tone(200, 40, 60), 20));
    expect(hct(dark.ground).tone).toBeCloseTo(16, 0);
    expect(hct(dark.ink).tone).toBeGreaterThan(90);
  });

  it('暗封面的底色彩度不超过 40，中间明度的封面底色明度限在 30 到 55', () => {
    expect(hct(printColors(profile(tone(25, 90, 50), 20)).ground).chroma).toBeLessThanOrEqual(40.5);
    expect(hct(printColors(profile(tone(25, 60, 80), 50)).ground).tone).toBeCloseTo(55, 0);
    expect(hct(printColors(profile(tone(25, 60, 15), 50)).ground).tone).toBeCloseTo(30, 0);
  });

  it('灰阶封面印无彩的纸', () => {
    const ground = printColors(profile(null, 50)).ground;
    expect(redFromArgb(ground)).toBe(greenFromArgb(ground));
    expect(greenFromArgb(ground)).toBe(blueFromArgb(ground));
  });

  it('题名与艺人和底色保持对比', () => {
    // 底色为中间明度时，近白与近黑的对比度都达不到 4.5，应取两者中较高的一个
    for (const mean of [10, 40, 50, 70, 95]) {
      for (const accent of [tone(30, 70, 40), tone(140, 30, 70), tone(280, 50, 20), null]) {
        const colors = printColors(profile(accent, mean));
        const ground = hct(colors.ground).tone;
        expect(Contrast.ratioOfTones(ground, hct(colors.ink).tone)).toBeGreaterThanOrEqual(4);
        expect(Contrast.ratioOfTones(ground, hct(colors.byline).tone)).toBeGreaterThanOrEqual(2.9);
      }
    }
  });

  it('强调色贴近底色时细线改用艺人的颜色', () => {
    const accent = tone(120, 50, 45);
    const close = printColors(profile(accent, 50));
    expect(close.accent).toBe(close.byline);

    const apart = printColors(profile(accent, 20));
    expect(apart.accent).toBe(accent.argb);
  });
});
