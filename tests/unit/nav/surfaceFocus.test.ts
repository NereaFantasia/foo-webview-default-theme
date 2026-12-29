// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from 'vitest';
import { startCommandRegistry } from '../../../src/nav/commandRegistry.ts';
import { escapeOnOtherSurface, focusOnOtherSurface } from '../../../src/nav/surfaceFocus.ts';

function append<K extends keyof HTMLElementTagNameMap>(parent: Element, tag: K) {
  const element = parent.appendChild(document.createElement(tag));
  onTestFinished(() => element.remove());
  return element;
}

function portal(): HTMLDivElement {
  const node = append(document.body, 'div');
  node.setAttribute('data-portal-node', 'true');
  return node;
}

/**
 * 视频页这类页面级界面在浮层层登记 Esc；搜索下拉经 Portal 挂在 body 下，框里的 Esc 登记在输入框层。
 * 返回这一下 Esc 交给了谁
 */
function setup(page: HTMLElement) {
  page.tabIndex = -1;
  const commands = startCommandRegistry(null);
  commands.register({
    id: 'input.escape',
    layer: 'input',
    keys: [{ key: 'Escape' }],
    enabled: () => document.activeElement instanceof HTMLInputElement,
    run: () => {},
  });
  commands.register({
    id: 'page.close',
    layer: 'overlay',
    keys: [{ key: 'Escape' }],
    enabled: () => !focusOnOtherSurface(page),
    run: () => {},
  });
  return () =>
    commands.dispatchKey({
      key: 'Escape',
      altKey: false,
      ctrlKey: false,
      shiftKey: false,
      metaKey: false,
      isComposing: false,
      defaultPrevented: false,
      preventDefault: () => {},
    });
}

describe('页面级界面的 Esc', () => {
  it('焦点在页面上面打开的搜索框里时 Esc 归搜索框，页面不关；在弹出层里的按钮上也不关', () => {
    const escape = setup(append(document.body, 'section'));
    const flyout = portal();
    append(flyout, 'input').focus();
    expect(escape()).toBe('input.escape');
    append(flyout, 'button').focus();
    expect(escape()).toBeNull();
  });

  it('焦点在页面外的文本框（侧边栏的筛选框）里时 Esc 归文本框', () => {
    const escape = setup(append(document.body, 'section'));
    append(document.body, 'input').focus();
    expect(escape()).toBe('input.escape');
  });

  it('焦点在页面里、落在 body 上或在页面外的普通按钮上时，页面照常认领 Esc', () => {
    const page = append(document.body, 'section');
    const escape = setup(page);
    page.focus();
    expect(escape()).toBe('page.close');
    page.blur();
    expect(escape()).toBe('page.close');
    append(document.body, 'button').focus();
    expect(escape()).toBe('page.close');
  });

  it('页面自己挂在 Portal 里（全窗口的视频页）时，焦点在页面里照常认领', () => {
    const page = append(portal(), 'section');
    const escape = setup(page);
    append(page, 'button').focus();
    expect(escape()).toBe('page.close');
  });
});

describe('弹出层的 Esc 与后退', () => {
  it('消息中心上面开了搜索：Esc 先关搜索；后退键与鼠标后退键仍关消息中心，背后的页面不后退', () => {
    const commands = startCommandRegistry(null);
    const input = { altKey: false, ctrlKey: false, shiftKey: false, metaKey: false };
    const press = (key: string, altKey = false) =>
      commands.dispatchKey({
        ...input,
        key,
        altKey,
        isComposing: false,
        defaultPrevented: false,
        preventDefault: () => {},
      });
    commands.register({
      id: 'input.escape',
      layer: 'input',
      keys: [{ key: 'Escape' }],
      enabled: () => document.activeElement instanceof HTMLInputElement,
      run: () => {},
    });
    commands.register({
      id: 'infoCenter.close',
      layer: 'overlay',
      keys: [{ key: 'Escape' }, { key: 'ArrowLeft', alt: true }],
      buttons: [3],
      enabled: (key) => !escapeOnOtherSurface(key, null),
      run: () => {},
    });
    const search = append(portal(), 'input');
    search.focus();
    expect(press('Escape')).toBe('input.escape');
    expect(press('ArrowLeft', true)).toBe('infoCenter.close');
    expect(
      commands.dispatchButton({
        type: 'mouseup',
        button: 3,
        defaultPrevented: false,
        preventDefault: () => {},
      }),
    ).toBe('infoCenter.close');
    search.blur();
    expect(press('Escape')).toBe('infoCenter.close');
  });
});
