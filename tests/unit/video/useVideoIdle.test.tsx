// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVideoIdle } from '../../../src/video/useVideoIdle.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

/** 闲置判定每 250 毫秒查一次，2 秒没有活动就隐藏 */
const IDLE_MS = 2000;
const TICK_MS = 250;

describe('视频画面上的控件随闲置隐藏', () => {
  let host: HTMLDivElement;
  let root: Root;
  let shown: { visible: boolean; touch: () => void } | null = null;
  let busy = false;
  const isBusy = () => busy;

  function Page({ playing }: { readonly playing: boolean }) {
    const element = useRef<HTMLDivElement>(null);
    const idle = useVideoIdle(element, playing, isBusy);
    shown = idle;
    return <div ref={element} tabIndex={-1} />;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    busy = false;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  const wait = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  it('播放时 2 秒没有活动就隐藏，指针一动又出现', () => {
    act(() => root.render(<Page playing />));
    wait(IDLE_MS - TICK_MS);
    expect(shown?.visible).toBe(true);
    wait(TICK_MS);
    expect(shown?.visible).toBe(false);
    act(() => shown?.touch());
    expect(shown?.visible).toBe(true);
  });

  it('暂停时不隐藏', () => {
    act(() => root.render(<Page playing={false} />));
    wait(IDLE_MS * 3);
    expect(shown?.visible).toBe(true);
  });

  it('盖在画面上的胶囊在用时不隐藏，停用后从那一刻起再等 2 秒', () => {
    act(() => root.render(<Page playing />));
    busy = true;
    wait(IDLE_MS * 3);
    expect(shown?.visible).toBe(true);
    busy = false;
    wait(IDLE_MS - TICK_MS);
    expect(shown?.visible).toBe(true);
    wait(TICK_MS * 2);
    expect(shown?.visible).toBe(false);
  });
});
