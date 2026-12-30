// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReasonTooltip } from '../../../src/kit/ReasonTooltip.tsx';
import { dismissTooltips, Tooltip, watchTooltipPress } from '../../../src/kit/Tooltip.tsx';

/** jsdom 没有 PointerEvent */
class FakePointerEvent extends MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, { bubbles: true, ...init });
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

// 修过的 bug：点过的键上提示不收；指针停在有提示的键上按 Esc，这一下只收起提示，浮层与视图不响应
describe('Tooltip', () => {
  let environment: ActEnvironment;
  let host: HTMLDivElement;
  let root: Root;
  let unwatch: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    environment = globalThis as ActEnvironment;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    unwatch = watchTooltipPress(document);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    unwatch();
    vi.useRealTimers();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  const mount = (
    props: {
      readonly disabled?: boolean;
      readonly visible?: boolean;
      readonly stay?: boolean;
    } = {},
  ) =>
    act(() =>
      root.render(
        createElement(
          Tooltip,
          {
            content: '下一首',
            relationship: 'inaccessible',
            visible: props.visible,
            stay: props.stay,
          },
          createElement('button', { type: 'button', 'aria-disabled': props.disabled }, '键'),
        ),
      ),
    );
  const key = () => {
    const button = host.querySelector('button');
    if (!button) throw new Error('没有键');
    return button;
  };
  const fire = (type: string, init?: PointerEventInit) =>
    act(() => void key().dispatchEvent(new FakePointerEvent(type, init)));
  const wait = () => {
    act(() => {
      vi.advanceTimersByTime(2000);
    });
  };
  const tip = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;
  const hover = () => {
    fire('pointerover');
    wait();
  };

  it('按下就收，指针留在原处不再出，离开再移入才出', () => {
    mount();
    hover();
    expect(tip()).toBe('下一首');
    fire('pointerdown');
    expect(tip()).toBeNull();
    wait();
    expect(tip()).toBeNull();
    fire('pointerout');
    wait();
    act(() => void document.dispatchEvent(new FakePointerEvent('pointermove', { clientX: 90 })));
    hover();
    expect(tip()).toBe('下一首');
  });

  it('按下打开的浮层盖到指针下，指针没动过时不出里面的提示，动过后才出', () => {
    mount();
    act(() => void document.dispatchEvent(new FakePointerEvent('pointerdown', { clientX: 40 })));
    fire('pointerover', { clientX: 40 });
    wait();
    expect(tip()).toBeNull();
    fire('pointerout');
    act(() => void document.dispatchEvent(new FakePointerEvent('pointermove', { clientX: 60 })));
    hover();
    expect(tip()).toBe('下一首');
  });

  it('还没出时就按下，等待结束后也不出', () => {
    mount();
    fire('pointerover');
    act(() => {
      vi.advanceTimersByTime(50);
    });
    fire('pointerdown');
    wait();
    expect(tip()).toBeNull();
  });

  it('提示本身就是内容时：没出就按下，等待结束后照常出；再按下也不收，Esc 能收', () => {
    mount({ stay: true });
    fire('pointerover');
    act(() => {
      vi.advanceTimersByTime(50);
    });
    fire('pointerdown');
    wait();
    expect(tip()).toBe('下一首');
    fire('pointerdown');
    expect(tip()).toBe('下一首');
    act(() => dismissTooltips());
    expect(tip()).toBeNull();
  });

  it('按下点不动的键，不可用的原因照旧显示', () => {
    mount({ disabled: true });
    hover();
    fire('pointerdown');
    expect(tip()).toBe('下一首');
  });

  it('Esc 传到页面之前收起提示，这一下照常传给原本要处理它的内容', () => {
    mount();
    hover();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      dismissTooltips();
      key().dispatchEvent(escape);
    });
    expect(tip()).toBeNull();
    expect(escape.defaultPrevented).toBe(false);
  });

  it('调用方决定显隐的提示，调用方不收就一直显示', () => {
    mount({ visible: true });
    fire('pointerdown');
    act(() => dismissTooltips());
    expect(tip()).toBe('下一首');
  });

  it('快捷键写在提示里，不进键的名称', () => {
    act(() =>
      root.render(
        createElement(Tooltip, {
          content: '播放',
          keys: 'Space',
          relationship: 'label',
          children: createElement('button', { type: 'button' }),
        }),
      ),
    );
    hover();
    expect(document.querySelector('[role="tooltip"]')?.getAttribute('data-keys')).toBe('Space');
    expect(key().getAttribute('aria-label')).toBe('播放');
  });

  it('ReasonTooltip 没有原因时不出提示，也不给读屏加描述', () => {
    act(() =>
      root.render(
        createElement(ReasonTooltip, {
          reason: undefined,
          children: createElement('button', { type: 'button' }, '播放'),
        }),
      ),
    );
    hover();
    expect(tip()).toBeNull();
    expect(key().hasAttribute('aria-describedby')).toBe(false);
  });
});
