import { describe, expect, it } from 'vitest';
import type { TransitionCue } from '../../../../src/playback/song-transition/transitionCue.ts';
import {
  glowFrames,
  keyframesOf,
} from '../../../../src/playback/song-transition/transitionFrames.ts';
import { tealBrand } from '../../../../src/theme/brand.ts';

const CUE: TransitionCue = {
  opened: 1,
  length: 3,
  switchAt: 1.5,
  from: { duration: 200, leaveAt: 190 },
  to: { duration: 100, enterAt: 5 },
  ramps: { from: tealBrand, to: tealBrand },
  switchedAt: null,
};
const times = (from: number, to: number) =>
  Array.from({ length: 200 }, (_, i) => from + ((to - from) * i) / 199);
const shiftOf = ({ transform }: Keyframe) => Number(/-?[\d.]+/.exec(String(transform))?.[0]);

describe('glowFrames', () => {
  const light = (calm: boolean, part: string) => {
    const frame = glowFrames(CUE, calm)[part];
    if (!frame) throw new Error(`没有 ${part}`);
    return frame;
  };

  it('开始叠之前亮条从线外的左端扫到右端，越扫越快，回到左端时看不见；开始叠之后不扫', () => {
    const sweep = light(false, 'sweep');
    const shine = light(false, 'sweepLight');
    const frames = times(-10, -0.01).map((time) => ({
      time,
      place: shiftOf(sweep(time)),
      glow: Number(shine(time).opacity),
    }));
    const returns = frames.filter(({ place }, at) => place < (frames[at - 1]?.place ?? -100) - 10);
    expect(returns.length).toBeGreaterThanOrEqual(2);
    for (const { glow } of returns) expect(glow).toBeLessThan(0.1);
    const ends = [-10, ...returns.map(({ time }) => time), 0];
    const spans = ends.slice(1).map((time, at) => time - (ends[at] ?? 0));
    expect(spans).toEqual([...spans].sort((a, b) => b - a));
    expect(Math.min(...frames.map(({ place }) => place))).toBeLessThan(-30);
    expect(Math.max(...frames.map(({ place }) => place))).toBeGreaterThan(95);
    expect(times(0, 5).every((time) => Number(shine(time).opacity) === 0)).toBe(true);
  });

  it('叠着时下一首的颜色从左端填满整条，叠完后收回到它的播放位置，高光一直在前沿上', () => {
    const line = light(false, 'lineTo');
    const shifts = times(0, 2.99).map((time) => shiftOf(line(time)));
    expect(shifts[0]).toBeCloseTo(-100, 0);
    expect(shifts.at(-1)).toBeCloseTo(0, 0);
    expect(shifts).toEqual([...shifts].sort((a, b) => a - b));
    // 换曲在叠到一半时，颜色正好填到线的正中
    expect(shiftOf(line(1.5))).toBeCloseTo(-50, 0);
    // 叠完后 1.2 秒播到第 6.2 秒，占全长的 6.2%
    expect(shiftOf(line(4.2))).toBeCloseTo(6.2 - 100, 0);

    const front = light(false, 'front');
    for (const time of times(0, 4.2))
      expect(shiftOf(front(time))).toBeCloseTo(shiftOf(line(time)) + 100, 2);
    for (const time of [1.5, 3.5]) expect(Number(light(false, 'frontLight')(time).opacity)).toBe(1);
  });

  it('开始叠之前底色退后；换曲时播放位置跳回开头，那一刻原来的一段看不见；叠完后还原', () => {
    const played = light(false, 'played');
    expect(Number(played(-10).opacity)).toBe(1);
    expect(Number(played(-5).opacity)).toBeLessThan(0.5);
    expect(Number(played(1.5).opacity)).toBe(0);
    expect(Number(played(4.2).opacity)).toBe(1);
  });

  it('减弱动效时没有亮条，底色不退后，光不沿着线移动', () => {
    const halo = light(true, 'haloTo');
    expect(new Set(times(0, 3).map((time) => shiftOf(halo(time))))).toEqual(new Set([0]));
    for (const part of ['sweepLight', 'frontLight'])
      expect(times(-10, 5).every((time) => Number(light(true, part)(time).opacity) === 0)).toBe(
        true,
      );
    expect(times(-10, -0.1).every((time) => light(true, 'played')(time).opacity === 1)).toBe(true);
  });

  it('停着不动的段落只留两头的关键帧，时间位置不变', () => {
    const frames = keyframesOf(CUE, light(false, 'thumb'));
    expect(frames[0]?.offset).toBe(0);
    expect(frames.at(-1)?.offset).toBe(1);
    // 整段 15 秒，叠着的 3 秒里滑块一直藏着
    const hidden = frames.filter(({ opacity }) => opacity === 0);
    expect(hidden.length).toBeLessThan(6);
    expect((hidden.at(-1)?.offset ?? 0) - (hidden[0]?.offset ?? 0)).toBeGreaterThan(0.15);
  });
});
