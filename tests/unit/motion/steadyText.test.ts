// @vitest-environment jsdom
import { globSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  holdFocusedLayer,
  holdPressLayers,
  playScale,
  STEADY_SCALE,
  steadyLegs,
  steadyScaleOf,
  toDevicePixel,
} from '../../../src/motion/steadyText.ts';

const layer = (element: HTMLElement) => element.style.getPropertyValue('--press-layer');

/** 等着下一帧的回调 */
let waiting: FrameRequestCallback[];
const nextFrame = async () => {
  await Promise.resolve();
  for (const callback of waiting.splice(0)) callback(0);
};

beforeEach(() => {
  waiting = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    waiting.push(callback),
  );
});
afterEach(() => vi.unstubAllGlobals());

it('进场动画播完才建图层；中途又起一段时以后一段为准，被取消的也会恢复', async () => {
  const element = document.createElement('div');
  let finish = () => {};
  const first = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let cancel = () => {};
  const second = new Promise<void>((_, reject) => {
    cancel = () => reject(new Error('取消'));
  });
  holdPressLayers(element, first);
  expect(layer(element)).toBe('auto');
  holdPressLayers(element, second);
  finish();
  await first;
  await nextFrame();
  await nextFrame();
  expect(layer(element)).toBe('auto');
  cancel();
  await second.catch(() => undefined);
  await nextFrame();
  await nextFrame();
  expect(layer(element)).toBe('');
});

it('动画结束的那一帧还不建图层，画过一帧停稳的样子才建：同一帧就建，第一个键留着半路画的字', async () => {
  const element = document.createElement('div');
  const done = Promise.resolve();
  holdPressLayers(element, done);
  await done;
  await nextFrame();
  expect(layer(element)).toBe('auto');
  await nextFrame();
  expect(layer(element)).toBe('');
});

it('动画期间拿到焦点的键不建图层，播完恢复；播完之后再拿到焦点的不受影响', async () => {
  const root = document.createElement('div');
  root.innerHTML = '<button></button><button></button>';
  const [first, second] = [...root.querySelectorAll('button')];
  let finish = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  holdFocusedLayer(root, done);
  first?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(first && layer(first)).toBe('auto');
  finish();
  await done;
  await nextFrame();
  await nextFrame();
  expect(first && layer(first)).toBe('');
  second?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(second && layer(second)).toBe('');
});

it('缩放冲过原大时，超出的值只出现在缓动里：关键帧里有大于 1 的缩放，图层按放大的尺寸画，停稳后发虚', () => {
  const animate = vi.fn();
  const element = Object.assign(document.createElement('div'), { animate });
  playScale(element, [0.95, 1.02, 1], { duration: 200, fill: 'forwards' });
  playScale(element, [1, 1.01, 1], { duration: 200 }, 'transform');
  expect(animate.mock.calls).toEqual([
    [
      [{ scale: '0' }, { scale: '1' }],
      { duration: 200, fill: 'forwards', easing: 'linear(0.95000,1.02000,1.00000)' },
    ],
    [
      [{ transform: 'scale(0)' }, { transform: 'scale(1)' }],
      { duration: 200, easing: 'linear(1.00000,1.01000,1.00000)' },
    ],
  ]);
});

it('样式表里的滑入动画两端都带 `--steady-scale`，取值与 `STEADY_SCALE` 相同', () => {
  const global = readFileSync('src/styles/global.css', 'utf8');
  expect(Number(/--steady-scale: ([\d.]+)/.exec(global)?.[1])).toBe(STEADY_SCALE);
  // 封面的背景光里没有字与图标
  const files = globSync('src/**/*.css').filter((file) => !file.includes('CoverGlow'));
  const slides = files.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/@keyframes ([\w-]+) \{\n([\s\S]*?)\n\}/g)]
      .map(([, name = '', body = '']) => ({ name: `${file} ${name}`, body }))
      .filter(({ body }) => /from \{[^}]*translate/.test(body)),
  );
  expect(slides.length).toBeGreaterThan(0);
  const loose = slides.filter(
    ({ body }) => (body.match(/var\(--steady-scale\)/g) ?? []).length < 2,
  );
  expect(loose.map(({ name }) => name)).toEqual([]);
});

it('只有带常驻图层的块才带缩放平移：信息块带了缩放，里面的图标停稳时会跳一格', () => {
  const block = (html: string) => {
    const element = document.createElement('div');
    element.innerHTML = html;
    return element;
  };
  expect(steadyScaleOf(block('<button>播放</button>'))).toBe('0.9999 1');
  expect(steadyScaleOf(block('<span><svg></svg>国际流行</span>'))).toBe('1');
  expect(steadyScaleOf(block('<button data-press="off"><svg></svg>国际流行</button>'))).toBe('1');
});

it('起点落在半个设备像素上的块不带缩放：带了会先舍去小数，停稳后图标跳一格', () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  const at = (left: number, top: number) => {
    const element = document.createElement('button');
    element.getBoundingClientRect = () => new DOMRect(left, top, 100, 30);
    return element;
  };
  const legs = [
    { keyframes: [{ opacity: 0 }, { opacity: 1 }] },
    { keyframes: [{ transform: 'translateY(24px)' }, { transform: 'none' }] },
  ];
  // 125% 下 260 是 325 个设备像素，242 是 302.5 个
  expect(steadyScaleOf(at(260, 60))).toBe('0.9999 1');
  expect(steadyScaleOf(at(242, 60))).toBe('1');
  expect(steadyScaleOf(at(260, 58))).toBe('1');
  expect(steadyLegs(at(242, 60), legs)).toEqual(legs);
  expect(steadyLegs(at(260, 60), legs)).toEqual([
    legs[0],
    {
      keyframes: [
        { transform: 'translateY(24px)', scale: '0.9999 1' },
        { transform: 'none', scale: '0.9999 1' },
      ],
    },
  ]);
});

it('取整到设备像素：125% 缩放下宽 250 的一列落在半格上，挪到最近的整格', () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  expect(toDevicePixel(250) * 1.25).toBeCloseTo(313, 6);
  expect(toDevicePixel(248)).toBe(248);
});
