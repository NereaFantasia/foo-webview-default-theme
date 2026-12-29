import { atom } from 'jotai/vanilla';
import { onTestFinished } from 'vitest';
import { bindService } from '../../src/kit/serviceKey.ts';
import { currentTrackAtom } from '../../src/playback/playback.ts';
import { startPlaylists } from '../../src/playback/playlists.ts';
import {
  queueKey,
  startQueueServices,
  type QueueServicesDeps,
} from '../../src/playback/queue/queueServices.ts';
import type { SceneEnv } from './sceneEnv.ts';
import { flush } from './playingTrack.ts';
import { hostArtwork } from './trackArtwork.ts';
import { dropsKey } from '../../src/track/drop/drops.ts';

/** 在场景夹具上起真的队列服务（队列、接下来、历史、封面、菜单），并绑进去；来源与顺序不给的按没有 */
export async function startSceneQueue(
  env: SceneEnv,
  given: Partial<Pick<QueueServicesDeps, 'order' | 'stopped' | 'source' | 'listens'>> = {},
) {
  const playlists = startPlaylists(env.store, env.host.fb);
  onTestFinished(() => playlists.dispose());
  const queue = startQueueServices(
    env.store,
    {
      artwork: hostArtwork(env.store, env.host.fb),
      order: atom(null),
      stopped: atom(false),
      playlists,
      playing: atom(false),
      current: currentTrackAtom,
      source: atom(null),
      libraryList: '主题队列',
      openSource: () => {},
      openPlaylist: () => {},
      ...given,
    },
    env.host.fb,
  );
  onTestFinished(() => queue.dispose());
  env.bind(bindService(queueKey, queue));
  // 这里只渲染成 HTML，没有拖动事件
  env.bind(
    bindService(dropsKey, {
      begin() {},
      addSlots: () => () => {},
      dismissNotice() {},
      dispose() {},
    }),
  );
  await flush();
  return queue;
}
