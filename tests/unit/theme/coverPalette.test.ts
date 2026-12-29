import { argbFromRgb, Hct } from '@material/material-color-utilities';
import { expect, test } from 'vitest';
import { isCoverProfile, profileFromPixels } from '../../../src/theme/coverPalette.ts';

const solid = (r: number, g: number, b: number, count: number, alpha = 255) =>
  Array.from({ length: count }, () => [r, g, b, alpha]).flat();
const pixels = (...parts: number[][]) => new Uint8ClampedArray(parts.flat());

test('灰图保留主色与明度；透明图没有主色和明度', () => {
  const gray = profileFromPixels(pixels(solid(128, 128, 128, 100)));
  expect(gray.accent).toBeNull();
  expect(gray.dominant?.argb).toBe(argbFromRgb(128, 128, 128));
  expect(gray.gray).toBe(true);
  expect(gray.lightness?.mean).toBeCloseTo(Hct.fromInt(argbFromRgb(128, 128, 128)).tone);
  expect(isCoverProfile(gray)).toBe(true);
  const empty = profileFromPixels(pixels(solid(255, 0, 0, 100, 127)));
  expect(empty.pixelCount).toBe(0);
  expect(empty.dominant).toBeNull();
  expect(empty.lightness).toBeNull();
  expect(isCoverProfile(empty)).toBe(true);
});

test('白底或灰底上的小块彩色取作强调色，主色仍按面积而非 Score 排名', () => {
  for (const [r, g, b] of [
    [255, 255, 255],
    [128, 128, 128],
  ]) {
    const profile = profileFromPixels(pixels(solid(r, g, b, 98), solid(255, 0, 0, 2)));
    expect(profile.accent?.argb).toBe(argbFromRgb(255, 0, 0));
    expect(profile.gray).toBe(false);
    expect(profile.dominant?.argb).toBe(argbFromRgb(r, g, b));
  }
});

test('大片米白加少量彩色：近白不替灰绿凑面积，取真正鲜明的青色', () => {
  const profile = profileFromPixels(
    pixels(solid(244, 247, 236, 76), solid(158, 172, 146, 9), solid(70, 160, 160, 15)),
  );
  expect(profile.accent?.argb).toBe(argbFromRgb(70, 160, 160));
});

test('辅色来自不同色相候选，明度按原像素面积统计', () => {
  const profile = profileFromPixels(
    pixels(solid(255, 0, 0, 40), solid(0, 255, 0, 30), solid(0, 0, 255, 30)),
  );
  expect(profile.accent).not.toBeNull();
  expect(profile.secondary.length).toBeGreaterThan(0);
  const tones = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ].map(([r, g, b]) => Hct.fromInt(argbFromRgb(r, g, b)).tone);
  expect(profile.lightness?.mean).toBeCloseTo(tones[0] * 0.4 + tones[1] * 0.3 + tones[2] * 0.3);
  for (const color of profile.secondary) {
    const delta = Math.abs(color.hue - (profile.accent?.hue ?? 0));
    expect(Math.min(delta, 360 - delta)).toBeGreaterThanOrEqual(15);
  }
  expect(isCoverProfile(profile)).toBe(true);
});

test('不完整、非有限数值和不合法统计不能作为档案', () => {
  const profile = profileFromPixels(pixels(solid(255, 0, 0, 10)));
  expect(isCoverProfile(null)).toBe(false);
  expect(isCoverProfile({ hue: 20, chroma: 40 })).toBe(false);
  expect(isCoverProfile({ ...profile, pixelCount: -1 })).toBe(false);
  expect(isCoverProfile({ ...profile, lightness: { min: 0, max: 100, mean: NaN } })).toBe(false);
  expect(isCoverProfile({ ...profile, accent: { ...profile.accent, chroma: Infinity } })).toBe(
    false,
  );
});

test('背景色保留面积，透明像素不计入；旧档案仍可读取', () => {
  const profile = profileFromPixels(
    pixels(solid(128, 128, 128, 95), solid(255, 0, 0, 5), solid(0, 0, 255, 20, 0)),
  );
  expect(profile.palette?.map(({ population }) => population)).toEqual([95, 5]);
  expect(profile.palette?.[0].color.argb).toBe(argbFromRgb(128, 128, 128));
  const { palette, ...legacy } = profile;
  expect(isCoverProfile(legacy)).toBe(true);
  expect(isCoverProfile(profile)).toBe(true);
  const color = palette?.[0].color;
  for (const population of [-1, 0, 1.5, 101, Infinity]) {
    expect(isCoverProfile({ ...profile, palette: [{ color, population }] })).toBe(false);
  }
  expect(
    isCoverProfile({
      ...profile,
      palette: [
        { color, population: 60 },
        { color, population: 60 },
      ],
    }),
  ).toBe(false);
  expect(isCoverProfile({ ...profile, palette: [{ color: null, population: 1 }] })).toBe(false);
  expect(
    isCoverProfile({
      ...profile,
      palette: Array.from({ length: 17 }, () => ({ color, population: 1 })),
    }),
  ).toBe(false);
});

test('封面超过十六色时保留其余色块的面积，原色表仍只列面积最大的十六色', () => {
  const steps = Array.from({ length: 20 }, (_, index) => {
    const value = 12 * index;
    return solid(value, value, value, index + 1);
  });
  const profile = profileFromPixels(pixels(...steps, solid(255, 0, 0, 50, 0)));
  expect(isCoverProfile(profile)).toBe(true);
  expect(profile.palette).toHaveLength(16);
  expect(profile.palette?.at(-1)?.population).toBe(5);
  expect(profile.paletteTail?.map((one) => one.population)).toEqual([4, 3, 2, 1]);
  expect(profile.dominant).toEqual(profile.palette?.[0].color);
  expect(profile.accent).toBeNull();
});

test('两份色表共用像素总数上限，缺少主表或小色块损坏时拒收', () => {
  const profile = profileFromPixels(pixels(solid(128, 128, 128, 100)));
  const { palette: original, ...legacy } = profile;
  const color = original?.[0].color;
  const palette = Array.from({ length: 16 }, () => ({ color, population: 5 }));
  const tail = [{ color, population: 20 }];
  expect(isCoverProfile({ ...profile, palette, paletteTail: tail })).toBe(true);
  expect(isCoverProfile({ ...legacy, paletteTail: tail })).toBe(false);
  expect(isCoverProfile({ ...profile, paletteTail: tail })).toBe(false);
  const oversized = Array.from({ length: 49 }, () => ({ color, population: 1 }));
  expect(isCoverProfile({ ...profile, pixelCount: 129, palette, paletteTail: oversized })).toBe(
    false,
  );
  for (const paletteTail of [null, [{ color, population: 21 }], [{ color: null, population: 1 }]]) {
    expect(isCoverProfile({ ...profile, palette, paletteTail })).toBe(false);
  }
});
