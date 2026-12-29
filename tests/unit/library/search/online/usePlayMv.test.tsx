// @vitest-environment jsdom
import { atom, createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { Provider } from 'jotai/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playHandleNow } from '../../../../../src/host/queueCommands.ts';
import { bindService } from '../../../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../../../src/kit/useService.ts';
import { usePlayMv } from '../../../../../src/library/search/online/usePlayMv.ts';
import {
  createOnlinePlay,
  onlinePlayKey,
} from '../../../../../src/library/search/online/onlinePlay.ts';
import { historyAtom, historyKey, startNavHistory } from '../../../../../src/nav/navHistory.ts';
import { musicClientKey, startMusicClient } from '../../../../../src/playback/musicClient.ts';
import { requestedMvAtom } from '../../../../../src/playback/onlineLaunch.ts';
import { queueKey, type QueueServices } from '../../../../../src/playback/queue/queueServices.ts';
import type { MusicQuality, MusicTrack } from '../../../../../src/server/musicObjects.ts';
import type { TrackActionsService } from '../../../../../src/track/trackActions.ts';
import { installFakeQueue } from '../../../../fixtures/fakeQueue.ts';
import { hostFailure } from '../../../../fixtures/hostAnswers.ts';
import { musicTrack } from '../../../../fixtures/music.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';
import { installFakeHost } from '../../../../fixtures/unitHost.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const SONG = musicTrack('1', { mv: { platform: 'wy', id: '7001' } });
const MV = musicTrack('mv_7001', { video: { qualities: [1080] } });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function setup(found: readonly MusicTrack[] = [MV]) {
  const host = installFakeHost();
  const queue = installFakeQueue(host, [makeTrack({ title: '排着的一首' })]);
  const played: string[] = [];
  host.fb.on('playback:trackChanged', (track) => played.push(track.path));
  // 换掉播放列表的几种起播：放 MV 时一个都不该用到
  const replace = vi.fn<TrackActionsService['playAddresses']>(async () => true);
  const store = createStore();
  const onFailed = vi.fn();
  const services = serviceMap([
    bindService(
      onlinePlayKey,
      createOnlinePlay(store, {
        port: atom(51234),
        failed: atom(false),
        quality: atom<MusicQuality>('flac'),
        actions: { playAddresses: replace, playAround: replace, queuePaths: vi.fn() },
        tracks: { remember: vi.fn() },
      }),
    ),
    bindService(queueKey, {
      commands: { playHandle: (path: string) => playHandleNow(host.fb, path) },
    } as QueueServices),
    bindService(
      musicClientKey,
      startMusicClient({
        request: () => Promise.resolve({ protocol: 1, success: true, data: found }),
      }),
    ),
    bindService(historyKey, startNavHistory(store)),
  ]);
  let play: (song: MusicTrack) => void = () => {};
  function Probe() {
    play = usePlayMv(onFailed);
    return null;
  }
  act(() =>
    root.render(
      createElement(
        Provider,
        { store },
        createElement(ServicesContext, { value: services }, createElement(Probe)),
      ),
    ),
  );
  const requested = () => store.get(requestedMvAtom);
  const place = () => store.get(historyAtom).place.id;
  return { host, queue, played, replace, place, requested, onFailed, play: () => play(SONG) };
}

describe('播放 MV', () => {
  it('立即播放这支 MV 并进视频页，排着的曲目与播放列表都不变', async () => {
    const env = setup();
    env.play();
    // 点下去就报出要放的 MV，不等取到它的曲目记录
    expect(env.requested()).toEqual(MV.ref);
    await vi.waitFor(() => expect(env.place()).toBe('video'));
    expect(env.played).toEqual([expect.stringContaining('/wy/mv_7001.m4a')]);
    expect(env.queue.titles()).toEqual(['排着的一首']);
    expect(env.replace).not.toHaveBeenCalled();
    expect(env.host.calls.filter(({ method }) => method.startsWith('playlist.'))).toEqual([]);
    expect(env.onFailed).not.toHaveBeenCalled();
  });

  it('取不到 MV，或宿主没有收下时，提示播放失败并留在原页', async () => {
    const missing = setup([]);
    missing.play();
    await vi.waitFor(() => expect(missing.onFailed).toHaveBeenCalledWith('songs.playFailed'));
    expect(missing.place()).not.toBe('video');

    const refused = setup();
    refused.host.answer('queue.insertNext', hostFailure('INVALID_PARAMS'));
    refused.play();
    await vi.waitFor(() => expect(refused.onFailed).toHaveBeenCalledWith('songs.playFailed'));
    expect(refused.place()).not.toBe('video');
    expect(refused.queue.titles()).toEqual(['排着的一首']);
  });
});
