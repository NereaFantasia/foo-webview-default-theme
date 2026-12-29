import { describe, expect, it } from 'vitest';
import { oklchOf, rgbOf } from '../../../../../src/immersive/backdrop/glitter/oklch.ts';

/** 线性 RGB 换回 0xRRGGBB */
const hexOf = (color: readonly number[]): number =>
  color.reduce((sum, value) => {
    const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
    return sum * 256 + Math.round(255 * encoded);
  }, 0);

describe('OKLCh 换算', () => {
  it('三原色与白的数值与 CSS 的 oklch() 一致', () => {
    const known = [
      [0xffff0000, 0.628, 0.258, 29.2],
      [0xff00ff00, 0.866, 0.295, 142.5],
      [0xff0000ff, 0.452, 0.313, 264.1],
    ] as const;
    for (const [argb, lightness, chroma, hue] of known) {
      const shade = oklchOf(argb);
      expect(shade.lightness).toBeCloseTo(lightness, 2);
      expect(shade.chroma).toBeCloseTo(chroma, 2);
      expect(shade.hue).toBeCloseTo(hue, 0);
    }
    expect(oklchOf(0xffffffff).lightness).toBeCloseTo(1, 3);
    expect(oklchOf(0xffffffff).chroma).toBeLessThan(0.001);
  });

  it('换过去再换回来还是原来的颜色', () => {
    for (const rgb of [0x2b469e, 0xb49043, 0x8a75ac, 0x030214, 0x777777])
      expect(hexOf(rgbOf(oklchOf(0xff000000 + rgb)))).toBe(rgb);
  });

  it('超出 sRGB 时降低彩度，明度与色相不变', () => {
    const back = oklchOf(0xff000000 + hexOf(rgbOf({ lightness: 0.6, chroma: 0.4, hue: 200 })));
    expect(back.lightness).toBeCloseTo(0.6, 2);
    expect(Math.abs(back.hue - 200)).toBeLessThan(2);
    expect(back.chroma).toBeLessThan(0.2);
  });
});
