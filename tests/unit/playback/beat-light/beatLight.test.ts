import { describe, expect, test } from 'vitest';
import {
  LIGHT_LAYERS,
  paintLayer,
  traceLight,
} from '../../../../src/playback/beat-light/beatLight.ts';

const WIDTH = 240;
const HEIGHT = 36;
const light = traceLight(WIDTH, HEIGHT, 1);

/** 一层里各处的光量按 `measure` 加权平均 */
function average(layer: number, measure: (x: number, y: number) => number): number {
  let sum = 0;
  let total = 0;
  light.layers[layer]?.forEach((value, at) => {
    total += value;
    sum += value * measure((at % light.width) + 0.5, Math.floor(at / light.width) + 0.5);
  });
  return sum / total;
}

describe('traceLight', () => {
  test('光不出胶囊', () => {
    const radius = HEIGHT / 2;
    for (const layer of light.layers) {
      const outside = layer.filter((_, at) => {
        const x = (at % light.width) + 0.5;
        const y = Math.floor(at / light.width) + 0.5;
        const center = Math.min(WIDTH - radius, Math.max(radius, x));
        return Math.hypot(x - center, y - radius) > radius;
      });
      expect(Math.max(...outside)).toBe(0);
    }
  });

  test('先从底边亮起，再一层比一层远地传到两端', () => {
    expect(light.layers).toHaveLength(LIGHT_LAYERS);
    expect(average(0, (_, y) => y)).toBeGreaterThan(HEIGHT * 0.6);
    const distances = [1, 2, 3].map((layer) => average(layer, (x) => Math.abs(x - WIDTH / 2)));
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(distances[2]).toBeGreaterThan(WIDTH / 4);
  });

  test('给了两侧圆角时按圆角矩形算：直角照到角上，圆角之外没有光', () => {
    const { layers } = traceLight(WIDTH, HEIGHT, 1, { left: 0, right: 12 });
    const at = (x: number, y: number) =>
      layers.reduce((sum, layer) => sum + (layer[y * WIDTH + x] ?? 0), 0);
    expect(at(0, HEIGHT - 1)).toBeGreaterThan(0);
    expect(at(WIDTH - 1, HEIGHT - 1)).toBe(0);
  });

  test('光量与清晰度无关', () => {
    const mean = (values: Float32Array | undefined) =>
      (values ?? new Float32Array()).reduce((sum, value) => sum + value, 0) / (values?.length ?? 1);
    const fine = traceLight(WIDTH, HEIGHT, 2);
    expect(mean(fine.layers[0]) / mean(light.layers[0])).toBeCloseTo(1, 1);
  });
});

test('paintLayer：没有光的地方全透明，浅色的一档更淡', () => {
  const colors = { base: [10, 20, 30], hot: [250, 250, 250] } as const;
  const dark = paintLayer(light, 0, { scheme: 'dark', ...colors });
  const pale = paintLayer(light, 0, { scheme: 'light', ...colors });
  expect(dark[3]).toBe(0);
  const alpha = (pixels: Uint8ClampedArray) =>
    pixels.reduce((most, value, at) => (at % 4 === 3 ? Math.max(most, value) : most), 0);
  expect(alpha(dark)).toBeGreaterThan(alpha(pale));
});
