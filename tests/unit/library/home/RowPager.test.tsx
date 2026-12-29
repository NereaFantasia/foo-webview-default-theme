// @vitest-environment jsdom
import { FluentProvider } from '@fluentui/react-components';
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { RailPager } from '../../../../src/library/home/HomeRail.tsx';
import { RowPager } from '../../../../src/library/home/RowPager.tsx';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

function open(pager: Pick<RailPager, 'index' | 'total'>) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const page = vi.fn();
  const { index, total } = pager;
  act(() =>
    root.render(
      <Provider store={createStore()}>
        <FluentProvider>
          <RowPager pager={{ index, total, start: index === 1, end: index === total, page }} />
        </FluentProvider>
      </Provider>,
    ),
  );
  const [previous, next] = [...host.querySelectorAll('button')];
  if (!previous || !next) throw new Error('没有画出两个翻页键');
  /** 让位给标尺的是哪一侧 */
  const ruler = () =>
    [previous, next].map((key) => key.closest('[data-pager-ruler]') !== null).join();
  return { previous, next, page, ruler };
}

const send = (key: HTMLElement, type: string) =>
  act(() => void key.dispatchEvent(new MouseEvent(type, { bubbles: true })));

it('翻页时另一侧的键让位给标尺，停手片刻后换回来', () => {
  const { previous, next, page, ruler } = open({ index: 2, total: 4 });
  expect(ruler()).toBe('false,false');
  send(next, 'click');
  expect(page).toHaveBeenLastCalledWith(1);
  expect(ruler()).toBe('true,false');
  act(() => void vi.advanceTimersByTime(2000));
  expect(ruler()).toBe('false,false');
  send(previous, 'click');
  expect(page).toHaveBeenLastCalledWith(-1);
  expect(ruler()).toBe('false,true');
});

it('指针离开按着的键、或焦点移到让位的键上时，那枚键马上回来', () => {
  const { previous, next, ruler } = open({ index: 2, total: 4 });
  send(next, 'click');
  // React 由 pointerout 得出 pointerleave
  send(next, 'pointerout');
  expect(ruler()).toBe('false,false');
  send(next, 'click');
  act(() => previous.focus());
  expect(ruler()).toBe('false,false');
});

it('两头的键置灰、按了不翻，仍可聚焦', () => {
  const first = open({ index: 1, total: 4 });
  expect(first.previous.getAttribute('aria-disabled')).toBe('true');
  expect(first.previous.disabled).toBe(false);
  send(first.previous, 'click');
  expect(first.page).not.toHaveBeenCalled();
  const last = open({ index: 4, total: 4 });
  expect(last.next.getAttribute('aria-disabled')).toBe('true');
  send(last.next, 'click');
  expect(last.page).not.toHaveBeenCalled();
});

/** 指针移到 `key` 上，再滚一格滚轮 */
function wheel(key: HTMLElement, deltaY: number) {
  act(() => {
    const move = new MouseEvent('pointermove', { bubbles: true });
    Object.defineProperty(move, 'movementX', { value: 3 });
    key.dispatchEvent(move);
    key.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY }));
  });
}

it.each([
  ['向下翻', 100, 1],
  ['向上翻', -100, -1],
] as const)('滚轮%s时，指针所在的一侧仍是键，标尺在另一侧', (_, deltaY, direction) => {
  const left = open({ index: 2, total: 4 });
  wheel(left.previous, deltaY);
  expect(left.page).toHaveBeenLastCalledWith(direction);
  expect(left.ruler()).toBe('false,true');
  const right = open({ index: 2, total: 4 });
  wheel(right.next, deltaY);
  expect(right.page).toHaveBeenLastCalledWith(direction);
  expect(right.ruler()).toBe('true,false');
});
