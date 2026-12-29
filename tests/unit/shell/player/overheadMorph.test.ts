// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startMorph, type MorphParts } from '../../../../src/shell/player/overheadMorph.ts';
import { pressBar } from '../../../../src/shell/player/overheadSprings.ts';

// jsdom 不排版，也没有 Web Animations：尺寸写在行内样式上，动画由用例决定何时播完
let finish: () => void;
let progress: number;
/** 各段动画动到的属性 */
let touched: Set<string>;
let parts: MorphParts;

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(() => {
  touched = new Set();
  progress = 0;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal('CSSTransition', class {});
  Object.assign(Element.prototype, {
    getAnimations: () => [],
    animate(frames: Keyframe[]) {
      for (const frame of frames) for (const name of Object.keys(frame)) touched.add(name);
      return { finished, cancel() {}, effect: { getComputedTiming: () => ({ progress }) } };
    },
  });
  document.body.innerHTML = `
    <div id="bar"><div id="shell"></div><div id="content"><div id="layers">
      <div id="strip" style="width: 400px; height: 36px"></div>
      <div id="card" style="width: 500px; height: 170px"></div>
    </div></div></div>`;
  find('#bar').getBoundingClientRect = () =>
    ({ left: 100, top: 16, width: 400, height: 36 }) as DOMRect;
  parts = {
    bar: find('#bar'),
    shell: find('#shell'),
    content: find('#content'),
    layers: find('#layers'),
    strip: find('#strip'),
    card: find('#card'),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ['getAnimations', 'animate']) Reflect.deleteProperty(Element.prototype, name);
  document.body.innerHTML = '';
});

it('收起只动平移与缩放，主线程忙着换页时也走得完；停稳后撤掉临时的图层', async () => {
  const morph = startMorph(parts, false, null);
  touched.delete('backgroundColor');
  touched.delete('offset');
  expect([...touched].sort()).toEqual(['scale', 'translate']);
  expect(find('[data-morph]')).not.toBeNull();
  expect(find('#shell').style.visibility).toBe('hidden');
  expect(find('#content').style.height).toBe('170px');
  finish();
  await vi.waitFor(() => expect(find('[data-morph]')).toBeNull());
  expect(find('#shell').getAttribute('style')).toBeFalsy();
  expect(find('#content').getAttribute('style')).toBeFalsy();
  expect(morph.stop()).toBeNull();
});

it('中途折返：交出此刻的大小，下一次从那里接着走', () => {
  const morph = startMorph(parts, false, null);
  progress = 0.5;
  expect(morph.stop()).toEqual({ width: 450, height: 103 });
  expect(find('[data-morph]')).toBeNull();
});

it('收起时长条由放大缩回原大，播完才给键建图层；展开时不动它', async () => {
  const layer = () => find('#strip').style.getPropertyValue('--press-layer');
  startMorph(parts, true, null).stop();
  expect(layer()).toBe('');
  let settle = () => {};
  const finished = new Promise<void>((resolve) => {
    settle = resolve;
  });
  Object.assign(find('#strip'), { getAnimations: () => [{ finished }] });
  startMorph(parts, false, null);
  expect(layer()).toBe('auto');
  settle();
  await vi.waitFor(() => expect(layer()).toBe(''));
});

it('右键按下的弹回冲过原大，关键帧里没有大于 1 的缩放', () => {
  const animate = vi.fn();
  pressBar(Object.assign(find('#content'), { animate }));
  const [frames, { easing }] = animate.mock.calls[0] ?? [];
  expect(frames).toEqual([{ transform: 'scale(0)' }, { transform: 'scale(1)' }]);
  expect(Math.max(...easing.slice('linear('.length, -1).split(',').map(Number))).toBeGreaterThan(1);
});
