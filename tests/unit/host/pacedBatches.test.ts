import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pacedBatches } from '../../../src/host/pacedBatches.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const ITEMS = Array.from({ length: 2000 }, (_, at) => at);

/** 每条占宿主主线程 `cost` 毫秒的宿主；答各批的条数、起止时刻与总历时 */
async function runWith(cost: number, items = ITEMS) {
  const calls: { size: number; from: number; to: number }[] = [];
  const seen: number[] = [];
  const began = performance.now();
  const work = pacedBatches(items, async (batch) => {
    const from = performance.now();
    await new Promise((resolve) => setTimeout(resolve, batch.length * cost));
    calls.push({ size: batch.length, from, to: performance.now() });
    seen.push(...batch);
    return true;
  });
  await vi.runAllTimersAsync();
  expect(await work).toBe(true);
  expect(seen).toEqual(items);
  return { calls, total: performance.now() - began };
}

it.each([
  { disk: '本机盘', cost: 0.4 },
  { disk: '网络盘', cost: 6 },
  { disk: '很慢的网络盘', cost: 25 },
])(
  '$disk 每条 $cost 毫秒：量出耗时后每批不超过 50 毫秒，主线程至少空出一半时间',
  async ({ cost }) => {
    const { calls, total } = await runWith(cost);
    const busy = calls.reduce((sum, call) => sum + call.to - call.from, 0);
    expect(Math.max(...calls.slice(1).map((call) => call.to - call.from))).toBeLessThanOrEqual(50);
    expect(calls[0]!.to - calls[0]!.from).toBeLessThanOrEqual(250);
    expect(busy / total).toBeLessThan(0.55);
  },
);

it('答假时停下，不再发后面的批次；空清单一次也不发', async () => {
  let calls = 0;
  const work = pacedBatches(ITEMS, () => {
    calls += 1;
    return Promise.resolve(calls < 2);
  });
  await vi.runAllTimersAsync();
  expect(await work).toBe(false);
  expect(calls).toBe(2);
  expect(await pacedBatches([], () => Promise.reject(new Error('不该调用')))).toBe(true);
});
