// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  preventHostContextMenu,
  swallowNextContextMenu,
} from '../../../src/kit/swallowContextMenu.ts';

const menu = () => new Event('contextmenu', { cancelable: true });

/** 派发一次右键菜单事件，答它有没有被拦下。 */
function openMenu(target: EventTarget): boolean {
  const event = menu();
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('swallowNextContextMenu', () => {
  it('只吞接下来那一次，之后的右键菜单照常', () => {
    const target = new EventTarget();
    swallowNextContextMenu(target);
    expect(openMenu(target)).toBe(true);
    expect(openMenu(target)).toBe(false);
  });

  it('右键松开的 pointerup 之后，同一轮里的右键菜单照样吞掉；下一个任务起监听摘掉', () => {
    vi.useFakeTimers();
    const target = new EventTarget();
    swallowNextContextMenu(target);
    target.dispatchEvent(new Event('pointerup'));
    target.dispatchEvent(new Event('pointerup'));
    expect(openMenu(target)).toBe(true);

    swallowNextContextMenu(target);
    target.dispatchEvent(new Event('pointerup'));
    vi.runAllTimers();
    expect(openMenu(target)).toBe(false);
  });

  it('窗口失焦或调了返回的函数就摘掉', () => {
    const target = new EventTarget();
    swallowNextContextMenu(target);
    target.dispatchEvent(new Event('blur'));
    expect(openMenu(target)).toBe(false);

    const release = swallowNextContextMenu(target);
    release();
    expect(openMenu(target)).toBe(false);
  });
});

describe('preventHostContextMenu', () => {
  /** 宿主注入页面的那条监听：document 的冒泡阶段，缺省没被拦下就弹原生菜单 */
  function installHostMenu(): string[] {
    const shown: string[] = [];
    const listener = (event: Event) => {
      if (!event.defaultPrevented) shown.push(event.type);
    };
    document.addEventListener('contextmenu', listener);
    onTestFinished(() => document.removeEventListener('contextmenu', listener));
    return shown;
  }

  function rightClick(target: Element): MouseEvent {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  it('右键空白处不弹原生菜单；撤销后照常弹', () => {
    const shown = installHostMenu();
    const blank = document.body.appendChild(document.createElement('div'));
    onTestFinished(() => blank.remove());
    const release = preventHostContextMenu();
    rightClick(blank);
    expect(shown).toEqual([]);
    release();
    rightClick(blank);
    expect(shown).toEqual(['contextmenu']);
  });

  it('页面自己的右键处理照常收到事件，且这时缺省还没被拦下', () => {
    installHostMenu();
    const row = document.body.appendChild(document.createElement('div'));
    onTestFinished(() => row.remove());
    onTestFinished(preventHostContextMenu());
    const seen: boolean[] = [];
    // 冒泡阶段的行菜单，与 Fluent openOnContext 一样，缺省已被拦下就不打开
    row.addEventListener('contextmenu', (event) => seen.push(event.defaultPrevented));
    // 捕获阶段的文本框菜单
    const capture = (event: Event) => seen.push(event.defaultPrevented);
    document.addEventListener('contextmenu', capture, { capture: true });
    onTestFinished(() => document.removeEventListener('contextmenu', capture, { capture: true }));
    rightClick(row);
    expect(seen).toEqual([false, false]);
  });
});
