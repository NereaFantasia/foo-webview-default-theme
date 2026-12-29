// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoInfoModel } from '../../../src/video/VideoInfo.tsx';
import { TITLE_CLOSE_MS, TITLE_OPEN_MS, VideoTitle } from '../../../src/video/VideoTitle.tsx';
import { makeTrack } from '../../fixtures/tracks.ts';

/** jsdom 没有 PointerEvent：带上 pointerType 的鼠标事件 */
class FakePointerEvent extends MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

/** 本地视频，只有日期标签：卡里只有数据行，不渲染要服务的署名链接 */
const DATED: VideoInfoModel = {
  track: makeTrack({ artists: [], date: '2019' }),
  online: null,
  info: null,
};

describe('视频页标题的信息卡', () => {
  let host: HTMLDivElement;
  let outside: HTMLDivElement;
  let root: Root;

  beforeAll(async () => {
    await import('../../../src/video/VideoTitle.tsx');
  }, 60_000);

  beforeEach(() => {
    vi.useFakeTimers();
    // jsdom 没有 matchMedia（Fluent 对话框的动效要用）
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: false,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }));
    // jsdom 没有 Web Animations：对话框的进出场立即播完
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: () => ({
        finished: Promise.resolve(),
        currentTime: 0,
        playState: 'finished',
        cancel() {},
        pause() {},
        play() {},
        finish() {},
        persist() {},
        commitStyles() {},
        updatePlaybackRate() {},
        addEventListener() {},
        removeEventListener() {},
      }),
    });
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    outside = document.createElement('div');
    document.body.append(host, outside);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    outside.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'animate');
  });

  function mount(model: VideoInfoModel | null, active = true) {
    act(() =>
      root.render(
        createElement(VideoTitle, {
          title: '演唱会',
          model,
          duration: 600,
          onSeek: () => {},
          onPlaySong: async () => true,
          onPlaySeries: async () => true,
          active,
        }),
      ),
    );
    return host.querySelector('button');
  }
  const pointer = (type: string, target: Element, related: Element | null) =>
    act(() => {
      target.dispatchEvent(new FakePointerEvent(type, { bubbles: true, relatedTarget: related }));
    });
  const wait = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  /** 等对话框的退场播完卸掉 */
  const settle = () =>
    act(async () => {
      await vi.runAllTimersAsync();
    });
  const card = () => document.querySelector('[data-video-info]');

  it('除了标题没有别的信息时只是文字，没有键与箭头', () => {
    expect(mount({ ...DATED, track: makeTrack({ artists: [''], date: '' }) })).toBeNull();
    expect(mount(null)).toBeNull();
    expect(host.textContent).toBe('演唱会');
  });

  it('悬停满 400 毫秒才弹出；移出标题 300 毫秒后关上', () => {
    const title = mount(DATED);
    if (!title) throw new Error('没有标题键');
    pointer('pointerover', title, outside);
    wait(TITLE_OPEN_MS - 1);
    expect(title.getAttribute('aria-expanded')).toBe('false');
    wait(1);
    expect(title.getAttribute('aria-expanded')).toBe('true');
    expect(card()?.textContent).toContain('2019');
    pointer('pointerout', title, outside);
    wait(TITLE_CLOSE_MS - 1);
    expect(title.getAttribute('aria-expanded')).toBe('true');
    wait(1);
    expect(title.getAttribute('aria-expanded')).toBe('false');
  });

  it('指针从标题移进卡里不关，离开卡后照样 300 毫秒关上', () => {
    const title = mount(DATED);
    if (!title) throw new Error('没有标题键');
    pointer('pointerover', title, outside);
    wait(TITLE_OPEN_MS);
    const surface = card();
    if (!surface) throw new Error('没有弹出信息卡');
    pointer('pointerout', title, surface);
    pointer('pointerover', surface, title);
    wait(TITLE_CLOSE_MS * 3);
    expect(title.getAttribute('aria-expanded')).toBe('true');
    pointer('pointerout', surface, outside);
    wait(TITLE_CLOSE_MS);
    expect(title.getAttribute('aria-expanded')).toBe('false');
  });

  const modal = () => document.querySelector('[role="dialog"][data-video-info]');
  const escape = () =>
    act(() => {
      (modal() ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

  it('点标题打开模态卡：背后有遮罩，移开不关；按 Esc 关上，焦点回到标题', async () => {
    const title = mount(DATED);
    if (!title) throw new Error('没有标题键');
    act(() => title.click());
    expect(modal()?.getAttribute('aria-modal')).toBe('true');
    expect(document.querySelector('.fui-DialogSurface__backdrop')).not.toBeNull();
    expect(title.getAttribute('aria-expanded')).toBe('true');
    pointer('pointerout', title, outside);
    wait(TITLE_CLOSE_MS * 3);
    expect(modal()).not.toBeNull();
    escape();
    await settle();
    expect(modal()).toBeNull();
    expect(title.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(title);
  });

  it('悬停弹出的预览卡没有遮罩；点标题升成模态卡，再点标题关上', async () => {
    const title = mount(DATED);
    if (!title) throw new Error('没有标题键');
    pointer('pointerover', title, outside);
    wait(TITLE_OPEN_MS);
    expect(card()).not.toBeNull();
    expect(modal()).toBeNull();
    expect(document.querySelector('.fui-DialogSurface__backdrop')).toBeNull();
    act(() => title.click());
    expect(modal()).not.toBeNull();
    act(() => title.click());
    await settle();
    expect(modal()).toBeNull();
    expect(title.getAttribute('aria-expanded')).toBe('false');
  });

  it('卡的第一块是完整标题：预览卡里点它升成模态卡，模态卡里点它关上', async () => {
    const title = mount(DATED);
    if (!title) throw new Error('没有标题键');
    pointer('pointerover', title, outside);
    wait(TITLE_OPEN_MS);
    const full = card()?.querySelector('[data-video-title-text]')?.closest('button');
    if (!full) throw new Error('卡里没有完整标题');
    expect(full.textContent).toBe('演唱会');
    act(() => full.click());
    const inModal = modal()?.querySelector('[data-video-title-text]')?.closest('button');
    if (!inModal) throw new Error('没有升成模态卡');
    act(() => inModal.click());
    await settle();
    expect(modal()).toBeNull();
    expect(document.activeElement).toBe(title);
  });

  it('模态卡开着时离开视频页，卡当即关上，回来时不再自己打开', async () => {
    const title = mount(DATED);
    if (!title) throw new Error('没有标题键');
    act(() => title.click());
    expect(modal()).not.toBeNull();
    mount(DATED, false);
    expect(title.getAttribute('aria-expanded')).toBe('false');
    await settle();
    expect(card()).toBeNull();
    mount(DATED, true);
    expect(card()).toBeNull();
  });
});
