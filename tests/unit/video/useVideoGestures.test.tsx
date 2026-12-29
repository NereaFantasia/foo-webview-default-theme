// @vitest-environment jsdom
import {
  FluentProvider,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  webLightTheme,
} from '@fluentui/react-components';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVideoGestures } from '../../../src/video/useVideoGestures.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

/** jsdom 没有 PointerEvent：带上 button 的鼠标事件 */
class FakePointerEvent extends MouseEvent {}

function Stage({
  overlay,
  toggle,
  fullscreen,
}: {
  readonly overlay: boolean;
  readonly toggle: () => void;
  readonly fullscreen: () => void;
}) {
  const gestures = useVideoGestures({
    enabled: true,
    toggle,
    fullscreen,
    stepVolume: () => {},
    touch: () => {},
  });
  return createElement(
    FluentProvider,
    { theme: webLightTheme },
    createElement('div', { 'data-stage': '', ...gestures }),
    createElement(Popover, {
      open: overlay,
      children: [
        createElement(PopoverTrigger, { key: 'trigger' }, createElement('button', null, '更多')),
        createElement(PopoverSurface, { key: 'surface' }, '浮层'),
      ],
    }),
  );
}

describe('画面上的单击与双击', () => {
  let host: HTMLDivElement;
  let root: Root;
  const toggle = vi.fn();
  const fullscreen = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    toggle.mockClear();
    fullscreen.mockClear();
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  const mount = (overlay: boolean) =>
    act(() => root.render(createElement(Stage, { overlay, toggle, fullscreen })));
  const stage = () => {
    const element = host.querySelector('[data-stage]');
    if (!element) throw new Error('没有画面');
    return element;
  };
  /** 一次完整的点击：按下、（关掉浮层）、松开后的 click；`detail` 是这一串里的第几下 */
  const click = (detail: number, closeOverlay = false) => {
    act(() => {
      stage().dispatchEvent(new FakePointerEvent('pointerdown', { bubbles: true, button: 0 }));
    });
    if (closeOverlay) mount(false);
    act(() => {
      stage().dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
      if (detail === 2) stage().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
  };

  it('没有浮层时单击切换播放，双击切换全屏且不切换播放', () => {
    mount(false);
    click(1);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(toggle).toHaveBeenCalledTimes(1);
    click(1);
    click(2);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(fullscreen).toHaveBeenCalledTimes(1);
  });

  it('按下时开着浮层，这一下只关浮层；以它开头的双击也不切换全屏', () => {
    mount(true);
    expect(document.querySelector('.fui-PopoverSurface')).not.toBeNull();
    click(1, true);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(toggle).not.toHaveBeenCalled();

    mount(true);
    click(1, true);
    click(2);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(toggle).not.toHaveBeenCalled();
    expect(fullscreen).not.toHaveBeenCalled();

    // 浮层关了以后的下一次单击照常
    click(1);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
