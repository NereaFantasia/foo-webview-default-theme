// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from 'vitest';
import { openedWithShift, watchMenuShift } from '../../../src/kit/menuShift.ts';

/** 在 body 上发一次右键，答事件时刻 */
function rightClick(init: MouseEventInit): number {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event.timeStamp;
}

describe('watchMenuShift', () => {
  it('按着 Shift 用鼠标右键打开的菜单认得出；不按 Shift 的下一次右键就不算了', () => {
    onTestFinished(watchMenuShift());
    const at = rightClick({ button: 2, shiftKey: true });
    expect(openedWithShift(at + 10)).toBe(true);
    const next = rightClick({ button: 2 });
    expect(openedWithShift(next + 10)).toBe(false);
  });

  it('键盘打开菜单（Shift+F10 或菜单键，button 为 -1）不算，即使这时按着 Shift', () => {
    onTestFinished(watchMenuShift());
    const at = rightClick({ button: -1, shiftKey: true });
    expect(openedWithShift(at + 10)).toBe(false);
  });

  it('离那次右键太久才打开的菜单不算：键盘打开时不会再发右键事件，记下的还是上一次', () => {
    onTestFinished(watchMenuShift());
    const at = rightClick({ button: 2, shiftKey: true });
    expect(openedWithShift(at + 499)).toBe(true);
    expect(openedWithShift(at + 500)).toBe(false);
  });
});
