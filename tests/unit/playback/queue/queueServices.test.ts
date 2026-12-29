import { atom, createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { LIBRARY_VIEW_PLAYLIST } from '../../../../src/playback/libraryView.ts';
import { startPlaylists } from '../../../../src/playback/playlists.ts';
import { queueUndoAtom } from '../../../../src/playback/queue/queueActions.ts';
import { startQueueServices } from '../../../../src/playback/queue/queueServices.ts';
import { upListAtom } from '../../../../src/playback/queue/upNext.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../../fixtures/fakePlaylists.ts';
import { installFakeQueue } from '../../../fixtures/fakeQueue.ts';
import { hostArtwork } from '../../../fixtures/trackArtwork.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const SEQUENCE = guidOf(1);

/** 播放序列是 a 到 e，正在播第 1 行的 b */
async function setup(order: string) {
  const host = installFakeHost({
    answers: {
      config: { getPlaybackFollowCursor: { success: true, enabled: false, value: false } },
    },
  });
  installFakeQueue(host);
  const lists = new FakePlaylists(
    host,
    [makePlaylist(0, LIBRARY_VIEW_PLAYLIST, { guid: SEQUENCE, isActive: true, isPlaying: true })],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(
    SEQUENCE,
    ['a', 'b', 'c', 'd', 'e'].map((title) =>
      makeRow('Sequence', 0, { title, path: `file://E:/Music/${title}.flac` }),
    ),
  );
  host.answer('playback.getCurrentTrackIndex', {
    success: true,
    found: true,
    playlist: 0,
    playlistGuid: SEQUENCE,
    index: 1,
  });
  const store = createStore();
  const playlists = startPlaylists(store, host.fb);
  onTestFinished(() => playlists.dispose());
  const services = startQueueServices(
    store,
    {
      artwork: hostArtwork(store, host.fb),
      order: atom<string | null>(order),
      stopped: atom(false),
      playlists,
      playing: atom(true),
      current: atom(null),
      source: atom(null),
      libraryList: LIBRARY_VIEW_PLAYLIST,
      openSource() {},
      openPlaylist() {},
    },
    host.fb,
  );
  onTestFinished(() => services.dispose());
  await vi.waitFor(() => expect(store.get(upListAtom).total).toBe(order === 'default' ? 3 : 5));
  const titlesIn = (guid: string) => {
    const list = lists.items.find((item) => item.guid === guid);
    return list
      ? lists.tracksOf(list).map((track) => track.path.replace(/^.*\/|\.flac$/g, ''))
      : null;
  };
  return { host, store, services, titlesIn };
}

it('清空接下来的曲目：已播的与正在播的留着，一次撤销全部放回', async () => {
  const { store, services, titlesIn } = await setup('default');
  expect(await services.actions.clearUpNext()).toBe(true);
  expect(titlesIn(SEQUENCE)).toEqual(['a', 'b']);
  expect(store.get(queueUndoAtom).notice).toEqual({ count: 3 });
  expect(await services.actions.undo()).toBe(true);
  expect(titlesIn(SEQUENCE)).toEqual(['a', 'b', 'c', 'd', 'e']);
});

it('随机顺序下列出的是整个队列：清空后只留正在播的', async () => {
  const { store, services, titlesIn } = await setup('random');
  expect(await services.actions.clearUpNext()).toBe(true);
  expect(titlesIn(SEQUENCE)).toEqual(['b']);
  expect(store.get(queueUndoAtom).notice).toEqual({ count: 4 });
});

it('清空前列表在别处变了，界面还没跟上：不删', async () => {
  const { host, services, titlesIn } = await setup('default');
  const stale = host.fb.playlist.insertTracks(SEQUENCE, 0, ['file://E:/Music/x.flac']);
  const cleared = services.actions.clearUpNext();
  await stale;
  expect(await cleared).toBe(false);
  expect(titlesIn(SEQUENCE)).toEqual(['x', 'a', 'b', 'c', 'd', 'e']);
});
