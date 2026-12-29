// @vitest-environment jsdom
import type { MediaContainerTrack } from 'foo-webview-sdk/bridge';
import { Provider } from 'jotai/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import type { Store } from '../../../src/kit/store.ts';
import {
  useVideoStatsToggle,
  VideoStatsOverlay,
  type VideoStatsToggle,
} from '../../../src/video/VideoStats.tsx';
import { flush, startPlayingTrack } from '../../fixtures/playingTrack.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

/** 画面状态可改的 1920×1080 视频，占 1160×653 的视口；已缓冲 0–14 s 与 20–30 s 两段 */
function fakeVideo() {
  const media = { now: 10.28, dropped: 3, total: 1200, rate: 1 };
  const video = document.createElement('video');
  const ranges = [
    [0, 14],
    [20, 30],
  ] as const;
  Object.defineProperties(video, {
    clientWidth: { value: 1160 },
    clientHeight: { value: 653 },
    videoWidth: { value: 1920 },
    videoHeight: { value: 1080 },
    currentTime: { get: () => media.now },
    playbackRate: { get: () => media.rate },
    buffered: {
      value: {
        length: ranges.length,
        start: (index: number) => ranges[index]?.[0],
        end: (index: number) => ranges[index]?.[1],
      },
    },
    getVideoPlaybackQuality: {
      value: () => ({ droppedVideoFrames: media.dropped, totalVideoFrames: media.total }),
    },
  });
  return { video, media };
}

/** store 是播放服务所在的那一份，给音频的编码与参数；不给时没有正在播的曲目 */
function mountOverlay(track: MediaContainerTrack | null, store?: Store) {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const { video, media } = fakeVideo();
  const clock = { seconds: 7.2 };
  const onClose = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  // 章节从 3 s 起、音画同步把画面提前 50 ms：跟随器的目标是宿主位置加 3.05 s
  const overlay = (
    <VideoStatsOverlay
      findVideo={() => video}
      clock={{ position: () => clock.seconds }}
      offset={3.05}
      track={track}
      belowTitle={false}
      onClose={onClose}
    />
  );
  act(() => root.render(store ? <Provider store={store}>{overlay}</Provider> : overlay));
  onTestFinished(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });
  const rows = () =>
    Object.fromEntries(
      [...container.querySelectorAll('dt')].map((term) => [
        term.textContent,
        term.nextElementSibling?.textContent,
      ]),
    );
  return { container, rows, media, clock, onClose };
}

describe('统计信息浮层', () => {
  it('成对的量合在一行；解码帧率按两次读数之间的新帧算，每秒刷新', () => {
    const view = mountOverlay({
      id: '1',
      type: 'video',
      codec: 'V_MPEGH/ISO/HEVC',
      codecs: 'hvc1.2.4.L150.90',
      width: 3840,
      height: 2160,
      frameRate: 23.976,
      bitrate: 8_123_456,
      colorPrimaries: 9,
      colorTransfer: 16,
      colorMatrix: 9,
      bitDepth: 10,
      fullRange: false,
    });
    expect(view.rows()).toEqual({
      'Viewport / Frames': '1160×653*1 / 3 dropped of 1,200',
      // 只有一次读数，还算不出解码帧率
      'Current / Source resolution': '1920×1080 / 3840×2160@23.976',
      // 没有正在播的曲目，音频编码缺省
      Codecs: 'H.265 (hvc1.2.4.L150.90) / —',
      Bitrate: '8,123 kbps / —',
      Color: 'bt2020 / smpte2084 / bt2020nc',
      'Bit depth / Range': '10 bit / Limited',
      'Correction speed': '1.000×',
      // 画面 10.28 s，目标 7.2 + 3.05 = 10.25 s：设的同步偏移不算进偏差
      'A/V drift': '+30 ms',
      'Buffered ahead': '3.7 s',
    });

    // 跟随器在追偏差，画面放慢了一点
    Object.assign(view.media, { now: 11.238, dropped: 5, total: 1224, rate: 0.97 });
    view.clock.seconds = 8.2;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(view.rows()).toMatchObject({
      'Viewport / Frames': '1160×653*1 / 5 dropped of 1,224',
      'Current / Source resolution': '1920×1080@24 / 3840×2160@23.976',
      'Correction speed': '0.970×',
      'A/V drift': '-12 ms',
      'Buffered ahead': '2.8 s',
    });
  });

  it('视频轨缺的项写破折号或不列；当前位置不在已缓冲的区间里时缓冲余量为 0', () => {
    const view = mountOverlay({
      id: 'online',
      type: 'video',
      codec: 'avc1',
      colorPrimaries: 2,
      colorTransfer: 18,
    });
    view.media.now = 16;
    view.clock.seconds = 12.95;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(view.rows()).toEqual({
      'Viewport / Frames': '1160×653*1 / 3 dropped of 1,200',
      // 暂停时没有新解出的帧，不写帧率
      'Current / Source resolution': '1920×1080 / —',
      Codecs: 'H.264 / —',
      // 原色 2 是未指定
      Color: '— / arib-std-b67 / —',
      'Correction speed': '1.000×',
      'A/V drift': '0 ms',
      'Buffered ahead': '0.0 s',
    });
  });

  it('音频的编码、码率、采样率与声道取正在播的曲目', async () => {
    const playing = await startPlayingTrack();
    playing.play(makeTrack({ codec: 'AAC', bitrate: 192, sampleRate: 44100, channels: 2 }));
    await flush();
    const view = mountOverlay(
      { id: '1', type: 'video', codec: 'avc1', bitrate: 2_500_000 },
      playing.store,
    );
    expect(view.rows()).toMatchObject({
      Codecs: 'H.264 / AAC',
      Bitrate: '2,500 kbps / 192 kbps',
      'Sample rate / Channels': '44.1 kHz / 2',
    });
  });

  it('右上角的关闭键关掉统计信息', () => {
    const view = mountOverlay(null);
    const close = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Close statistics"]',
    );
    act(() => close?.click());
    expect(view.onClose).toHaveBeenCalledOnce();
  });

  it('开关记住：重开视频页时浮层仍按上次的选择', () => {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    const saved = new Map<string, string>();
    installPrefStorage({
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
    });
    onTestFinished(() => installPrefStorage(null));
    let toggle: VideoStatsToggle | null = null;
    function Probe() {
      toggle = useVideoStatsToggle();
      return null;
    }
    const mount = () => {
      const root = createRoot(document.createElement('div'));
      act(() => root.render(<Probe />));
      return root;
    };

    const first = mount();
    expect(toggle).toMatchObject({ shown: false });
    act(() => toggle?.set(true));
    expect(toggle).toMatchObject({ shown: true });
    act(() => first.unmount());

    const second = mount();
    expect(toggle).toMatchObject({ shown: true });
    act(() => second.unmount());
  });
});
