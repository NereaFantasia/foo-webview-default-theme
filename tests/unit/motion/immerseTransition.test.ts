import { describe, expect, it } from 'vitest';
import {
  IMMERSE_MS,
  immerseTransition,
  type ImmerseMotion,
} from '../../../src/motion/immerseTransition.ts';
import type { LayerMotion } from '../../../src/motion/pageTransition.ts';
import { REDUCED_MOTION_MS } from '../../../src/motion/timing.ts';

const TIMING = new Set(['offset', 'easing', 'composite']);

/** 一段动画改了哪些样式属性 */
const properties = (motion: LayerMotion): string[] => [
  ...new Set(motion.keyframes.flatMap((frame) => Object.keys(frame).filter((k) => !TIMING.has(k)))),
];

const all = ({ view, viewShade, window, windowShade, page }: ImmerseMotion): LayerMotion[] => [
  ...view,
  viewShade,
  ...window,
  windowShade,
  ...page,
];

function values(motions: readonly LayerMotion[], property: string): unknown[] {
  const found = motions.find((item) => properties(item).includes(property));
  if (!found) throw new Error(`没有改 ${property} 的动画`);
  return found.keyframes.map((frame) => frame[property]);
}

describe('immerseTransition', () => {
  it('离开时各段从进入的终点走回起点，而且更快', () => {
    const enter = immerseTransition(true, false);
    const leave = immerseTransition(false, false);
    for (const surface of ['view', 'window'] as const)
      for (const property of ['transform', 'filter']) {
        const there = values(enter[surface], property);
        const back = values(leave[surface], property);
        expect([back.at(0), back.at(-1)]).toEqual([there.at(-1), there.at(0)]);
      }
    expect(IMMERSE_MS.leave).toBeLessThan(IMMERSE_MS.enter);
  });

  it('变换与不透明度单独成段，模糊只分几级：混进不能合成的属性或逐帧变半径，每帧都要重划全窗的图层', () => {
    for (const entering of [true, false]) {
      const { view, viewShade, window, windowShade } = immerseTransition(entering, false);
      for (const motion of [...view, viewShade, ...window, windowShade]) {
        expect(properties(motion)).toHaveLength(1);
        if (!properties(motion).includes('filter')) continue;
        expect(motion.keyframes.length).toBeLessThanOrEqual(6);
        expect(motion.keyframes.every((frame) => frame.easing === 'step-end')).toBe(true);
      }
    }
  });

  it('各段同时结束；离场的视图停在终态，主窗口播完不留变换', () => {
    for (const reduced of [false, true]) {
      const enter = immerseTransition(true, reduced);
      const leave = immerseTransition(false, reduced);
      const ms = (motions: LayerMotion[]) => new Set(motions.map((item) => item.options.duration));
      expect(ms(all(enter))).toEqual(new Set([reduced ? REDUCED_MOTION_MS : IMMERSE_MS.enter]));
      expect(ms(all(leave))).toEqual(new Set([reduced ? REDUCED_MOTION_MS : IMMERSE_MS.leave]));
      expect(leave.view.every((item) => item.options.fill === 'forwards')).toBe(true);
      for (const motion of [...enter.view, ...enter.window, ...leave.window])
        expect(motion.options.fill).toBe('none');
    }
  });
});
