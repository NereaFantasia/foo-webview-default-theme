import { describe, expect, it } from 'vitest';
import {
  FADE_PX,
  MARQUEE_LEFT_FADE,
  MARQUEE_SPEED,
  conveyorCycle,
  marqueeSpeedFor,
} from '../../../src/kit/marquee.ts';
import { DURATION_MS } from '../../../src/motion/timing.ts';

describe('marqueeSpeedFor', () => {
  it('按字号等比加快，播放栏那一档的字号不变速，更小的字不放慢', () => {
    expect(marqueeSpeedFor(13)).toBe(MARQUEE_SPEED);
    expect(marqueeSpeedFor(12)).toBe(MARQUEE_SPEED);
    expect(marqueeSpeedFor(26)).toBe(2 * MARQUEE_SPEED);
    expect(marqueeSpeedFor(28)).toBeCloseTo((MARQUEE_SPEED * 28) / 13, 6);
  });
});

describe('conveyorCycle', () => {
  it('一圈的比例或整行宽不是正数时不滚', () => {
    expect(conveyorCycle(0, 300)).toBeNull();
    expect(conveyorCycle(-0.5, 300)).toBeNull();
    expect(conveyorCycle(Number.NaN, 300)).toBeNull();
    expect(conveyorCycle(0.5, 0)).toBeNull();
    expect(conveyorCycle(0.5, Number.NaN)).toBeNull();
  });

  it('匀速左移一圈：位移是整行宽的百分比，结尾第二份落在第一份原来的位置', () => {
    const cycle = conveyorCycle(0.5, 600, 60);
    if (!cycle) throw new Error('应当滚动');
    expect(cycle.duration).toBe(5000);
    expect(cycle.text).toEqual([
      { offset: 0, transform: 'translateX(0)' },
      { offset: 1, transform: 'translateX(-50%)' },
    ]);
  });

  it('时长只看一圈的像素长度与速度，不给速度用播放栏那一档', () => {
    const cycle = conveyorCycle(0.4, 180);
    expect(cycle?.duration).toBeCloseTo(((0.4 * 180) / MARQUEE_SPEED) * 1000, 6);
  });

  it('左缘渐隐只在移动期间：开头渐入、结尾渐出，两头是 0，与静止时只淡右缘的遮罩一致', () => {
    const cycle = conveyorCycle(0.5, 1200, 60);
    if (!cycle) throw new Error('应当滚动');
    const ramp = DURATION_MS.normal / cycle.duration;
    expect(cycle.mask.map((frame) => [frame.offset, frame[MARQUEE_LEFT_FADE]])).toEqual([
      [0, '0px'],
      [ramp, `${FADE_PX}px`],
      [1 - ramp, `${FADE_PX}px`],
      [1, '0px'],
    ]);
  });

  it('一圈很短时渐入渐出各占一半，不重叠', () => {
    const cycle = conveyorCycle(0.5, 4, 36);
    if (!cycle) throw new Error('应当滚动');
    const offsets = cycle.mask.map((frame) => frame.offset ?? 0);
    expect(offsets).toEqual([0, 0.5, 0.5, 1]);
  });
});
