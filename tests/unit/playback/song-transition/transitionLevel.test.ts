import { describe, expect, it } from 'vitest';
import {
  balanceOf,
  gapOf,
  glide,
  levelOf,
  levelSpots,
  secondsOf,
} from '../../../../src/playback/song-transition/transitionLevel.ts';

const RATE = 100;
const tone = (seconds: number, level: number) =>
  Float32Array.from({ length: seconds * RATE }, (_, i) => (i % 2 ? level : -level));

it('响度只看有声音的部分，安静的前奏与结尾不影响', () => {
  const loud = levelOf(secondsOf([tone(8, 0.5), tone(8, 0.5)], RATE));
  const faded = new Float32Array(16 * RATE);
  faded.set(tone(8, 0.5), 4 * RATE);
  expect(levelOf(secondsOf([faded, faded], RATE))).toBeCloseTo(loud ?? NaN, 5);
  expect(levelOf(secondsOf([new Float32Array(800)], RATE))).toBeNull();
});

it('取样的几段都在曲内', () => {
  for (const duration of [30, 240])
    for (const { start, end } of levelSpots(duration)) {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(duration);
    }
});

describe('balanceOf', () => {
  it('下一首更响时调低进来，上一首不动', () => {
    expect(balanceOf(gapOf(-16, -10), 1, 60)).toEqual({ leaving: 0, entering: -6, settling: 12 });
  });

  it('下一首更轻时先调高到峰值允许的程度，其余由上一首压低', () => {
    const { leaving, entering } = balanceOf(gapOf(-10, -16), 10 ** (-2 / 20), 60);
    expect(entering).toBeCloseTo(2);
    expect(leaving).toBeCloseTo(-4);
  });

  it('差得很少或量不出时不调；恢复音量不超出下一首剩下的长度', () => {
    expect(gapOf(-10, -10.5)).toBe(0);
    expect(gapOf(null, -10)).toBe(0);
    expect(balanceOf(-10, 1, 5).settling).toBe(5);
  });
});

it('增益按 dB 匀速变化，到头正好是目标', () => {
  const samples = new Float32Array(101).fill(1);
  glide([samples], -6, 0, 0, 100);
  expect(samples[0]).toBeCloseTo(10 ** (-6 / 20));
  expect(samples[50]).toBeCloseTo(10 ** (-3 / 20));
  expect(samples[100]).toBe(1);

  const rest = new Float32Array(201).fill(1);
  glide([rest], 0, 6, 100);
  expect(rest[100]).toBe(1);
  expect(rest[200]).toBeCloseTo(10 ** (6 / 20), 1);
});
