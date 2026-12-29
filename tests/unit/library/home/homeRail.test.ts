import { describe, expect, it } from 'vitest';
import {
  RAIL_PEEK,
  railLayout,
  railPages,
  railStep,
  railTarget,
  type RailShape,
} from '../../../../src/library/home/homeRail.ts';

const COVER: RailShape = { min: 140, max: 220, per: 5 };
const GAP = 16;

describe('横排行的条目宽度', () => {
  it('宽度在上下限之间时每屏整张数不变，右边留出固定的露边', () => {
    for (const rowWidth of [824, 938, 1066, 1224]) {
      const { width, count, paged } = railLayout(rowWidth, 12, COVER, GAP);
      expect(count).toBe(5);
      expect(paged).toBe(true);
      expect(rowWidth - count * (width + GAP)).toBeCloseTo(RAIL_PEEK);
    }
    expect(railLayout(938, 12, COVER, GAP).width).toBeCloseTo(162.8);
  });

  it('到下限后减少张数，到上限后攒够一张才多露一张', () => {
    expect(railLayout(462, 12, COVER, GAP)).toMatchObject({ width: 140, count: 2 });
    expect(railLayout(700, 12, COVER, GAP)).toMatchObject({ width: 140, count: 4 });
    expect(railLayout(1300, 12, COVER, GAP)).toMatchObject({ width: 220, count: 5 });
    expect(railLayout(1460, 12, COVER, GAP)).toMatchObject({ width: 220, count: 6 });
  });

  it('行宽逐像素变大时宽度不变小，也不超出上下限', () => {
    const shapes: readonly (readonly [RailShape, number])[] = [
      [COVER, 12],
      [COVER, 3],
      [{ min: 300, max: 480, per: 2 }, 8],
      [{ min: 300, max: 480, per: 2 }, 2],
      [{ min: 280, max: 380, per: 3 }, 7],
      [{ min: 96, max: 140, per: 7 }, 14],
    ];
    for (const [shape, items] of shapes) {
      let previous = 0;
      for (let rowWidth = 320; rowWidth <= 2400; rowWidth += 1) {
        const { width } = railLayout(rowWidth, items, shape, GAP);
        expect(width).toBeGreaterThanOrEqual(previous - 1e-6);
        expect(width).toBeGreaterThanOrEqual(Math.min(shape.min, rowWidth) - 1e-6);
        expect(width).toBeLessThanOrEqual(shape.max + 1e-6);
        previous = width;
      }
    }
  });

  it('一屏放得下时不翻页、不留露边，宽度撑满到上限', () => {
    expect(railLayout(938, 5, COVER, GAP)).toMatchObject({ count: 5, paged: false });
    expect(5 * railLayout(938, 5, COVER, GAP).width + 4 * GAP).toBeCloseTo(938);
    expect(railLayout(1600, 3, COVER, GAP)).toMatchObject({ width: 220, count: 3, paged: false });
    expect(railLayout(300, 1, COVER, GAP)).toMatchObject({ width: 220, count: 1, paged: false });
  });

  it('行宽比下限还窄时条目不超出行宽', () => {
    expect(railLayout(100, 12, COVER, GAP).width).toBe(100);
    expect(railLayout(100, 1, COVER, GAP).width).toBe(100);
  });
});

describe('横排行的翻页', () => {
  // 一屏 3 张、共 13 张：滚到底要走 2550，前三页各走 786，最后一页不足一整页
  const step = railStep(railLayout(840, 13, { min: 246, max: 246, per: 1 }, GAP));
  const room = 13 * (246 + GAP) - GAP - 840;

  it('一页是一屏的整张数，不把露边算进去；按页数从头翻正好到底', () => {
    expect(step).toBe(3 * (246 + GAP));
    expect(railPages(room, step)).toBe(5);
    let left = 0;
    for (let page = 1; page < railPages(room, step); page += 1) {
      expect(left).toBeLessThan(room - 1);
      left = railTarget(left, room, step, 1);
    }
    expect(left).toBe(room);
    expect(railPages(0, step)).toBe(1);
  });

  it('从最后一页往回翻，每次退一页，不跳页', () => {
    const lefts = [room];
    while ((lefts.at(-1) ?? 0) > 0) lefts.push(railTarget(lefts.at(-1) ?? 0, room, step, -1));
    expect(lefts).toEqual([room, 3 * step, 2 * step, step, 0]);
  });

  it('停在两页之间时对齐最近的页边，不跳过还没看到的条目；位置差一两像素不算在两页之间', () => {
    expect(railTarget(step * 1.6, room, step, 1)).toBe(step * 2);
    expect(railTarget(step * 1.6, room, step, -1)).toBe(step);
    expect(railTarget(step - 1, room, step, 1)).toBe(step * 2);
    expect(railTarget(step + 1, room, step, -1)).toBe(0);
  });
});
