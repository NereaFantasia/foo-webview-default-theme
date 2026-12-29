import { expect, it } from 'vitest';
import { RAIL_GAP, railLayout } from '../../../../src/library/home/homeRail.ts';
import { sectionShape } from '../../../../src/library/home/RailSection.tsx';

it.each([360, 520, 651, 900, 1250, 1700])('行宽 %i 放不下时正好露出半张', (width) => {
  const layout = railLayout(width, 20, sectionShape(width, 20), RAIL_GAP);
  expect(layout.paged).toBe(true);
  const left = width - layout.count * (layout.width + RAIL_GAP);
  expect(left / layout.width).toBeCloseTo(0.5, 5);
});

it('放得下时不翻页，也不把图块撑大', () => {
  const layout = railLayout(1250, 5, sectionShape(1250, 5), RAIL_GAP);
  expect(layout.paged).toBe(false);
  expect(layout.width).toBeLessThanOrEqual(200);
});
