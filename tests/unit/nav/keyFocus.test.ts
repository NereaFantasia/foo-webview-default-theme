// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  focusKeepsKey,
  MEDIA_CONTROL_ATTR,
  pageOwnsKey,
  trackFocusOrigin,
} from '../../../src/nav/keyFocus.ts';

function append<K extends keyof HTMLElementTagNameMap>(parent: Element, tag: K) {
  const element = parent.appendChild(document.createElement(tag));
  onTestFinished(() => element.remove());
  return element;
}

/** 起跟踪，测完注销；注销同时清掉记下的来源 */
function track(): void {
  onTestFinished(trackFocusOrigin(window));
}

function clickFocus(element: HTMLElement): void {
  element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  element.focus();
}

function keyFocus(element: HTMLElement): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
  element.focus();
}

/** 在 `parent` 下建一个带 `role` 的容器，里面放一个可聚焦的按钮 */
function inRole(parent: Element, role: string): HTMLButtonElement {
  const box = append(parent, 'div');
  box.setAttribute('role', role);
  return append(box, 'button');
}

describe('focusKeepsKey', () => {
  it.each([
    ['输入框', () => append(document.body, 'input')],
    ['文本域', () => append(document.body, 'textarea')],
    ['菜单', () => inRole(document.body, 'menu')],
    ['对话框', () => inRole(document.body, 'dialog')],
  ])('焦点在%s里时，不论怎样聚焦，所有键都归它', (_name, create) => {
    track();
    const element = create();
    clickFocus(element);
    for (const key of [' ', 'ArrowRight', 'm']) expect(focusKeepsKey(element, key)).toBe(true);
  });

  it('自带方向键导航的列表只留方向与翻页键，空格与字母照常往外走', () => {
    track();
    const item = inRole(document.body, 'grid');
    clickFocus(item);
    expect(focusKeepsKey(item, 'ArrowDown')).toBe(true);
    expect(focusKeepsKey(item, 'PageDown')).toBe(true);
    expect(focusKeepsKey(item, 'm')).toBe(false);
  });

  it('键盘移到的滑块留着所有键，鼠标点过的不留', () => {
    track();
    const slider = append(document.body, 'input');
    slider.type = 'range';
    keyFocus(slider);
    expect(focusKeepsKey(slider, 'ArrowRight')).toBe(true);
    clickFocus(slider);
    expect(focusKeepsKey(slider, 'ArrowRight')).toBe(false);
  });

  it('键盘移到的按钮留着空格、不留方向键；鼠标点过的按钮都不留', () => {
    track();
    const button = append(document.body, 'button');
    keyFocus(button);
    expect(focusKeepsKey(button, ' ')).toBe(true);
    expect(focusKeepsKey(button, 'ArrowRight')).toBe(false);
    clickFocus(button);
    expect(focusKeepsKey(button, ' ')).toBe(false);
  });

  it('点过的按钮之后按多少次空格与方向键都还算点过的；按 Enter 操作它之后改按键盘聚焦算', () => {
    track();
    const button = append(document.body, 'button');
    clickFocus(button);
    for (const key of ['ArrowRight', ' ']) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key }));
      expect(focusKeepsKey(button, ' ')).toBe(false);
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(focusKeepsKey(button, ' ')).toBe(true);
  });

  it('点已经拿着焦点的按钮也算点过的', () => {
    track();
    const button = append(document.body, 'button');
    keyFocus(button);
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(focusKeepsKey(button, ' ')).toBe(false);
  });

  it('点了别处之后用代码移过去的焦点也按点过的算', () => {
    track();
    const trigger = append(document.body, 'button');
    const other = append(document.body, 'button');
    clickFocus(trigger);
    other.focus();
    expect(focusKeepsKey(other, ' ')).toBe(false);
  });
});

describe('pageOwnsKey', () => {
  function page() {
    const root = append(document.body, 'section');
    root.tabIndex = -1;
    return root;
  }

  it('页面没挂上时不认领', () => {
    track();
    expect(pageOwnsKey(null, 'ArrowRight')).toBe(false);
  });

  it('焦点不在任何元素上时认领', () => {
    track();
    const root = page();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    expect(pageOwnsKey(root, 'ArrowRight')).toBe(true);
  });

  it('焦点在页面里点过的按钮上时认领空格与方向键，键盘移到的按钮只让出空格', () => {
    track();
    const root = page();
    clickFocus(append(root, 'button'));
    expect(pageOwnsKey(root, ' ')).toBe(true);
    expect(pageOwnsKey(root, 'ArrowRight')).toBe(true);
    keyFocus(append(root, 'button'));
    expect(pageOwnsKey(root, ' ')).toBe(false);
    expect(pageOwnsKey(root, 'ArrowRight')).toBe(true);
  });

  it('焦点在页面里的输入框中时不认领', () => {
    track();
    const root = page();
    clickFocus(append(root, 'input'));
    expect(pageOwnsKey(root, 'm')).toBe(false);
  });

  it('焦点在页面外点过的播放控件上时认领，在弹出层里的播放控件上不认领', () => {
    track();
    const root = page();
    const control = append(document.body, 'button');
    control.setAttribute(MEDIA_CONTROL_ATTR, 'next');
    clickFocus(control);
    expect(pageOwnsKey(root, 'ArrowRight')).toBe(true);
    expect(pageOwnsKey(root, ' ')).toBe(true);

    const portal = append(document.body, 'div');
    portal.setAttribute('data-portal-node', 'true');
    const popped = append(portal, 'button');
    popped.setAttribute(MEDIA_CONTROL_ATTR, 'volume-slider');
    clickFocus(popped);
    expect(pageOwnsKey(root, 'ArrowRight')).toBe(false);
  });

  it('焦点在页面外的其他件上（侧边栏、右侧卡）时不认领', () => {
    track();
    const root = page();
    clickFocus(append(document.body, 'button'));
    expect(pageOwnsKey(root, 'ArrowRight')).toBe(false);
  });
});
