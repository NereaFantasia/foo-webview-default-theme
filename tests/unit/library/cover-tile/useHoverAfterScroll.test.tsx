// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SCROLL_IDLE_MS } from '../../../../src/covers/fastScroll.ts';
import {
  useHoverAfterScroll,
  useSettledHover,
  type HoverAfterScroll,
} from '../../../../src/library/cover-tile/useHoverAfterScroll.ts';
import { trackKeyMenu } from '../../../../src/motion/keyMenu.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

let host: HTMLDivElement;
let root: Root;
let first: HoverAfterScroll;
let second: HoverAfterScroll;

function Tiles() {
  first = useHoverAfterScroll();
  second = useHoverAfterScroll();
  return null;
}

function Card() {
  const { hovered, hoverProps } = useSettledHover();
  return <div data-hovered={hovered || undefined} {...hoverProps} />;
}

const scroll = () => host.dispatchEvent(new Event('scroll'));

beforeEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Tiles />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it('没在滚动时当场出', () => {
  const show = vi.fn();
  first.enter(show);
  expect(show).toHaveBeenCalledTimes(1);
});

it('滚动中经过的图块不出，停下时只有指针还在的那一块出', () => {
  const passed = vi.fn();
  const rested = vi.fn();
  scroll();
  first.enter(passed);
  first.leave();
  second.enter(rested);
  expect(rested).not.toHaveBeenCalled();
  vi.advanceTimersByTime(SCROLL_IDLE_MS);
  expect(rested).toHaveBeenCalledTimes(1);
  expect(passed).not.toHaveBeenCalled();
});

it('等着的图块卸下后，停下时不再出', () => {
  const show = vi.fn();
  scroll();
  first.enter(show);
  act(() => root.render(null));
  vi.advanceTimersByTime(SCROLL_IDLE_MS);
  expect(show).not.toHaveBeenCalled();
});

it('从键打开的菜单收完、键弹回停稳之前，离开不收起、进入别的图块不出；之后按指针所在处定', async () => {
  let rest = () => {};
  const finished = new Promise<void>((resolve) => {
    rest = resolve;
  });
  const key = document.createElement('button');
  Object.assign(key, { getAnimations: () => [{ finished }] });
  const hide = vi.fn();
  const back = vi.fn();
  const other = vi.fn();

  const closed = trackKeyMenu(key);
  first.leave(hide);
  closed();
  first.enter(back);
  first.leave(hide);
  second.enter(other);
  await vi.advanceTimersByTimeAsync(0);
  expect(hide).not.toHaveBeenCalled();
  expect(other).not.toHaveBeenCalled();

  rest();
  await vi.advanceTimersByTimeAsync(0);
  expect(hide).toHaveBeenCalledTimes(1);
  expect(back).not.toHaveBeenCalled();
  expect(other).toHaveBeenCalledTimes(1);
  first.leave(hide);
  expect(hide).toHaveBeenCalledTimes(2);
});

it('卡片在滚动停下后才标成悬停，指针移开当场撤掉', () => {
  act(() => root.render(<Card />));
  const card = host.firstElementChild;
  // React 由 pointerover 与 pointerout 推出进入与离开
  const point = (type: string) =>
    act(() => {
      card?.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: document.body }));
    });
  act(() => {
    scroll();
  });
  point('pointerover');
  expect(card?.hasAttribute('data-hovered')).toBe(false);
  act(() => {
    vi.advanceTimersByTime(SCROLL_IDLE_MS);
  });
  expect(card?.hasAttribute('data-hovered')).toBe(true);
  point('pointerout');
  expect(card?.hasAttribute('data-hovered')).toBe(false);
});
