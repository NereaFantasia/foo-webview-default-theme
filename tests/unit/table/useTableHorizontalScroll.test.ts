// @vitest-environment jsdom
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTableHorizontalScroll } from '../../../src/table/useTableHorizontalScroll.ts';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Table() {
  const root = useRef<HTMLDivElement>(null);
  const horizontal = useRef<HTMLDivElement>(null);
  useTableHorizontalScroll(root, horizontal);
  return createElement(
    'div',
    { ref: root, 'data-table': true },
    createElement('div', { ref: horizontal, 'data-bar': true }),
  );
}

/** jsdom 不排版：滚动范围与位置按浏览器的行为补上，位置取整到 125% 缩放下的设备像素 */
function mount() {
  const host = document.createElement('div');
  act(() => createRoot(host).render(createElement(Table)));
  const table = host.querySelector('[data-table]');
  const bar = host.querySelector('[data-bar]');
  if (!table || !bar) throw new Error('表格没有画出来');
  let left = 0;
  Object.defineProperties(bar, {
    scrollWidth: { value: 1000 },
    clientWidth: { value: 400 },
    scrollLeft: {
      get: () => left,
      set: (value: number) => {
        left = Math.round(Math.max(0, Math.min(600, value)) / 0.8) * 0.8;
      },
    },
  });
  const notch = () =>
    table.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 100, shiftKey: true, bubbles: true, cancelable: true }),
    );
  return { bar, notch };
}

it('按住 Shift 滚轮时滑行到位，连续两格的距离累加', () => {
  const { bar, notch } = mount();
  notch();
  notch();
  expect(bar.scrollLeft).toBe(0);
  vi.advanceTimersByTime(32);
  expect(bar.scrollLeft).toBeGreaterThan(0);
  expect(bar.scrollLeft).toBeLessThan(200);
  vi.advanceTimersByTime(600);
  expect(bar.scrollLeft).toBeCloseTo(200, 0);
});

it('滑行途中别处改了滚动位置，滑行停下', () => {
  const { bar, notch } = mount();
  notch();
  vi.advanceTimersByTime(32);
  bar.scrollLeft = 480;
  vi.advanceTimersByTime(600);
  expect(bar.scrollLeft).toBe(480);
});
