// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachPressThrough } from '../../../../src/immersive/scene/pressThrough.ts';

// 过渡进行时指针事件的目标是根元素：按下就结束过渡，松开后的单击交给指针下的键

const root = document.documentElement;
const fire = (target: Element, type: string, init: MouseEventInit = {}) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 5, clientY: 5, ...init }));

function setup() {
  const key = document.createElement('button');
  const icon = key.appendChild(document.createElement('span'));
  document.body.append(key);
  // jsdom 不排版，没有 elementFromPoint
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => icon });
  const pressed = vi.fn();
  key.addEventListener('click', pressed);
  const skip = vi.fn();
  return { key, pressed, skip, detach: attachPressThrough(document, skip) };
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'elementFromPoint');
});

describe('过渡途中的单击', () => {
  it('按下时结束过渡；监听随过渡撤掉后，松开的那一下仍交给指针下的键，并给它焦点', () => {
    const { key, pressed, skip, detach } = setup();
    fire(root, 'pointerdown');
    expect(skip).toHaveBeenCalledTimes(1);
    detach();
    fire(root, 'click');
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(key);
    // 只补这一次
    fire(root, 'click');
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it('右键、按在页面元素上的都不管', () => {
    const { key, pressed, skip, detach } = setup();
    fire(root, 'pointerdown', { button: 2 });
    fire(key, 'pointerdown');
    expect(skip).not.toHaveBeenCalled();
    fire(key, 'click');
    expect(pressed).toHaveBeenCalledTimes(1);
    detach();
  });
});
