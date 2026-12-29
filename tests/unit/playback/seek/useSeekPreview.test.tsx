// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSeekPreview } from '../../../../src/playback/seek/useSeekPreview.ts';

type Preview = ReturnType<typeof useSeekPreview>;

let latest: Preview | null = null;

function Probe() {
  const element = useRef<HTMLDivElement>(null);
  latest = useSeekPreview(element, {
    enabled: true,
    generation: 1,
    duration: 240,
    position: 60,
    dragging: false,
    descriptionId: 'lyrics',
  });
  return <div ref={element} />;
}

function preview(): Preview {
  if (!latest) throw new Error('探针还没渲染');
  return latest;
}

describe('键盘寻轨的预览', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => root.render(<Probe />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    latest = null;
    vi.useRealTimers();
  });

  const advance = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  it('按键才出，连按时一直在；停手约 1.5 秒后自己收起，不必挪开焦点', () => {
    expect(preview().target).toBeNull();
    act(() => preview().key());
    expect(preview().target?.keyboard).toBe(true);
    advance(1000);
    act(() => preview().key());
    advance(1000);
    expect(preview().target?.keyboard).toBe(true);
    advance(600);
    expect(preview().target).toBeNull();
  });

  it('Esc 立刻收起，再按键又出', () => {
    act(() => preview().key());
    act(() => preview().escape());
    expect(preview().target).toBeNull();
    act(() => preview().key());
    expect(preview().target?.keyboard).toBe(true);
  });
});
