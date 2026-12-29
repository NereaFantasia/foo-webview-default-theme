// @vitest-environment jsdom
import { getDefaultStore } from 'jotai';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { VideoTile, type VideoScrub } from '../../../../src/library/cover-tile/VideoTile.tsx';

/** jsdom 没有 PointerEvent：带上 pointerType 的鼠标事件 */
class FakePointerEvent extends MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

const SHOTS = {
  sheets: ['https://i0.hdslb.com/a.jpg'],
  columns: 10,
  rows: 10,
  width: 160,
  height: 90,
  times: [0, 10, 20, 30],
};

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

describe('VideoTile 悬停预览', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeAll(async () => {
    await import('../../../../src/library/cover-tile/VideoTile.tsx');
  }, 60_000);

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  function mount(scrub: VideoScrub) {
    act(() =>
      root.render(
        createElement(VideoTile, {
          art: null,
          title: '视频',
          duration: '0:40',
          parts: null,
          avatar: null,
          byline: 'UP 主',
          plays: null,
          when: null,
          scrub,
          onOpen: () => {},
          onMenu: () => {},
          onDragStart: () => {},
        }),
      ),
    );
    const frame = host.querySelector('button')?.parentElement;
    if (!frame) throw new Error('没有渲染出画面');
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 400, 225);
    const pointer = (type: string, x: number, pointerType = 'mouse') =>
      act(() => {
        frame.dispatchEvent(new FakePointerEvent(type, { bubbles: true, clientX: x, pointerType }));
      });
    return { frame, pointer };
  }

  it('扫过时不取缩略图；停满 300 毫秒才取，之后按鼠标横向位置换成那一处的画面，移开换回封面', async () => {
    const load = vi.fn(async () => SHOTS);
    const { frame, pointer } = mount({ load, seconds: 40 });
    pointer('pointerover', 100);
    await act(() => vi.advanceTimersByTimeAsync(200));
    pointer('pointerout', 100);
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(load).not.toHaveBeenCalled();

    pointer('pointerover', 100);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(load).toHaveBeenCalledTimes(1);
    // 400 宽的画面，横向 250 处是全长的 62.5%，即 25 秒，落在 20 秒那一格（第 3 格）
    pointer('pointermove', 250);
    const sheet = frame.querySelector<HTMLImageElement>('button > div img');
    expect(sheet?.src).toBe(SHOTS.sheets[0]);
    // 拼图 10 列，第 3 格在它左边两格之后
    expect(sheet?.style.transform).toMatch(/^translate\(-20%, -?0%\)$/);
    pointer('pointerout', 250);
    expect(frame.querySelector('button > div')).toBeNull();
  });

  it('触摸与笔不预览', async () => {
    const load = vi.fn(async () => SHOTS);
    const { pointer } = mount({ load, seconds: 40 });
    pointer('pointerover', 100, 'touch');
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(load).not.toHaveBeenCalled();
  });
});

describe('VideoTile 的合集标记与截断提示', () => {
  let host: HTMLDivElement;
  let root: Root;
  const t = getDefaultStore().get(translateAtom);

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  function mount(extra: { onSeries?: () => void } = {}) {
    const onOpen = vi.fn();
    act(() =>
      root.render(
        createElement(VideoTile, {
          art: null,
          title: '很长的视频标题',
          duration: '0:40',
          parts: null,
          avatar: null,
          byline: 'UP 主',
          plays: '1万次播放',
          when: null,
          onOpen,
          onMenu: () => {},
          onDragStart: () => {},
          ...extra,
        }),
      ),
    );
    return onOpen;
  }

  it('属于合集时出「合集」标记，点它只打开合集、不起播；不属于时没有', () => {
    const onSeries = vi.fn();
    const onOpen = mount({ onSeries });
    const badge = [...host.querySelectorAll('button')].find(
      (node) => node.textContent === t('online.video.series'),
    );
    act(() => badge?.click());
    expect(onSeries).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    mount();
    expect(host.textContent).not.toContain(t('online.video.series'));
  });

  it('画面不出提示，标题带着全文，排不下时由共用提示出', () => {
    mount();
    expect(host.querySelector('button')?.closest('[title], [data-tip]')).toBeNull();
    const title = host.querySelector('[data-tip]');
    expect(title?.getAttribute('data-tip')).toBe('很长的视频标题');
    expect(title?.textContent).toBe('很长的视频标题');
  });
});
