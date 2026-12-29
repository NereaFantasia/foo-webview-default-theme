import { argbFromHex, Hct } from '@material/material-color-utilities';
import { describe, expect, it } from 'vitest';
import type { CoverTone } from '../../../src/theme/coverPalette.ts';
import { playerTintVars, tintPalette } from '../../../src/theme/playerTint.ts';

function toneOf(hue: number, chroma: number): CoverTone {
  const color = Hct.from(hue, chroma, 50);
  return { hue, chroma, tone: 50, argb: color.toInt() };
}

function luminance(hex: string): number {
  const argb = argbFromHex(hex);
  const channel = (shift: number) => {
    const value = ((argb >> shift) & 0xff) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function contrast(first: string, second: string): number {
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (high! + 0.05) / (low! + 0.05);
}

const HUES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

describe('playerTintVars：有色相', () => {
  for (const scheme of ['dark', 'light'] as const) {
    it(`${scheme}档：任何色相与彩度下，文字在胶囊面与显示屏底上都不低于 4.5`, () => {
      for (const hue of HUES) {
        for (const chroma of [20, 40, 70]) {
          const palette = tintPalette(toneOf(hue, chroma), scheme);
          for (const background of [palette.surface, palette.nested, palette.free]) {
            for (const text of [palette.primary, palette.secondary, palette.muted]) {
              expect(
                contrast(text, background),
                `${hue}/${chroma} ${text} on ${background}`,
              ).toBeGreaterThanOrEqual(4.5);
            }
          }
        }
      }
    });
  }

  for (const scheme of ['dark', 'light'] as const) {
    it(`${scheme}档：嵌在胶囊里的显示屏比胶囊面更亮`, () => {
      for (const hue of HUES) {
        const palette = tintPalette(toneOf(hue, 40), scheme);
        expect(luminance(palette.nested), `${hue}`).toBeGreaterThan(luminance(palette.surface));
      }
    });
  }

  it('黄绿色相的面色彩度收窄，不发浊', () => {
    const palette = tintPalette(toneOf(100, 60), 'dark');
    expect(Hct.fromInt(argbFromHex(palette.surface)).chroma).toBeLessThanOrEqual(18);
  });

  it('胶囊底沿用主题根给的浓度，没给就是不透明', () => {
    const vars = playerTintVars(toneOf(250, 40), 'dark');
    expect(vars['--bg-capsule']).toContain('var(--capsule-body-percent, 100%)');
  });
});

describe('playerTintVars：没有色相', () => {
  it('强调色改用前景色，面与文字不覆盖', () => {
    const vars = playerTintVars(null, 'dark');
    expect(vars['--accent']).toBe('var(--text-primary)');
    expect(vars['--bg-capsule']).toBeUndefined();
    expect(vars['--text-primary']).toBeUndefined();
  });

  it('浅色档的未播轨道取前景色，深色档沿用原来的浅白', () => {
    expect(playerTintVars(null, 'light')['--player-rail']).toContain('var(--text-primary)');
    expect(playerTintVars(null, 'dark')['--player-rail']).toBeUndefined();
  });
});
