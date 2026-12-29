// @vitest-environment jsdom
import { Activity, act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  followStalled,
  isStalled,
  useVideoElement,
  type VideoElementStatus,
} from '../../../src/video/useVideoElement.ts';
import { entries, resetEventLog } from '../../../src/diagnostics/eventLog.ts';
import type { HostEvent, HostEventPayload } from '../../fixtures/fakeHost.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const HAVE_CURRENT_DATA = 2;
const HAVE_FUTURE_DATA = 3;

describe('视频元素是否卡住', () => {
  it('在走且没有后续数据才算卡住', () => {
    expect(isStalled({ paused: false, readyState: HAVE_CURRENT_DATA })).toBe(true);
    expect(isStalled({ paused: false, readyState: HAVE_FUTURE_DATA })).toBe(false);
  });

  it('暂停着不算卡住：fb2k 暂停与对时跳转期间跟随器都先暂停元素', () => {
    expect(isStalled({ paused: true, readyState: 0 })).toBe(false);
    expect(isStalled({ paused: true, readyState: HAVE_CURRENT_DATA })).toBe(false);
  });
});

describe('缓冲状态的跟随', () => {
  it('已出画面后卡住进入缓冲，数据回来或元素暂停时回到就绪', () => {
    expect(followStalled('ready', true)).toBe('buffering');
    expect(followStalled('buffering', false)).toBe('ready');
    expect(followStalled('ready', false)).toBe('ready');
    expect(followStalled('buffering', true)).toBe('buffering');
  });

  it('加载中、失败与不支持不因等待而改变', () => {
    for (const status of ['loading', 'failed', 'unsupported'] satisfies VideoElementStatus[]) {
      expect(followStalled(status, true)).toBe(status);
      expect(followStalled(status, false)).toBe(status);
    }
  });
});

const STREAM = 'http://127.0.0.1:5000/video.webm';
const FILE = 'E:\\video.webm';
const MISSING_MEDIA_PROPS = ['srcObject', 'error'] as const;

interface Source {
  readonly path: string;
  readonly offset: number;
  /** 宿主打开曲目的次数：每报一次换曲加一 */
  readonly opened?: number;
  /** 宿主在原位重开同一首、页面按住进度期间 */
  readonly resuming?: boolean;
  /** 宿主报播放中、声音却没在走 */
  readonly stalled?: boolean;
  /** 换源时留着上一帧；缺省为 true */
  readonly keepFrame?: boolean;
  readonly onSwitch?: (ready: boolean) => void;
}

/** 元素的装载进度与画面宽度：jsdom 不解码，`load()` 时归零，测试里手动推进 */
const media = { readyState: 0, videoWidth: 0 };

function Stage({ active, source }: { readonly active: boolean; readonly source: Source }) {
  const ref = useRef<HTMLVideoElement>(null);
  const status = useVideoElement(ref, source.path, source.offset, {
    opened: source.opened ?? 0,
    resuming: source.resuming ?? false,
    stalled: source.stalled ?? false,
    keepFrame: source.keepFrame ?? true,
    onSwitch: source.onSwitch,
    active,
    retry: 0,
  });
  return createElement('video', { ref, 'data-status': status });
}

const CANVAS = Object.getOwnPropertyDescriptors(HTMLCanvasElement.prototype);

/** jsdom 没有画布：换成给定的 getContext 与 toDataURL，测试结束时还原 */
function stubCanvas(context: () => object | null, url = ''): void {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: context,
    configurable: true,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
    value: () => url,
    configurable: true,
  });
  onTestFinished(() => {
    for (const name of ['getContext', 'toDataURL'] as const) {
      const original = CANVAS[name];
      if (original) Object.defineProperty(HTMLCanvasElement.prototype, name, original);
    }
  });
}

/** 把原型上的属性换成读 `media` 的 getter，测试结束时还原 */
function stubMediaProp(target: object, name: keyof typeof media): void {
  const original = Object.getOwnPropertyDescriptor(target, name);
  Object.defineProperty(target, name, { get: () => media[name], configurable: true });
  onTestFinished(() => {
    if (original) Object.defineProperty(target, name, original);
  });
}

/** 挂上视频画面；`show` 按迷你播放器的做法用 Activity 藏起或显示主窗，`active` 是视频页在不在前台 */
async function mountStage() {
  media.readyState = 0;
  media.videoWidth = 0;
  stubMediaProp(HTMLMediaElement.prototype, 'readyState');
  stubMediaProp(HTMLVideoElement.prototype, 'videoWidth');
  // 读不出画面时换源不留帧
  stubCanvas(() => null);
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const host = installFakeHost();
  host.answer('media.getStreamUrl', {
    success: true,
    url: STREAM,
    mimeType: 'video/webm',
    size: 1,
  });
  // jsdom 没有实现媒体元素的 srcObject、error、装载与暂停；前两项在浏览器里缺省为 null
  for (const name of MISSING_MEDIA_PROPS) {
    Object.defineProperty(HTMLMediaElement.prototype, name, { value: null, configurable: true });
  }
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {
    media.readyState = 0;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let mounted = true;
  const unmount = () => {
    if (mounted) act(() => root.unmount());
    mounted = false;
  };
  onTestFinished(() => {
    unmount();
    container.remove();
    vi.restoreAllMocks();
    for (const name of MISSING_MEDIA_PROPS)
      Reflect.deleteProperty(HTMLMediaElement.prototype, name);
  });
  const settle = async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((done) => setTimeout(done, 0));
  };
  const show = (visible: boolean, active = true, source: Source = { path: FILE, offset: 0 }) =>
    act(async () => {
      root.render(
        createElement(Activity, {
          mode: visible ? 'visible' : 'hidden',
          children: createElement(Stage, { active, source }),
        }),
      );
      await settle();
    });
  await show(true);
  const video = container.querySelector('video');
  if (!video) throw new Error('没有渲染出 video 元素');
  /** 元素装载完成、出了画面 */
  const loaded = () =>
    act(async () => {
      media.readyState = 4;
      media.videoWidth = 320;
      video.dispatchEvent(new Event('loadedmetadata'));
      video.dispatchEvent(new Event('loadeddata'));
      await settle();
    });
  const status = () => video.getAttribute('data-status');
  /** 宿主推送一个事件，等跟随器处理完 */
  const emit = <K extends HostEvent>(name: K, payload: HostEventPayload<K>) =>
    act(async () => {
      host.emit(name, payload);
      await settle();
    });
  return { host, video, show, unmount, loaded, status, emit, play };
}

describe('起播时的加载状态', () => {
  it('换到另一个视频文件时回到加载中，不带着上一个文件的就绪显示一块黑画面', async () => {
    const { show, loaded, status } = await mountStage();
    expect(status()).toBe('loading');
    await loaded();
    expect(status()).toBe('ready');
    await show(true, true, { path: 'E:\\other.webm', offset: 0 });
    expect(status()).toBe('loading');
  });

  it('换到别的视频时留着上一帧：新源出第一帧之前是换源中，出了第一帧回到就绪；不再留帧时回到加载中', async () => {
    const { video, show, loaded, status } = await mountStage();
    stubCanvas(() => ({ drawImage() {} }), 'data:image/jpeg;base64,AA');
    await loaded();
    await show(true, true, { path: 'E:/second.webm', offset: 0 });
    expect(status()).toBe('switching');
    expect(video.getAttribute('poster')).toBe('data:image/jpeg;base64,AA');
    await loaded();
    expect([status(), video.hasAttribute('poster')]).toEqual(['ready', false]);
    await show(true, true, { path: 'E:/third.webm', offset: 0 });
    expect(status()).toBe('switching');
    // 换到没有画面的曲目：丢掉留下的画面，之后的视频不先显示它
    await show(true, true, { path: 'E:/third.webm', offset: 0, keepFrame: false });
    expect([status(), video.hasAttribute('poster')]).toEqual(['loading', false]);
  });

  it('Apple 画质要等到对时结束且出现可见帧才确认，不能只看地址或元数据', async () => {
    const { video, show, loaded, status } = await mountStage();
    await loaded();
    const path = 'http://127.0.0.1:6001/music/video/am/mv_1.mp4?q=480';
    let result: boolean | undefined;
    await show(true, true, { path, offset: 0, onSwitch: (ok) => (result = ok) });
    expect(result).toBeUndefined();
    Object.defineProperty(video, 'seeking', { value: true, configurable: true });
    await loaded();
    expect(result).toBeUndefined();
    Object.defineProperty(video, 'seeking', { value: false });
    await act(async () => {
      video.dispatchEvent(new Event('seeked'));
    });
    expect([result, status()]).toEqual([true, 'ready']);
  });

  it('Apple 画质只读出音轨时，保留原画面等候回退', async () => {
    const { show, loaded, video, status } = await mountStage();
    stubCanvas(() => ({ drawImage() {} }), 'data:image/jpeg;base64,AA');
    await loaded();
    let result: boolean | undefined;
    await show(true, true, {
      path: 'http://127.0.0.1:6001/video.mp4',
      offset: 0,
      onSwitch: (ok) => (result = ok),
    });
    await act(async () => {
      media.readyState = 4;
      media.videoWidth = 0;
      video.dispatchEvent(new Event('loadeddata'));
    });
    expect([result, status(), video.hasAttribute('poster')]).toEqual([false, 'switching', true]);
  });

  it('同一文件换章节沿用已加载的资源，保持就绪', async () => {
    const { show, loaded, status } = await mountStage();
    await loaded();
    await show(true, true, { path: FILE, offset: 30 });
    expect(status()).toBe('ready');
  });
});

describe('声音没在走', () => {
  it('宿主报播放中、声音却没在走时元素不播，声音走起来才跟着播', async () => {
    const { show, loaded, emit, play } = await mountStage();
    await show(true, true, { path: FILE, offset: 0, stalled: true });
    await loaded();
    const playing = { state: 'playing' as const, position: 0, duration: 60, canSeek: true };
    await emit('playback:stateChanged', { ...playing, hostTime: Date.now() });
    await emit('playback:timeHighRes', { position: 0, hostTime: Date.now() });
    expect(play).not.toHaveBeenCalled();
    await show(true, true, { path: FILE, offset: 0, stalled: false });
    expect(play).toHaveBeenCalled();
  });
});

describe('视频画面藏起与卸载', () => {
  it('迷你播放器藏起主窗再回来：不重新签发地址，已加载的源留着', async () => {
    const { host, video, show } = await mountStage();
    expect(host.callsTo('media.getStreamUrl')).toHaveLength(1);
    expect(video.getAttribute('src')).toBe(STREAM);

    await show(false);
    expect(video.getAttribute('src')).toBe(STREAM);
    await show(true);
    expect(host.callsTo('media.getStreamUrl')).toHaveLength(1);
    expect(video.getAttribute('src')).toBe(STREAM);
  });

  it('视频页离开前台、离场没播完又退回来：不重新加载', async () => {
    const { host, video, show } = await mountStage();
    await show(true, false);
    expect(video.getAttribute('src')).toBe(STREAM);
    await show(true, true);
    expect(host.callsTo('media.getStreamUrl')).toHaveLength(1);
    expect(video.getAttribute('src')).toBe(STREAM);
  });

  it('视频页卸下时释放：源清空', async () => {
    const { video, unmount } = await mountStage();
    unmount();
    expect(video.hasAttribute('src')).toBe(false);
  });
});

describe('同一首重新开始', () => {
  it('宿主重开同一首（切换音频流、单曲循环）后按新的打开次数重新交源，画面接着走', async () => {
    const { show, loaded, emit, play } = await mountStage();
    await loaded();
    const playing = { state: 'playing' as const, position: 12, duration: 60, canSeek: true };
    await emit('playback:stateChanged', { ...playing, hostTime: Date.now() });
    expect(play).toHaveBeenCalled();
    // 跟随器每收到一次换曲都丢掉源的路径、停在最后一帧，路径与起点都没变时只有新的打开次数能让它接着走
    await emit('playback:trackChanged', makeTrack({ path: FILE, handle: FILE, duration: 60 }));
    play.mockClear();
    await show(true, true, { path: FILE, offset: 0, opened: 0 });
    await emit('playback:stateChanged', { ...playing, hostTime: Date.now() });
    expect(play).not.toHaveBeenCalled();
    await show(true, true, { path: FILE, offset: 0, opened: 1 });
    await emit('playback:stateChanged', { ...playing, hostTime: Date.now() });
    expect(play).toHaveBeenCalled();
  });

  it('暂停时宿主重开同一首（切换音频流）：元素跳回原处期间保留画面，跳完不停在加载中', async () => {
    const { video, show, loaded, emit, status } = await mountStage();
    await loaded();
    const paused = { state: 'paused' as const, position: 20, duration: 60, canSeek: true };
    await emit('playback:stateChanged', { ...paused, hostTime: Date.now() });
    await emit('playback:trackChanged', makeTrack({ path: FILE, handle: FILE, duration: 60 }));
    // 跳转期间元素只剩元数据，跳完才回到有画面数据
    media.readyState = 1;
    await show(true, true, { path: FILE, offset: 0, opened: 1 });
    expect(status()).toBe('ready');
    await act(async () => {
      media.readyState = 4;
      video.dispatchEvent(new Event('seeked'));
    });
    expect(status()).toBe('ready');
  });

  it('暂停时切换音频流：宿主重开时先从片头报起，画面不跟着跳到片头再跳回', async () => {
    const seeks: number[] = [];
    let time = 0;
    const original = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      get: () => time,
      set: (value: number) => {
        time = value;
        seeks.push(value);
      },
      configurable: true,
    });
    onTestFinished(() => {
      if (original) Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', original);
    });
    const { show, loaded, emit } = await mountStage();
    await loaded();
    const at = { duration: 60, canSeek: true };
    await emit('playback:stateChanged', {
      state: 'paused',
      position: 20,
      ...at,
      hostTime: Date.now(),
    });
    expect(time).toBe(20);
    seeks.length = 0;
    // 页面先按住进度，宿主随后在原位重开，次序同插件 `PlaybackCallback.cpp`：起播时报从片头播放，
    // 换曲回调之后才报换曲、跳回原处并暂停，跳回后进度不再推进
    await show(true, true, { path: FILE, offset: 0, opened: 0, resuming: true });
    await emit('playback:stateChanged', {
      state: 'playing',
      position: 0,
      ...at,
      hostTime: Date.now(),
    });
    await emit('playback:trackChanged', makeTrack({ path: FILE, handle: FILE, duration: 60 }));
    await emit('playback:stateChanged', {
      state: 'playing',
      position: 0,
      ...at,
      hostTime: Date.now(),
    });
    await show(true, true, { path: FILE, offset: 0, opened: 1, resuming: true });
    await emit('playback:seeked', { position: 20, hostTime: Date.now() });
    await emit('playback:stateChanged', {
      state: 'paused',
      position: 20,
      ...at,
      hostTime: Date.now(),
    });
    expect(seeks.filter((position) => position < 19)).toEqual([]);
    await show(true, true, { path: FILE, offset: 0, opened: 1, resuming: false });
    expect(seeks.filter((position) => position < 19)).toEqual([]);
    expect(time).toBe(20);
  });
});

describe('起播耗时', () => {
  it('网络地址的源从交源到出第一帧超过 0.6 秒时记进运行日志，本地文件不记', async () => {
    resetEventLog();
    vi.useFakeTimers({ toFake: ['performance'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { show, loaded } = await mountStage();
    vi.advanceTimersByTime(800);
    await loaded();
    await show(true, true, { path: 'http://127.0.0.1:5000/music/video/bl/a.mp4', offset: 0 });
    vi.advanceTimersByTime(800);
    await loaded();
    const slow = entries().filter((entry) => entry.event === 'frame.slow');
    expect(slow.map((entry) => [entry.tag, entry.fields])).toEqual([['media', { ms: 800 }]]);
  });
});
