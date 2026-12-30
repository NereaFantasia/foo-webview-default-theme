// @vitest-environment jsdom
import { atom } from 'jotai/vanilla';
import { act } from 'react';
import { expect, it, onTestFinished } from 'vitest';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { albumDetailKey } from '../../../../src/library/album-detail/albumDetail.ts';
import { HomeContext } from '../../../../src/library/home/homeContext.ts';
import type { HomeListened } from '../../../../src/library/home/homeListened.ts';
import { HomeQuick } from '../../../../src/library/home/HomeQuick.tsx';
import { idleElsewhere } from '../../../fixtures/elsewhere.ts';
import { onlinePlayKey } from '../../../../src/library/search/online/onlinePlay.ts';
import { musicClientKey, startMusicClient } from '../../../../src/playback/musicClient.ts';
import { onlineListsKey, startOnlineLists } from '../../../../src/playback/onlineLists.ts';
import { downloadsKey } from '../../../../src/track/download/service.ts';
import { musicPlaylist, musicTrack } from '../../../fixtures/music.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';

const TRACK_COVER = 'https://example.test/track.jpg';
const PLAYLIST_COVER = 'https://example.test/playlist.jpg';

it.each([
  [PLAYLIST_COVER, PLAYLIST_COVER],
  [null, TRACK_COVER],
])('收听记录归出的歌单卡画歌单封面，歌单没有封面时画最近播放那首的', async (cover, drawn) => {
  const env = await startSceneEnv();
  const owner = musicPlaylist('9', { cover });
  const page = {
    owner,
    items: [musicTrack('1')],
    nextCursor: null,
    total: 1,
    discardedCount: 0,
  };
  const client = startMusicClient({
    request: () => Promise.resolve({ protocol: 1, success: true, data: [page] }),
  });
  const lists = startOnlineLists(env.store, client);
  onTestFinished(() => {
    lists.dispose();
    client.dispose();
  });
  // 起播、开专辑的服务这里用不到，只要在场
  env.bind(
    bindService(onlineListsKey, lists),
    bindService(musicClientKey, client),
    idleElsewhere(),
    bindService(onlinePlayKey, {} as never),
    bindService(albumDetailKey, {} as never),
    bindService(downloadsKey, {} as never),
  );
  const listened: HomeListened = {
    kind: 'list',
    list: { kind: 'playlist', ref: owner.ref, title: '热歌' },
    item: null,
    cover: TRACK_COVER,
    playedAt: 1,
  };
  const home = {
    online: { listened: atom({ status: 'ready', items: [listened] }), platforms: atom([]) },
    pins: { state: atom({ items: [], readFailed: false, saveFailed: false }) },
    pinChoices: atom([]),
    feed: { state: atom({ status: 'ready', statistics: { recent: [] } }) },
    busy: atom(false),
    notify() {},
  };
  const view = env.mount(
    <HomeContext value={home as never}>
      <HomeQuick rowWidth={800} now={2} onMenu={() => {}} />
    </HomeContext>,
  );
  await act(() => flush());
  const card = view.querySelector('[data-home-item="online:playlist:wy:9"]');
  expect(card?.querySelector('img')?.getAttribute('src')).toBe(drawn);
});
