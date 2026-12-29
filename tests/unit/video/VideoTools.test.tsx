// @vitest-environment jsdom
import { atom, createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { VideoPlayback } from '../../../src/video/videoContext.ts';
import type { OsdMessage } from '../../../src/video/VideoOsd.tsx';
import { startVideo } from '../../../src/video/videoService.ts';
import { useVideoTools, type VideoTools } from '../../../src/video/VideoTools.tsx';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const PLAYBACK: VideoPlayback = {
  connected: true,
  playing: true,
  canSeek: true,
  position: 83,
  duration: 600,
  title: 'Movie: Part 1',
  cover: null,
  file: 'E:\\Videos\\Movie.mkv',
  opened: 1,
  resuming: false,
  stalled: false,
  volume: 50,
  muted: false,
};

/**
 * 画面 4×2、停在 1:23.4 的视频。jsdom 不实现 canvas，换成记下画布尺寸、编出三个字节的替身；
 * jsdom 的 Blob 读不出字节，替身给它补上
 */
function mountTools(
  options: {
    readonly playing?: boolean;
    readonly frameRate?: number;
    /** 给了就让画面按这个间隔出帧，单位秒 */
    readonly frameInterval?: number;
  } = {},
) {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const host = installFakeHost();
  const sizes: [number, number][] = [];
  const restore = ['getContext', 'toBlob'].map((name) => {
    const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, name);
    return () => {
      if (original) Object.defineProperty(HTMLCanvasElement.prototype, name, original);
    };
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value(this: HTMLCanvasElement) {
      sizes.push([this.width, this.height]);
      return { drawImage: () => {} };
    },
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value(done: (blob: Blob | null) => void) {
      const png = new Blob();
      Object.defineProperty(png, 'arrayBuffer', {
        value: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer),
      });
      done(png);
    },
  });
  const surface = document.createElement('div');
  const video = document.createElement('video');
  Object.defineProperty(video, 'videoWidth', { value: 4 });
  Object.defineProperty(video, 'videoHeight', { value: 2 });
  Object.defineProperty(video, 'currentTime', { value: 83.4 });
  surface.append(video);
  const interval = options.frameInterval;
  if (interval) {
    let next = 0;
    Object.defineProperty(video, 'requestVideoFrameCallback', {
      value: (callback: VideoFrameRequestCallback) => {
        const mediaTime = next;
        next += interval;
        const frame = {
          mediaTime,
          presentationTime: 0,
          expectedDisplayTime: 0,
          presentedFrames: 0,
          width: 4,
          height: 2,
        };
        setTimeout(() => act(() => callback(0, frame)));
        return 1;
      },
    });
    Object.defineProperty(video, 'cancelVideoFrameCallback', { value: () => {} });
  }
  const notes: OsdMessage[] = [];
  const store = createStore();
  const service = startVideo(store, atom(null));
  // 源与容器报的帧率只在播放视频时才有，这里直接给视频状态
  const state =
    options.frameRate || interval
      ? atom({
          ...store.get(service.state),
          path: PLAYBACK.file,
          track: {
            id: '1',
            type: 'video' as const,
            codec: 'avc1',
            ...(options.frameRate ? { frameRate: options.frameRate } : {}),
          },
        })
      : service.state;
  let tools: VideoTools | null = null;
  function Probe() {
    tools = useVideoTools({
      bindings: {
        service: { ...service, state },
        playback: atom({ ...PLAYBACK, playing: options.playing ?? true }),
        toggle: () => {},
      },
      chapters: { position: 83, duration: 600, seekTo: () => {}, seekBy: () => {} },
      surface: { current: surface },
      notify: (message) => notes.push(message),
      onDialogClosed: () => {},
    });
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  onTestFinished(() => {
    act(() => root.unmount());
    service.dispose();
    for (const undo of restore) undo();
  });
  const save = () => {
    if (!tools) throw new Error('工具没有挂上');
    tools.saveFrame();
  };
  const step = (direction: -1 | 1) => {
    if (!tools) throw new Error('工具没有挂上');
    tools.stepFrame(direction);
  };
  return { host, sizes, notes, save, step };
}

describe('将当前画面另存为', () => {
  it('选好位置后把点下时的那一帧按原始分辨率写成 PNG，缺省文件名是片名加画面所在的时刻，写完出提示', async () => {
    const { host, sizes, notes, save } = mountTools();
    host.answer('dialog.saveFile', {
      success: true,
      canceled: false,
      filePath: 'C:\\Users\\me\\Pictures\\a.png',
    });
    host.answer('file.write', { success: true, bytesWritten: 3 });
    save();
    await vi.waitFor(() => expect(notes).toEqual([{ key: 'video.frameSaved' }]));
    expect(sizes).toEqual([[4, 2]]);
    expect(host.callsTo('dialog.saveFile')).toEqual([
      expect.objectContaining({
        defaultName: 'Movie_ Part 1 1.23.png',
        filters: [expect.objectContaining({ extensions: ['png'] })],
      }),
    ]);
    expect(host.callsTo('file.write')).toEqual([
      { path: 'C:\\Users\\me\\Pictures\\a.png', content: 'base64:AQID', encoding: 'binary' },
    ]);
  });

  it('取消时不写、不出提示；写入失败时出失败的提示', async () => {
    const { host, notes, save } = mountTools();
    host.answer('dialog.saveFile', { success: true, canceled: true, filePath: '' });
    save();
    await vi.waitFor(() => expect(host.callsTo('dialog.saveFile')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.callsTo('file.write')).toEqual([]);
    expect(notes).toEqual([]);

    host.answer('dialog.saveFile', { success: true, canceled: false, filePath: 'C:\\a.png' });
    host.answer('file.write', hostFailure('PERMISSION_DENIED'));
    save();
    await vi.waitFor(() => expect(notes).toEqual([{ key: 'video.saveFrameFailed' }]));
  });
});

describe('逐帧', () => {
  it('暂停时走一帧，提示写走到第几帧与共几帧；容器没报帧率时只写方向', () => {
    const counted = mountTools({ playing: false, frameRate: 25 });
    counted.step(1);
    counted.step(-1);
    // 停在 83 秒，每秒 25 帧，全长 600 秒
    expect(counted.notes).toEqual([
      { key: 'video.osdFrame', params: { n: 2077, total: 15000 } },
      { key: 'video.osdFrame', params: { n: 2075, total: 15000 } },
    ]);
    const plain = mountTools({ playing: false });
    plain.step(1);
    expect(plain.notes).toEqual([{ key: 'video.frameForward' }]);
  });

  it('容器没报帧率时，播放中量出帧率后照样写第几帧与共几帧', async () => {
    const measured = mountTools({ playing: false, frameInterval: 1 / 24 });
    // 量满之前帧率未知，只写方向；量出每秒 24 帧之后写帧号
    await vi.waitFor(() => {
      measured.notes.length = 0;
      measured.step(1);
      expect(measured.notes).toEqual([
        { key: 'video.osdFrame', params: { n: 1994, total: 14400 } },
      ]);
    });
  });
});
