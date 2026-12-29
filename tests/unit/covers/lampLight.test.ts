import { describe, expect, it } from 'vitest';
import { lampLight } from '../../../src/covers/lampLight.ts';
import {
  MONOCHROME_TONE,
  type CoverProfile,
  type CoverTone,
} from '../../../src/theme/coverPalette.ts';

const tone = (hue: number, chroma: number): CoverTone => ({
  hue,
  chroma,
  tone: 50,
  argb: 0xff000000,
});
const RED = tone(30, 70);
const YELLOW = tone(100, 60);

function profile(accent: CoverTone | null): CoverProfile {
  return {
    accent,
    dominant: accent ?? MONOCHROME_TONE,
    secondary: [],
    gray: accent === null,
    pixelCount: 4096,
    lightness: { min: 0, max: 100, mean: 50 },
  };
}

interface Stop {
  readonly color: readonly number[];
  readonly alpha: number;
}

/** 渐变各取点的颜色与不透明度，由灯向外 */
function stops(css: string | null): Stop[] {
  return [...(css ?? '').matchAll(/color\(srgb (\S+) (\S+) (\S+) \/ (\S+)\)/g)].map((match) => ({
    color: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: Number(match[4]),
  }));
}
const SCHEMES = ['dark', 'light'] as const;

describe('灯光的取色与衰减', () => {
  it('颜色跟着封面的强调色', () => {
    for (const scheme of SCHEMES) {
      const [red, green, blue] = stops(lampLight(profile(RED), scheme))[0]!.color;
      expect(red).toBeGreaterThan(green!);
      expect(red).toBeGreaterThan(blue!);
    }
  });

  it('深色模式下黄色转向琥珀，不发橄榄绿；浅色模式保持黄色', () => {
    const share = (scheme: 'dark' | 'light') => {
      const [red, green] = stops(lampLight(profile(YELLOW), scheme))[0]!.color;
      return green! / red!;
    };
    expect(share('dark')).toBeLessThan(0.8);
    expect(share('light')).toBeGreaterThan(share('dark'));
  });

  it('黑白封面的光保持中性，没有可用像素时不画', () => {
    for (const scheme of SCHEMES)
      for (const { color } of stops(lampLight(profile(null), scheme)))
        expect(Math.max(...color) - Math.min(...color)).toBeLessThanOrEqual(0.02);
    expect(lampLight({ ...profile(null), pixelCount: 0, lightness: null }, 'dark')).toBeNull();
  });

  it('强调色相同，大片米白的封面透出的光比整张鲜艳的淡', () => {
    const white = { color: tone(90, 2), population: 90 };
    const pink = tone(30, 8);
    const red = { color: RED, population: 3 };
    const spread = (cover: CoverProfile) => {
      const [near] = stops(lampLight(cover, 'light'));
      return Math.max(...near!.color) - Math.min(...near!.color);
    };
    const vivid = spread({ ...profile(pink), palette: [red] });
    expect(spread({ ...profile(pink), palette: [white, red] })).toBeLessThan(vivid * 0.8);
    expect(spread(profile(pink))).toBeCloseTo(vivid);
  });

  it('离灯越远越淡，到边缘全透明，不留硬边', () => {
    for (const scheme of SCHEMES) {
      const alphas = stops(lampLight(profile(RED), scheme)).map((stop) => stop.alpha);
      expect(alphas.length).toBeGreaterThan(2);
      expect(alphas).toEqual([...alphas].sort((a, b) => b - a));
      expect(alphas.at(-1)).toBeLessThan(0.002);
    }
  });
});
