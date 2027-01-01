// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressScale, watchPress } from '../../../src/motion/pressMotion.ts';

// jsdom 没有 Web Animations，也不排版：记下谁在动，矩形由用例给
let moving: Set<Element>;
/** 最近一段动画依次走过的缩放，与它此刻走到的毫秒数 */
let scales: number[];
/** 关键帧里写着的缩放。途中走过的值在缓动里，见 `playScale` */
let keyframed: number[];
let clock: number;
let stop: () => void;

function box(element: HTMLElement, left: number, top: number, width: number, height: number) {
  element.getBoundingClientRect = () => new DOMRect(left, top, width, height);
  Object.defineProperties(element, {
    offsetWidth: { value: width },
    offsetHeight: { value: height },
  });
}

function pointer(type: string, target: Element, x: number, y: number, button = 0) {
  const event = new MouseEvent(type, { bubbles: true, button, clientX: x, clientY: y });
  Object.defineProperty(event, 'isPrimary', { value: true });
  target.dispatchEvent(event);
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(() => {
  moving = new Set();
  scales = [];
  clock = 10_000;
  vi.stubGlobal(
    'DOMRect',
    class {
      constructor(
        readonly left: number,
        readonly top: number,
        readonly width: number,
        readonly height: number,
      ) {}
      get right() {
        return this.left + this.width;
      }
      get bottom() {
        return this.top + this.height;
      }
    },
  );
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: function (this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
      const stays = options.fill === 'forwards';
      if (stays) moving.add(this);
      keyframed = frames.map((frame) => Number(frame['scale']));
      scales = (/^linear\((.*)\)$/.exec(options.easing ?? '')?.[1] ?? '').split(',').map(Number);
      return {
        cancel: () => stays && moving.delete(this),
        get currentTime() {
          return Math.min(clock, Number(options.duration));
        },
      };
    },
  });
  document.body.innerHTML = `
    <div id="row"><button id="key"><span>播放</span></button></div>
    <div id="card"><button id="cover" data-press="parent"></button></div>
    <div id="ring" data-key-shell><button id="round"></button></div>
    <button id="off" data-press="off"></button><button id="disabled" disabled></button>
    <button id="link" class="fui-Link"></button>
    <div id="list"><div id="song" data-press-menu><span>曲名</span></div></div>
    <div id="tile" data-press="art"><div id="art" data-press-art></div></div>
    <button id="face" data-tile-face></button>
    <div id="wall">
      <div id="album" data-press="art"><div id="sleeve" data-press-art></div></div>
      <div id="keys" data-press-follow></div>
      <div id="other" data-press-follow></div>
    </div>`;
  for (const id of [
    'key',
    'cover',
    'off',
    'disabled',
    'link',
    'card',
    'song',
    'tile',
    'art',
    'face',
  ])
    box(find(`#${id}`), 10, 10, 90, 32);
  for (const id of ['album', 'sleeve', 'keys']) box(find(`#${id}`), 200, 10, 90, 32);
  box(find('#other'), 320, 10, 90, 32);
  box(find('#ring'), 500, 10, 36, 36);
  box(find('#round'), 503, 13, 30, 30);
  stop = watchPress(document, () => false);
});

afterEach(() => {
  stop();
  Reflect.deleteProperty(Element.prototype, 'animate');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('按键按住时往里收', () => {
  it('按住缩小，松开、移出或中断都复原', () => {
    for (const end of ['pointerup', 'pointercancel', 'dragstart']) {
      pointer('pointerdown', find('#key span'), 50, 20);
      expect(moving).toEqual(new Set([find('#key')]));
      pointer(end, find('#key'), 50, 20);
      expect(moving.size).toBe(0);
    }
    pointer('pointerdown', find('#key'), 50, 20);
    pointer('pointermove', document.body, 300, 20);
    expect(moving.size).toBe(0);
  });

  it('透明盖层缩的是它外面的卡片；停用、标明不参与的键与文字链接不缩', () => {
    pointer('pointerdown', find('#cover'), 50, 20);
    expect(moving).toEqual(new Set([find('#card')]));
    pointer('pointerup', find('#cover'), 50, 20);
    for (const id of ['off', 'disabled', 'link']) {
      pointer('pointerdown', find(`#${id}`), 50, 20);
      expect(moving.size).toBe(0);
    }
    pointer('pointerdown', find('#key'), 50, 20, 2);
    expect(moving.size).toBe(0);
  });

  it('单独浮着的圆键连外框整颗缩；指针在外圈上移动不算移出', () => {
    pointer('pointerdown', find('#round'), 501, 28);
    expect(moving).toEqual(new Set([find('#ring')]));
    pointer('pointermove', find('#round'), 502, 28);
    expect(moving.size).toBe(1);
    pointer('pointermove', document.body, 540, 28);
    expect(moving.size).toBe(0);
  });

  it('在收进去的边缘松开，点击仍落在键上，不落到它所在的行', () => {
    const onKey = vi.fn();
    const onRow = vi.fn();
    find('#key').addEventListener('click', (event) => {
      event.stopPropagation();
      onKey();
    });
    find('#row').addEventListener('click', onRow);
    pointer('pointerdown', find('#key'), 10.5, 20);
    pointer('pointerup', find('#row'), 10.5, 20);
    pointer('click', find('#row'), 10.5, 20);
    expect(onKey).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
    pointer('click', find('#row'), 10.5, 20);
    expect(onRow).toHaveBeenCalledTimes(1);
  });

  it('按住后拖起来，指针被别处接管：键复原，松手不算点了键', () => {
    const onKey = vi.fn();
    find('#key').addEventListener('click', onKey);
    pointer('pointerdown', find('#key'), 50, 20);
    pointer('gotpointercapture', document.body, 50, 22);
    expect(moving.size).toBe(0);
    pointer('pointerup', document.body, 50, 24);
    pointer('click', document.body, 50, 24);
    expect(onKey).not.toHaveBeenCalled();
  });

  it('有右键菜单的行只在右键按住时缩；在收进去的边缘松开，菜单仍是这一行的', () => {
    pointer('pointerdown', find('#song span'), 50, 20);
    expect(moving.size).toBe(0);
    pointer('pointerup', find('#song span'), 50, 20);

    const onSong = vi.fn();
    const onList = vi.fn();
    find('#song').addEventListener('contextmenu', (event) => {
      event.stopPropagation();
      onSong(event.clientX);
    });
    find('#list').addEventListener('contextmenu', onList);
    pointer('pointerdown', find('#song span'), 10.5, 20, 2);
    expect(moving).toEqual(new Set([find('#song')]));
    pointer('pointerup', find('#list'), 10.5, 20, 2);
    pointer('contextmenu', find('#list'), 10.5, 20, 2);
    expect(moving.size).toBe(0);
    expect(onSong).toHaveBeenCalledTimes(1);
    expect(onList).not.toHaveBeenCalled();
  });

  it('点得再快也先缩下去一截；松手从当时的位置接着走，停在原尺寸', () => {
    const down = pressScale(90, 32);
    clock = 20;
    pointer('pointerdown', find('#key'), 50, 20);
    pointer('pointerup', find('#key'), 50, 20);
    expect(scales[0]).toBeGreaterThan(1 - (1 - down) * 0.2);
    expect(Math.min(...scales)).toBeLessThan(1 - (1 - down) * 0.55);
    expect(scales.at(-1)).toBe(1);
    const steps = scales.slice(1).map((scale, index) => Math.abs(scale - (scales[index] ?? 1)));
    expect(Math.max(...steps)).toBeLessThan((1 - down) * 0.2);

    clock = 10_000;
    pointer('pointerdown', find('#key'), 50, 20);
    expect(scales.at(-1)).toBeCloseTo(down, 4);
    pointer('pointerup', find('#key'), 50, 20);
    expect(scales[0]).toBeCloseTo(down, 3);
    expect(scales.at(-1)).toBe(1);
  });

  it('松开时弹过原大，但关键帧里没有大于 1 的缩放：图层按关键帧里最大的缩放画，停稳后键上的字会发虚', () => {
    pointer('pointerdown', find('#key'), 50, 20);
    pointer('pointerup', find('#key'), 50, 20);
    expect(Math.max(...scales)).toBeGreaterThan(1);
    expect(Math.max(...keyframed)).toBe(1);
  });

  // 封面没有常驻图层，交给浏览器动画会让画面在按压前后突变清晰度
  it('封面逐帧写缩放，不建浏览器动画；松开后回到没有缩放', () => {
    vi.useFakeTimers();
    for (const [key, surface] of [
      ['#tile', '#art'],
      ['#face', '#face'],
    ] as const) {
      pointer('pointerdown', find(key), 50, 20);
      vi.advanceTimersByTime(600);
      expect(moving.size).toBe(0);
      expect(Number(find(surface).style.scale)).toBeCloseTo(pressScale(90, 32), 3);
      pointer('pointerup', find(key), 50, 20);
      vi.advanceTimersByTime(1000);
      expect(find(surface).style.scale).toBe('');
    }
  });

  it('盖在封面上的按键层跟着一起缩；盖在别的封面上的不动', () => {
    vi.useFakeTimers();
    pointer('pointerdown', find('#album'), 230, 20);
    vi.advanceTimersByTime(600);
    const pressed = find('#sleeve').style.scale;
    expect(Number(pressed)).toBeLessThan(1);
    expect(find('#keys').style.scale).toBe(pressed);
    expect(find('#other').style.scale).toBe('');
    pointer('pointerup', find('#album'), 230, 20);
    vi.advanceTimersByTime(1000);
    expect(find('#keys').style.scale).toBe('');
  });

  // 下拉列表按松手那一刻框的矩形定宽定位：弹回途中量到缩放之前的矩形，列表才与框同宽
  it('下拉框松手弹回整个外框；弹回途中框与键量到的都是缩放之前的宽', () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="select" class="fui-Dropdown"><button id="field" aria-expanded="false"></button></div>',
    );
    box(find('#select'), 10, 10, 198, 32);
    box(find('#field'), 10, 10, 198, 32);
    pointer('pointerdown', find('#field'), 50, 20);
    expect(moving).toEqual(new Set([find('#select')]));
    pointer('pointerup', find('#field'), 50, 20);
    expect(scales.at(-1)).toBe(1);

    const computed = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ scale: '0.9' } as CSSStyleDeclaration);
    for (const id of ['#select', '#field']) {
      expect(find(id).getBoundingClientRect().width).toBeCloseTo(220);
    }
    computed.mockRestore();
  });

  // 浮层按键的矩形定位：弹回照播，否则像播到一半被掐掉；照画面量的话，浮层会跟着键来回抖
  it('开菜单、浮层的键松手照样弹回；弹回途中量到的是缩放之前的矩形，停稳后照画面量', () => {
    vi.useFakeTimers();
    for (const attribute of ['aria-haspopup', 'aria-expanded']) {
      const key = find('#key');
      key.setAttribute(attribute, 'false');
      pointer('pointerdown', key, 50, 20);
      pointer('pointerup', key, 50, 20);
      expect(scales.at(-1)).toBe(1);

      const computed = vi
        .spyOn(window, 'getComputedStyle')
        .mockReturnValue({ scale: '0.9' } as CSSStyleDeclaration);
      const during = key.getBoundingClientRect();
      expect([during.left, during.width]).toEqual([5, 100]);
      vi.advanceTimersByTime(1000);
      expect(key.getBoundingClientRect().width).toBe(90);
      computed.mockRestore();
      key.removeAttribute(attribute);
    }
  });

  it('长条与小键每边收的像素相近，大卡片收得更多', () => {
    const inset = (width: number, height: number) =>
      (Math.sqrt(width * height) * (1 - pressScale(width, height))) / 2;
    expect(inset(36, 36)).toBeCloseTo(1.25);
    expect(inset(192, 36)).toBeCloseTo(1.25);
    expect(inset(160, 160)).toBeCloseTo(2.25);
  });
});
