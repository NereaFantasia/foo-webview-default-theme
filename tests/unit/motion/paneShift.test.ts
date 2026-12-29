// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createPaneShift } from '../../../src/motion/paneShift.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

it('页头里起点在半格上的块：位移取整到设备像素，不带缩放，停稳时图标不跳一格', () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  const played = new Map<Element, Keyframe[]>();
  // jsdom 没有 Element.animate
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value(this: Element, frames: Keyframe[]) {
      played.set(this, frames);
      return { finished: new Promise(() => {}), cancel() {} };
    },
  });
  const root = document.createElement('div');
  root.innerHTML = `
    <div data-pane-frame></div>
    <div data-pane-anchor="page"><div><section><header>
      <div data-half><button>更多</button></div>
      <div data-whole><button>排序</button></div>
    </header></section></div></div>`;
  const place = (selector: string, left: number, width: number) => {
    const element = root.querySelector(selector);
    if (!element) throw new Error(`没有 ${selector}`);
    element.getBoundingClientRect = () => new DOMRect(left, 60, width, 32);
    return element;
  };
  place('[data-pane-frame]', 0, 1200);
  const half = place('[data-half]', 1000.3, 100);
  const whole = place('[data-whole]', 1040, 100);

  const shift = createPaneShift(root);
  shift.capture();
  // 左栏展开 260：主视图的左缘右移，靠右的两块几乎不动，要抵消页面带来的位移
  place('[data-pane-frame]', 260, 940);
  place('[data-half]', 1000.4, 100);
  shift.play();

  const start = (element: Element) => played.get(element)?.[0];
  const moved = Number.parseFloat(String(start(half)?.['translate']));
  expect(moved).toBeCloseTo(260, 0);
  expect(moved * 1.25).toBeCloseTo(Math.round(moved * 1.25), 6);
  expect(start(half)?.['scale']).toBe('1');
  expect(start(whole)).toEqual({ translate: '260px 0', scale: '0.9999 1' });
});
