// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AnimatedCoverImage } from '../../../src/covers/AnimatedCoverImage.tsx';
import { startAnimatedCover } from '../../../src/covers/animatedCover.ts';
import { MotionVideo } from '../../../src/covers/MotionCover.tsx';
import { startPlayback } from '../../../src/playback/playback.ts';
import { foundCover } from '../../fixtures/coverArt.ts';
import { gif } from '../../fixtures/imageBytes.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { hostArtwork } from '../../fixtures/trackArtwork.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 6; turn += 1) await flush();
  });

it('暂停时不画动图，露出下面的静态封面；恢复播放再画', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const fake = installFakeHost();
  fake.answer('artwork.getFb2kUrlByPath', (params) => foundCover(String(params['path'])));
  const store = createStore();
  const playback = startPlayback(store, fake.fb);
  // jsdom 没有 `URL.createObjectURL`
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = () => 'blob:animated';
  URL.revokeObjectURL = () => {};
  const service = startAnimatedCover(store, {
    artwork: hostArtwork(store, fake.fb),
    request: async () =>
      new Response(new Uint8Array(gif(2)), { headers: { 'content-type': 'image/gif' } }),
    storage: null,
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  // 先卸载再收服务：服务清空动图时，留在原地的根不该再重画
  onTestFinished(() => {
    act(() => root.unmount());
    service.dispose();
    playback.dispose();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    host.remove();
  });
  await playback.ready;
  await flush();
  act(() =>
    root.render(
      <Provider store={store}>
        <AnimatedCoverImage layout="fill" fit="cover" />
      </Provider>,
    ),
  );
  fake.emit('playback:trackChanged', makeTrack());
  await settled();
  expect(host.querySelector('img[data-animated-cover]')).not.toBeNull();

  fake.emit('playback:paused', { paused: true });
  await settled();
  expect(host.querySelector('img[data-animated-cover]')).toBeNull();

  fake.emit('playback:paused', { paused: false });
  await settled();
  expect(host.querySelector('img[data-animated-cover]')).not.toBeNull();
});

it('短片能播放后才显示，暂停时停在当前画面，出错时撤掉', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 没有实现播放，按元素自己的状态记
  const running = new Set<EventTarget>();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (
    this: HTMLMediaElement,
  ) {
    running.add(this);
  });
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    running.delete(this);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
    play.mockRestore();
    pause.mockRestore();
  });
  const show = (paused: boolean) =>
    act(() => root.render(<MotionVideo src="a.mp4" paused={paused} layout="fill" fit="cover" />));
  const video = () => host.querySelector('video');
  show(false);
  const shown = video();
  if (!shown) throw new Error('没有短片');
  expect(running.has(shown)).toBe(true);
  expect(shown.dataset['ready']).toBeUndefined();
  act(() => void shown.dispatchEvent(new Event('canplay')));
  expect(shown.dataset['ready']).toBe('true');

  show(true);
  expect(video()).toBe(shown);
  expect(running.has(shown)).toBe(false);
  show(false);
  expect(running.has(shown)).toBe(true);

  act(() => void shown.dispatchEvent(new Event('error')));
  expect(video()).toBeNull();
});
