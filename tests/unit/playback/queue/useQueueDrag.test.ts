import { expect, it } from 'vitest';
import { SPLIT_HEAD_HEIGHT as HEAD } from '../../../../src/playback/queue/queueRowHeight.ts';
import { dropIndex, withoutHead } from '../../../../src/playback/queue/useQueueDrag.ts';

const ROW = 48;
const COUNT = 6;
/** 标题排在第 2 行之前，指针停在 `y` 行高处（`below` 为真时另加标题的高）时的落点 */
const at = (y: number, open: number | null = null, below = false) =>
  dropIndex(withoutHead(y * ROW + (below ? HEAD : 0), ROW, 2, open), ROW, COUNT, open);

it('标题前后的行按各自看到的位置算落点，停在标题上时落在它前面', () => {
  expect([0.2, 1.2, 1.8].map((y) => at(y))).toEqual([0, 1, 2]);
  expect([2.1, 2.7].map((y) => at(y))).toEqual([2, 2]);
  expect([2.2, 2.8, 5.9].map((y) => at(y, null, true))).toEqual([2, 3, 6]);
});

it('空位开在标题前面时标题跟着下移，指针停在空位里落点不变', () => {
  expect(at(1.5, 1)).toBe(1);
  expect(at(2.5, 2)).toBe(2);
  // 空位在第 2 行的位置，标题与它后面的行都下移一行
  expect(at(3.3, 2)).toBe(2);
  expect(at(3.8, 2, true)).toBe(3);
});
