// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { useVideoOsd, VideoOsdView, type OsdMessage } from '../../../src/video/VideoOsd.tsx';

afterEach(() => {
  vi.useRealTimers();
});

/** 挂一份按键提示，返回出提示的函数与此刻显示的文字（收起时为 null） */
function mountOsd() {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  let show: (message: OsdMessage) => void = () => {};
  function Probe() {
    const osd = useVideoOsd();
    show = osd.show;
    const text = osd.message && 'key' in osd.message ? osd.message.key : '';
    return <VideoOsdView text={text} shown={osd.shown} belowTitle={false} />;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => root.render(<Probe />));
  const shown = () => {
    const view = container.querySelector('[role="status"]');
    return view?.hasAttribute('data-shown') ? view.textContent : null;
  };
  return { show: (message: OsdMessage) => act(() => show(message)), shown };
}

describe('按键提示', () => {
  it('出现后约一秒收起', () => {
    const { show, shown } = mountOsd();
    expect(shown()).toBeNull();
    show({ key: 'video.back' });
    expect(shown()).toBe('video.back');
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(shown()).toBe('video.back');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(shown()).toBeNull();
  });

  it('连按时换成新的一条并重新计时，不在上一条的时限到了就收起', () => {
    const { show, shown } = mountOsd();
    show({ key: 'video.back' });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    show({ key: 'video.forward' });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(shown()).toBe('video.forward');
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(shown()).toBeNull();
  });
});
