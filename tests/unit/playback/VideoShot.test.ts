import { describe, expect, it } from 'vitest';
import { shotAt } from '../../../src/playback/VideoShot.tsx';

const SHOTS = {
  sheets: ['https://i0.hdslb.com/a.jpg', 'https://i0.hdslb.com/b.jpg'],
  columns: 2,
  rows: 2,
  width: 160,
  height: 90,
  times: [0, 5, 10, 15, 20],
};

describe('shotAt', () => {
  it('取那一刻或之前最近的一格，格子从左到右、从上到下，排满一张换下一张', () => {
    expect(shotAt(SHOTS, 7)).toMatchObject({ sheet: SHOTS.sheets[0], column: 1, row: 0 });
    expect(shotAt(SHOTS, 10)).toMatchObject({ sheet: SHOTS.sheets[0], column: 0, row: 1 });
    expect(shotAt(SHOTS, 99)).toMatchObject({ sheet: SHOTS.sheets[1], column: 0, row: 0 });
  });

  it('早于第一格时取第一格', () => {
    expect(shotAt({ ...SHOTS, times: [3, 8] }, 1)).toMatchObject({ column: 0, row: 0 });
  });
});
