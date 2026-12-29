// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHoverPanel } from '../../../src/kit/useHoverPanel.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

function Harness({ onOpen }: { readonly onOpen: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useHoverPanel({
    enabled: true,
    open: false,
    trigger: '[data-trigger]',
    panel,
    openMs: 300,
    onOpen,
    onClose: () => {},
  });
  return <button data-trigger>入口</button>;
}

/** jsdom 没有 PointerEvent，用鼠标事件代替；横坐标不同就是指针移动过 */
function point(type: string, target: Element, x: number): void {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, screenX: x, screenY: 10 }));
  });
}

describe('useHoverPanel', () => {
  let environment: ActEnvironment;
  let root: Root;
  let trigger: Element;
  const onOpen = vi.fn();
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  beforeEach(() => {
    environment = globalThis as ActEnvironment;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    onOpen.mockClear();
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    root = createRoot(host);
    act(() => root.render(<Harness onOpen={onOpen} />));
    trigger = host.firstElementChild ?? host;
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  it('指针移到入口上，停够时间才打开', () => {
    point('pointermove', document.body, 5);
    point('pointerover', trigger, 40);
    point('pointermove', trigger, 40);
    wait(299);
    expect(onOpen).not.toHaveBeenCalled();
    wait(1);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('指针没动、入口换到它下面时不打开，移动以后才打开', () => {
    point('pointermove', document.body, 40);
    point('pointerover', trigger, 40);
    wait(1000);
    expect(onOpen).not.toHaveBeenCalled();
    point('pointermove', trigger, 42);
    wait(300);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('入口换到静止的指针下又换走，之后移动指针也不打开', () => {
    point('pointermove', document.body, 40);
    point('pointerover', trigger, 40);
    point('pointerout', trigger, 40);
    point('pointermove', document.body, 60);
    wait(1000);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
