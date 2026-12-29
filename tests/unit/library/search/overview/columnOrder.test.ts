import { describe, expect, it } from 'vitest';
import { byColumns, trackColumns } from '../../../../../src/library/search/overview/columnOrder.ts';

const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

/** 按行排好后，每一列从上到下读到的内容 */
const columnsOf = (items: readonly number[], columns: number) =>
  Array.from({ length: columns }, (_, column) =>
    byColumns(items, columns).filter((_item, at) => at % columns === column),
  );

describe('概览里的曲目分列', () => {
  it('每一列从上到下是相邻的几首', () => {
    expect(columnsOf(numbers(8), 2)).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ]);
  });

  it('除不尽时一首不少，空位只留在末行', () => {
    expect(columnsOf(numbers(10), 4)).toEqual([
      [1, 2, 3],
      [4, 5, 6],
      [7, 8],
      [9, 10],
    ]);
    expect(columnsOf(numbers(5), 2)).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
  });

  it('列数随宽度增加；曲目少时少排几列', () => {
    expect([500, 640, 1080, 1500].map((width) => trackColumns(width, 40))).toEqual([1, 2, 3, 4]);
    expect(trackColumns(1500, 5)).toBe(2);
    expect(trackColumns(1500, 3)).toBe(1);
    expect(trackColumns(1500, 0)).toBe(1);
  });
});
