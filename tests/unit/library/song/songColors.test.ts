import { describe, expect, it } from 'vitest';
import { colorNotations, distinctColors } from '../../../../src/library/song/SongColors.tsx';
import type { CoverProfile, CoverTone } from '../../../../src/theme/coverPalette.ts';

const tone = (argb: number, hue: number, chroma: number, light: number): CoverTone => ({
  argb,
  hue,
  chroma,
  tone: light,
});

const profile = (palette: CoverProfile['palette']): CoverProfile => ({
  accent: null,
  dominant: null,
  secondary: [],
  gray: false,
  pixelCount: 100,
  lightness: null,
  ...(palette ? { palette } : {}),
});

describe('封面取色', () => {
  it('接近的颜色并成一种，面积相加后重新排序', () => {
    const red = tone(0xffcc0000, 20, 60, 40);
    const blue = tone(0xff0000cc, 270, 60, 30);
    const colors = distinctColors(
      profile([
        { color: red, population: 40 },
        { color: blue, population: 30 },
        { color: tone(0xff0011bb, 268, 58, 32), population: 20 },
      ]),
    );
    expect(colors).toEqual([
      { tone: blue, share: 0.5 },
      { tone: red, share: 0.4 },
    ]);
  });

  it('早期保存的数据没有颜色表时不列', () => {
    expect(distinctColors(profile(undefined))).toEqual([]);
    expect(distinctColors(null)).toEqual([]);
  });

  it.each([
    [0xff1e90ff, '#1E90FF', '30, 144, 255', '210°, 100%, 56%'],
    [0xffff0080, '#FF0080', '255, 0, 128', '330°, 100%, 50%'],
    [0xff808080, '#808080', '128, 128, 128', '0°, 0%, 50%'],
    [0xff000000, '#000000', '0, 0, 0', '0°, 0%, 0%'],
  ])('%i 的三种写法', (argb, HEX, RGB, HSL) => {
    expect(colorNotations(argb)).toEqual({ HEX, RGB, HSL });
  });
});
