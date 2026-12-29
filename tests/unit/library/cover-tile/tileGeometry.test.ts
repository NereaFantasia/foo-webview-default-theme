import { describe, expect, it } from 'vitest';
import { GRID_METRICS } from '../../../../src/library/album-wall/albumGridLayout.ts';
import {
  flatHeight,
  flatPlace,
  gridRowHeight,
  layoutRow,
  STANDARD_TILE_METRICS,
  tailShift,
  tilesPerRow,
} from '../../../../src/library/cover-tile/tileGeometry.ts';

describe('列数', () => {
  it('取边长最接近目标的列数：间距只在块与块之间', () => {
    expect(tilesPerRow(160 * 3 + 12 * 2, 160, 12)).toBe(3);
    expect(tilesPerRow(172 * 2.5 - 12, 160, 12)).toBe(3);
    expect(tilesPerRow(172 * 2.5 - 13, 160, 12)).toBe(2);
    expect(tilesPerRow(100, 160, 12)).toBe(1);
  });

  it('还没量出宽度时按一块', () => {
    expect(tilesPerRow(0, 160, 12)).toBe(1);
    expect(layoutRow(0, 160, { gap: 12 })).toEqual({
      perRow: 1,
      tileSize: 160,
      spacing: 12,
    });
  });

  it('任何宽度下都铺满整行：首末两块贴着左右边缘，边长是整数，间距只多出不足 2 像素', () => {
    for (const { gap } of Object.values(GRID_METRICS)) {
      for (let width = 432; width <= 2400; width += 1) {
        const { perRow, tileSize, spacing } = layoutRow(width, 160, { gap });
        expect(Number.isInteger(tileSize)).toBe(true);
        expect(spacing).toBeGreaterThanOrEqual(gap);
        expect(spacing).toBeLessThan(gap + 2);
        expect(perRow * tileSize + (perRow - 1) * spacing).toBeCloseTo(width);
      }
    }
  });

  it('边长在目标上下浮动，宽窗口里浮动更小', () => {
    const sizes = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, at) => layoutRow(from + at, 160, { gap: 16 })).map(
        (row) => row.tileSize,
      );
    const all = sizes(432, 2400);
    expect([Math.min(...all), Math.max(...all)]).toEqual([133, 189]);
    const wide = sizes(1000, 2400);
    expect([Math.min(...wide), Math.max(...wide)]).toEqual([147, 174]);
  });

  it('行高是边长加行间距，有字档再加两行字', () => {
    expect(gridRowHeight(160, GRID_METRICS.grid)).toBe(160 + 36 + 16);
    expect(gridRowHeight(160, GRID_METRICS.gridNoText)).toBe(160 + 12);
  });
});

describe('平铺网格', () => {
  const row = layoutRow(864, 160, STANDARD_TILE_METRICS);

  it('第 n 块的位置按行优先排，横坐标取整、与墙同一个算式', () => {
    expect(row.perRow).toBe(5);
    const second = flatPlace(1, row, 208);
    expect(second.column).toBe(1);
    expect(second.x).toBe(Math.round(160 + row.spacing));
    expect(second.y).toBe(0);
    const sixth = flatPlace(5, row, 208);
    expect(sixth).toEqual({ column: 0, x: 0, y: 208 });
  });

  it('末行不满时整行右移空位的一半，满行与其余行不动；不足一行时同样居中', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((index) => tailShift(index, 8, 5))).toEqual([
      0, 0, 0, 0, 0, 1, 1, 1,
    ]);
    expect([0, 1, 2].map((index) => tailShift(index, 3, 6))).toEqual([1.5, 1.5, 1.5]);
    expect([0, 4, 9].map((index) => tailShift(index, 10, 5))).toEqual([0, 0, 0]);
    expect(flatPlace(5, row, 208, 1).column).toBe(1);
  });

  it('总高：行间距只在行与行之间，没有条目时为 0', () => {
    expect(flatHeight(0, 5, 208, 12)).toBe(0);
    expect(flatHeight(5, 5, 208, 12)).toBe(196);
    expect(flatHeight(6, 5, 208, 12)).toBe(2 * 208 - 12);
  });

  it('标准档与封面墙默认档同值', () => {
    expect(STANDARD_TILE_METRICS).toEqual({ gap: 16, textHeight: 36, lineHeight: 16 });
    expect(GRID_METRICS.grid).toEqual({ ...STANDARD_TILE_METRICS, headerHeight: 32 });
  });
});
