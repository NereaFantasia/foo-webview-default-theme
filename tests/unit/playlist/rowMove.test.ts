import { describe, expect, it } from 'vitest';
import type { PlaylistItem } from '../../../src/playlist/playlistView.ts';
import { planRowMove, positionAt } from '../../../src/playlist/rowMove.ts';

describe('planRowMove', () => {
  it('把一行挪到后面：落点之前的行不动，被挪的行排在落点上', () => {
    expect(planRowMove(5, [1], 4)).toEqual({ order: [0, 2, 3, 1, 4], start: 3 });
  });

  it('不连续的几行一起挪，行与行之间保持原有顺序', () => {
    expect(planRowMove(5, [0, 2], 5)).toEqual({ order: [1, 3, 4, 0, 2], start: 3 });
    expect(planRowMove(5, [3, 4], 0)).toEqual({ order: [3, 4, 0, 1, 2], start: 0 });
  });

  it('落在末尾：位置等于总行数', () => {
    expect(planRowMove(3, [0], 3)).toEqual({ order: [1, 2, 0], start: 2 });
  });

  it('挪完列表没有变化时不重排，落在自己上面或紧挨着自己的位置都一样', () => {
    expect(planRowMove(5, [2], 2)).toBeNull();
    expect(planRowMove(5, [2], 3)).toBeNull();
    expect(planRowMove(5, [1, 2], 2)).toBeNull();
  });

  it('参数不成立时不重排：没有行、行号乱序或重复或越界、位置越界', () => {
    expect(planRowMove(5, [], 2)).toBeNull();
    expect(planRowMove(5, [2, 1], 4)).toBeNull();
    expect(planRowMove(5, [1, 1], 4)).toBeNull();
    expect(planRowMove(5, [5], 0)).toBeNull();
    expect(planRowMove(5, [1], 6)).toBeNull();
    expect(planRowMove(5, [1], -1)).toBeNull();
  });
});

const row = (order: number): PlaylistItem => ({
  kind: 'row',
  key: `r${order}`,
  order,
  track: undefined,
});
const group = (start: number, pending = false): PlaylistItem => ({
  kind: 'group',
  key: `g1${start}`,
  level: 0,
  collapsed: false,
  data: { level: 1, key: `k${start}`, count: 3, start, runIndex: 0, row: undefined, pending },
});
const filler = (at: number): PlaylistItem => ({ kind: 'filler', key: `f${at}` });

describe('positionAt', () => {
  const items = [group(0), row(0), row(1), row(2), filler(4), group(3), row(3)];

  it('落在曲目行前面就是那一行的行号', () => {
    expect(positionAt(items, 2, 4)).toBe(1);
  });

  it('落在分组头前面就是组内第一行的行号，空位不占位置', () => {
    expect(positionAt(items, 0, 4)).toBe(0);
    expect(positionAt(items, 4, 4)).toBe(3);
    expect(positionAt(items, 5, 4)).toBe(3);
  });

  it('落在末尾是总行数，折起的最后一组之后也是', () => {
    expect(positionAt(items, items.length, 4)).toBe(4);
    expect(positionAt([group(0), group(3)], 2, 6)).toBe(6);
  });

  it('组的起止还在重取时位置不可信', () => {
    expect(positionAt([group(0, true), row(0)], 0, 1)).toBeNull();
  });
});
