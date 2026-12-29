import { expect, it } from 'vitest';
import { timeStep } from '../../../../src/library/song/spectrogramCanvas.ts';

it('时间刻度取整齐的间隔，不超过给定的段数；特别长的曲目也不会更密', () => {
  expect(timeStep(270, 5)).toBe(60);
  expect(timeStep(150, 5)).toBe(30);
  expect(timeStep(20, 5)).toBe(5);
  expect(timeStep(3000, 5)).toBe(600);
  expect(timeStep(100000, 5)).toBe(100000);
});
