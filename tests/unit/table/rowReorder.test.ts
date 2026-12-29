import { describe, expect, it } from 'vitest';
import { dropBoundary, edgeSpeed } from '../../../src/table/useRowReorder.ts';

const slots = [
  { index: 2, top: 0, bottom: 40 },
  { index: 3, top: 40, bottom: 80 },
];

describe('dropBoundary', () => {
  it('指针在一条的上半落在它前面，下半落在它后面，线画在落点上', () => {
    expect(dropBoundary(slots, 10)).toEqual({ boundary: 2, line: 0 });
    expect(dropBoundary(slots, 30)).toEqual({ boundary: 3, line: 40 });
    expect(dropBoundary(slots, 50)).toEqual({ boundary: 3, line: 40 });
  });

  it('下半落在最后一条后面时，落点是它的显示位加一，线画在它的下沿', () => {
    expect(dropBoundary(slots, 70)).toEqual({ boundary: 4, line: 80 });
  });

  it('没有画出来的条时没有落点', () => {
    expect(dropBoundary([], 10)).toBeNull();
  });
});

describe('edgeSpeed', () => {
  // 可见区 100 到 500，感应带宽 56
  it('在感应带之外不滚', () => {
    expect(edgeSpeed(300, 100, 500)).toBe(0);
    expect(edgeSpeed(156, 100, 500)).toBe(0);
    expect(edgeSpeed(444, 100, 500)).toBe(0);
  });

  it('越靠近边缘越快：往下为正，往上为负', () => {
    const shallow = edgeSpeed(460, 100, 500);
    const deep = edgeSpeed(490, 100, 500);
    expect(shallow).toBeGreaterThan(0);
    expect(deep).toBeGreaterThan(shallow);
    expect(edgeSpeed(130, 100, 500)).toBeLessThan(0);
    expect(edgeSpeed(110, 100, 500)).toBeLessThan(edgeSpeed(130, 100, 500));
  });

  it('越过边缘按最高速，可见区很矮时感应带不超过一半', () => {
    expect(edgeSpeed(900, 100, 500)).toBe(1);
    expect(edgeSpeed(-50, 100, 500)).toBe(-1);
    expect(edgeSpeed(100, 100, 120)).toBeLessThan(0);
    expect(edgeSpeed(119, 100, 120)).toBeGreaterThan(0);
  });
});
