// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMenuGrowth } from '../../../src/motion/menuGrowth.ts';
import { createSurfaceTransition } from '../../../src/motion/surfaceTransition.ts';

// jsdom 不排版，也没有 Web Animations：矩形由用例给，动画记下首尾两帧后立即算播完
interface Played {
  readonly part: string;
  readonly from: Keyframe;
  readonly to: Keyframe;
  readonly ms: number;
  cancelled?: boolean;
}
let played: Played[];
/** 键的上级看得见；随悬停撤掉的键为假 */
let visible: boolean;

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

function place(element: Element, box: ReturnType<typeof rect>): void {
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => box });
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const last = (part: string) => played.filter((one) => one.part === part).at(-1);

beforeEach(() => {
  played = [];
  visible = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Object.assign(Element.prototype, {
    // 与浏览器一致：`display: contents` 的元素没有盒，一律答看不见
    checkVisibility(this: Element) {
      return visible && getComputedStyle(this).display !== 'contents';
    },
    getAnimations: () => [],
  });
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: function (this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
      const [from, to] = Array.isArray(frames) ? frames : [];
      const one = { part: this.getAttribute('data-part') ?? '', ms: Number(options.duration) };
      const entry: Played | null = from && to ? { ...one, from, to } : null;
      if (entry) played.push(entry);
      // 与浏览器一致：撤掉的动画换上一个不会完成的 `finished`
      const animation = {
        finished: Promise.resolve(),
        cancel: () => {
          if (entry) entry.cancelled = true;
          animation.finished = new Promise(() => {});
        },
      };
      return animation;
    },
  });
  document.body.innerHTML = `
    <button id="key"><svg data-part="glyph"></svg></button>
    <div id="menu" data-part="menu">
      <div data-menu-backplate data-part="plate"></div>
      <div data-menu-viewport data-part="view"><div data-menu-content data-part="text"></div></div>
    </div>`;
  place(find('#menu'), rect(100, 40, 200, 160));
  place(find('#key'), rect(260, 40, 32, 32));
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ['animate', 'checkVisibility', 'getAnimations'])
    Reflect.deleteProperty(Element.prototype, name);
  document.body.innerHTML = '';
});

it('从键长出来：底板由键的矩形走到铺满，关闭时原路缩回', async () => {
  const motion = createMenuGrowth(find('#menu'), () => find('#key'));
  await expect(motion.play(true, false)).resolves.toBe(true);
  const shape = played.find((one) => one.part === 'plate' && 'top' in one.to);
  // 离键近的两边是距离，另两边按键的 32 见方从菜单的尺寸里减
  const onKey = {
    top: '0px',
    right: '8px',
    bottom: 'calc(100% - 32px)',
    left: 'calc(100% - 40px)',
  };
  expect(shape?.from).toMatchObject(onKey);
  expect(shape?.to).toMatchObject({ top: '0px', right: '0px', bottom: '0px', left: '0px' });
  expect(last('text')?.to).toMatchObject({ opacity: 1, scale: '1' });

  await expect(motion.play(false, false)).resolves.toBe(true);
  expect(played.filter((one) => one.part === 'plate' && 'top' in one.to).at(-1)?.to).toMatchObject(
    onKey,
  );
  expect(last('text')?.to).toMatchObject({ opacity: 0 });
});

it('键包在不成盒的上级里时照常从键长出来', async () => {
  const wrapper = document.createElement('span');
  wrapper.style.display = 'contents';
  const key = find('#key');
  key.replaceWith(wrapper);
  wrapper.append(key);
  await createMenuGrowth(find('#menu'), () => key).play(true, false);
  expect(last('plate')).toBeDefined();
});

it('键与菜单共用一枚图形时，它从键上的位置走到菜单里、不淡出，其余内容淡入；收起时留在原处淡出，键上的那枚当场放开', async () => {
  find('#key').innerHTML = '<span data-menu-anchor data-part="mark"></span>';
  find('[data-menu-content]').innerHTML =
    '<div><span data-menu-anchor data-part="anchor"></span><i data-part="near"></i></div><p data-part="far"></p>';
  place(find('#key [data-menu-anchor]'), rect(262, 40, 28, 20));
  place(find('#menu [data-menu-anchor]'), rect(116, 52, 28, 20));
  Object.defineProperty(find('#menu [data-menu-anchor]'), 'offsetHeight', { value: 20 });
  place(find('[data-part="near"]'), rect(116, 80, 100, 16));
  place(find('[data-part="far"]'), rect(100, 120, 200, 32));
  const motion = createMenuGrowth(find('#menu'), () => find('#key'));
  await motion.play(true, false);
  expect(last('anchor')).toMatchObject({
    from: { translate: '146px -12px', scale: '1' },
    to: { translate: '0px 0px', scale: '1' },
  });
  expect(last('text')).toBeUndefined();
  expect(last('mark')?.to).toEqual({ opacity: 0 });
  for (const part of ['near', 'far'])
    expect(last(part)).toMatchObject({ from: { opacity: 0 }, to: { opacity: 1 } });

  await motion.play(false, false);
  // 走回键上再换成真键会跳：两层各自对齐像素
  expect(last('anchor')?.to).toEqual({ opacity: 0 });
  expect(last('mark')).toMatchObject({ to: { opacity: 0 }, cancelled: true });
  expect(last('far')?.to).toMatchObject({ opacity: 0 });
});

it('共用图形从键上起步时落在整个设备像素上，途中不被菜单里的格子裁剪', async () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  find('#key').innerHTML = '<span data-menu-anchor></span>';
  find('[data-menu-content]').innerHTML =
    '<div id="cell"><span data-menu-anchor data-part="anchor"></span></div>';
  place(find('#key [data-menu-anchor]'), rect(261.8, 28.3, 28, 20));
  place(find('#menu [data-menu-anchor]'), rect(261.6, 52, 28, 20));
  const motion = createMenuGrowth(find('#menu'), () => find('#key'));
  await motion.play(true, false);
  expect(find('#cell').style.overflow).toBe('');
  const start = String(last('anchor')?.from['translate']).split(' ').map(Number.parseFloat);
  expect(start).toHaveLength(2);
  for (const offset of start) expect(offset * 1.25).toBeCloseTo(Math.round(offset * 1.25), 6);
  const closing = motion.play(false, false);
  expect(find('#cell').style.overflow).toBe('visible');
  await closing;
});

it('从共用图形展开时，其余各项移开整数个设备像素：图层里的字按起点画好，停稳后不发虚', async () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  find('#key').innerHTML = '<span data-menu-anchor></span>';
  find('[data-menu-content]').innerHTML =
    '<span data-menu-anchor data-part="anchor"></span><div role="menuitem" data-part="row"></div>';
  await createMenuGrowth(find('#menu'), () => find('#key')).play(true, false);
  const [, y = 0] = String(last('row')?.from['translate']).split(' ').map(Number.parseFloat);
  expect(Math.abs(y)).toBeGreaterThan(0);
  expect(y * 1.25).toBeCloseTo(Math.round(y * 1.25), 6);
});

function wrapKey(): void {
  const shell = document.createElement('div');
  shell.dataset['keyShell'] = 'true';
  shell.dataset['part'] = 'shell';
  find('#key').replaceWith(shell);
  shell.innerHTML = '<button id="key"><svg></svg></button>';
  place(shell, rect(100, 40, 36, 36));
}

it('自成一块的键整颗展开成菜单：起点是外框的矩形，打开时外框藏起，收回后外框露出、不留下仿画的键', async () => {
  wrapKey();
  const motion = createMenuGrowth(find('#menu'), () => find('#key'));
  const opening = motion.play(true, false);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await Promise.resolve();
  expect(find('[data-menu-backplate]').childElementCount).toBe(1);
  await expect(opening).resolves.toBe(true);
  expect(played.find((one) => one.part === 'plate' && 'top' in one.to)?.from).toMatchObject({
    top: '0px',
    left: '0px',
    right: 'calc(100% - 36px)',
    bottom: 'calc(100% - 36px)',
  });
  expect(played.filter((one) => one.part === 'shell').map((one) => one.to)).toEqual([
    { opacity: 0 },
    { backdropFilter: 'none' },
  ]);
  await expect(motion.play(false, false)).resolves.toBe(true);
  // 余下的回弹由键自己走完，过冲不写进关键帧，见 `playScale`
  expect(last('shell')).toMatchObject({ from: { scale: '0' }, to: { scale: '1' } });
  motion.dispose();
  expect(find('[data-menu-backplate]').childElementCount).toBe(0);
  expect(find('#menu').getAttribute('style')).toBeFalsy();
});

it('键随悬停撤掉后收起：回到它打开时的位置，不缩到窗口左上角', async () => {
  wrapKey();
  const motion = createMenuGrowth(find('#menu'), () => find('#key'));
  await motion.play(true, false);
  visible = false;
  place(find('[data-key-shell]'), rect(0, 0, 0, 0));
  await motion.play(false, false);
  expect(played.filter((one) => one.part === 'plate' && 'top' in one.to).at(-1)?.to).toMatchObject({
    top: '0px',
    left: '0px',
    right: 'calc(100% - 36px)',
    bottom: 'calc(100% - 36px)',
  });
  expect(last('plate')?.to).toMatchObject({ opacity: 0 });
  expect(last('view')?.to).toMatchObject({ opacity: 0 });
});

it('键展开后让出底板：仿画的键淡出，露出菜单自己的底，收起时再淡入', async () => {
  wrapKey();
  const motion = createMenuGrowth(find('#menu'), () => find('#key'));
  // 仿画的键是临时加的节点，没有 `data-part`；它只动透明度，它的图标还动大小与模糊
  const cover = () =>
    played.filter((one) => !one.part && Object.keys(one.to).join() === 'opacity').at(-1);
  await motion.play(true, false);
  expect(cover()).toMatchObject({ from: { opacity: 1 }, to: { opacity: 0 } });
  expect(find('[data-menu-backplate]').getAttribute('style')).not.toContain('background');
  await motion.play(false, false);
  expect(cover()?.to).toMatchObject({ opacity: 1 });
});

it('显隐写在底板与正文两层上，外层没有透明度动画，底板的背景模糊才一直有效', async () => {
  wrapKey();
  const key = createMenuGrowth(find('#menu'), () => find('#key'));
  await key.play(true, false);
  await key.play(false, false);
  key.dispose();
  const point = createMenuGrowth(find('#menu'), () => ({ x: 100, y: 40 }));
  await point.play(true, false);
  await point.play(false, false);
  const submenu = createSurfaceTransition(find('#menu'), 'submenu');
  await submenu.play(true, false);
  await submenu.play(false, false);
  // 展开前等定位的那一段整块不显示，不算在内
  const outer = played.filter((one) => one.part === 'menu' && one.from['opacity'] !== 0);
  expect(outer).toEqual([]);
  expect(last('plate')?.to).toMatchObject({ opacity: 0 });
  expect(last('view')?.to).toMatchObject({ opacity: 0 });
});

it('从指针弹开：以落点为中心；落点在菜单外时取最近的边', async () => {
  let at = { x: 100, y: 40 };
  const motion = createMenuGrowth(find('#menu'), () => at);
  const origins: string[] = [];
  const plate = find('[data-menu-backplate]');
  const watch = new MutationObserver(() => origins.push(plate.style.transformOrigin));
  watch.observe(plate, { attributes: true });
  await motion.play(true, false);
  at = { x: 500, y: 120 };
  await motion.play(true, false);
  await Promise.resolve();
  watch.disconnect();
  expect(origins.filter(Boolean)).toEqual(expect.arrayContaining(['0px 0px', '200px 80px']));
  expect(last('plate')?.to).toMatchObject({ opacity: 1 });
  expect(last('view')?.to).toMatchObject({ opacity: 1 });
});

it('减弱动效时直接到终态', async () => {
  const motion = createMenuGrowth(find('#menu'), () => find('#key'));
  await motion.play(true, true);
  expect(Math.max(...played.map((one) => one.ms))).toBe(1);
});

it('二级菜单与浮层入场的起点落在整个设备像素上，停稳后文字不发虚', async () => {
  vi.stubGlobal('devicePixelRatio', 1.25);
  Object.defineProperty(find('[data-menu-content]'), 'offsetHeight', { value: 285 });
  await createSurfaceTransition(find('#menu'), 'submenu').play(true, false);
  await createSurfaceTransition(find('#menu'), 'flyout').play(true, false);
  const starts = [
    /([\d.]+)px\)\)/.exec(String(last('text')?.from['transform'])),
    /\* ([\d.]+)\)$/.exec(String(played.find((one) => 'translate' in one.from)?.from['translate'])),
  ];
  for (const start of starts) {
    const pixels = Number(start?.[1]) * 1.25;
    expect(pixels).toBeGreaterThan(0);
    expect(pixels).toBeCloseTo(Math.round(pixels), 6);
  }
});
