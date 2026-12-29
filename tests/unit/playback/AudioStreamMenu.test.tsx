// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished } from 'vitest';
import { bindService } from '../../../src/kit/serviceKey.ts';
import { serviceMap, ServicesContext } from '../../../src/kit/useService.ts';
import { AudioStreamButton } from '../../../src/playback/AudioStreamMenu.tsx';
import {
  audioStreamsKey,
  startAudioStreams,
  type AudioStream,
} from '../../../src/playback/audioStreams.ts';
import { stringParam } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function stream(index: number): AudioStream {
  return { index, default: index === 0, selected: index === 0, info: {} };
}

/** 渲染视频页上的键，宿主对任何文件都答 `count` 路流；返回键在不在与宿主收到的查询 */
async function renderKey(track: ReturnType<typeof makeTrack>, count: number) {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const host = installFakeHost();
  // 替身的 window 只有原生桥，菜单渲染时要监听窗口尺寸
  Object.assign(window, { addEventListener() {}, removeEventListener() {} });
  host.answer('audio.getAudioStreams', (params) => ({
    success: true,
    path: stringParam(params, 'path'),
    streams: Array.from({ length: count }, (_, index) => stream(index)),
  }));
  const store = createStore();
  const service = startAudioStreams(store, host.fb);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    service.dispose();
    container.remove();
  });
  await act(async () => {
    root.render(
      <Provider store={store}>
        <ServicesContext value={serviceMap([bindService(audioStreamsKey, service)])}>
          <AudioStreamButton track={atom(track)} />
        </ServicesContext>
      </Provider>,
    );
    for (let turn = 0; turn < 4; turn += 1) await flush();
  });
  return {
    shown: container.querySelector('button[aria-haspopup="menu"]') !== null,
    queried: host.callsTo('audio.getAudioStreams'),
  };
}

describe('音频流入口何时出现', () => {
  it('本地文件有两路及以上才出现，按去掉章节后缀的文件查询', async () => {
    const track = makeTrack({ path: 'file://E:/Videos/two-audio.mkv', subsong: 2 });
    const result = await renderKey(track, 2);
    expect(result.shown).toBe(true);
    expect(result.queried).toEqual([{ path: 'E:/Videos/two-audio.mkv' }]);
  });

  it.each([1, 0])('宿主答 %i 路流（单流、没有流信息）时不出现', async (count) => {
    const track = makeTrack({ path: 'file://E:/Videos/one-audio.mkv' });
    expect((await renderKey(track, count)).shown).toBe(false);
  });

  it('在线曲目不查询、不出现', async () => {
    const path = 'http://127.0.0.1:51234/music/stream/wy/7.mp3?q=320k';
    const result = await renderKey(makeTrack({ path }), 2);
    expect(result.shown).toBe(false);
    expect(result.queried).toEqual([]);
  });
});
