// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { historyAtom } from '../../../../src/nav/navHistory.ts';
import { NowPlayingTitle } from '../../../../src/playback/now-playing/NowPlayingTitle.tsx';
import { startOnlineTracks } from '../../../../src/playback/onlineTracks.ts';
import { installFakeQueue } from '../../../fixtures/fakeQueue.ts';
import { musicTrack } from '../../../fixtures/music.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const KEY = '[data-online-mv]';
const MARK = '[data-mv-mark]';

// jsdom 没有这个接口：曲名用它判断要不要滚动
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const env = await startSceneEnv();
  installFakeQueue(env.host);
  const online = startOnlineTracks(env.store, { tracks: async () => [] });
  online.remember([musicTrack('1', { mv: { platform: 'wy', id: '7001' } }), musicTrack('2')]);
  online.dispose();
  const track = (id: string) =>
    makeTrack({ path: `http://127.0.0.1:8123/music/stream/wy/${id}.mp3?q=320k` });
  return { env, track };
}

it('有 MV 的在线歌曲，曲名后面带标记，单击播放 MV 并进视频页，不触发外层的点击', async () => {
  const { env, track } = await setup();
  const outer = vi.fn();
  const view = env.mount(
    <div onClick={outer}>
      <NowPlayingTitle className="" track={track('1')} />
    </div>,
  );
  act(() => view.querySelector<HTMLElement>(KEY)?.click());
  await vi.waitFor(() => expect(env.store.get(historyAtom).place.id).toBe('video'));
  expect(outer).not.toHaveBeenCalled();
});

it('只作提示时标记不能点，单击归外层；没有 MV、本地曲目与放不下标记的档位都不出', async () => {
  const { env, track } = await setup();
  const outer = vi.fn();
  const passive = env.mount(
    <div onClick={outer}>
      <NowPlayingTitle passive className="" track={track('1')} />
    </div>,
  );
  expect(passive.querySelector(KEY)).toBeNull();
  act(() => passive.querySelector<HTMLElement>(MARK)?.click());
  expect(outer).toHaveBeenCalledOnce();
  expect(env.store.get(historyAtom).place.id).not.toBe('video');

  for (const [song, mv] of [
    [track('2'), true],
    [makeTrack({ title: '本地' }), true],
    [track('1'), false],
  ] as const) {
    const view = env.mount(<NowPlayingTitle className="" track={song} mv={mv} />);
    expect(view.querySelector(`${KEY}, ${MARK}`)).toBeNull();
  }
});
