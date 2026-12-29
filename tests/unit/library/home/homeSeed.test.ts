import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { EMPTY_HOME_STATISTICS, type HomeTrack } from '../../../../src/library/home/homeModel.ts';
import type { HomeFeedState } from '../../../../src/library/home/homeFeed.ts';
import { lastListened } from '../../../../src/library/home/homeSeed.ts';
import type { ListenEntry } from '../../../../src/server/listenHistoryProtocol.ts';
import { albumTrackRow } from '../../../fixtures/libraryRows.ts';
import { musicTrack } from '../../../fixtures/music.ts';

type Feed = Pick<HomeFeedState, 'status' | 'statistics'>;
const feedOf = (status: Feed['status'], latest: HomeTrack | null): Feed => ({
  status,
  statistics: { ...EMPTY_HOME_STATISTICS, latest },
});
const local = { track: albumTrackRow('Modal Soul', 'Nujabes', 'Feather'), playedAt: 500 };
const online = (at: number): ListenEntry => ({
  at,
  track: { kind: 'online', ref: { platform: 'wy', id: 'o' } },
  title: '',
  artists: [],
  album: '',
  duration: 0,
  source: null,
});

function setup(feed: Feed, entry?: ListenEntry) {
  const store = createStore();
  const state = atom(feed);
  const read = (signal = new AbortController().signal) =>
    lastListened(
      store,
      {
        feed: state,
        client: { tracks: async ({ ids }) => ids.map((id) => musicTrack(id)) },
        lastEntry: async () => entry,
      },
      signal,
    );
  return { store, state, read };
}

describe('首页「因为你听了」的种子', () => {
  it('媒体库的播放统计与收听记录里取更晚的一首，都没有时为 null', async () => {
    await expect(setup(feedOf('ready', local), online(400)).read()).resolves.toMatchObject({
      title: 'Feather',
      artist: 'Artist',
      track: null,
    });
    await expect(setup(feedOf('ready', local), online(600)).read()).resolves.toMatchObject({
      track: { ref: { platform: 'wy', id: 'o' } },
    });
    await expect(setup(feedOf('ready', null)).read()).resolves.toBeNull();
  });

  it('播放统计还在读取时等它读完，中途离开就不再等', async () => {
    const { store, state, read } = setup(feedOf('loading', null));
    const pending = read();
    store.set(state, feedOf('ready', local));
    await expect(pending).resolves.toMatchObject({ title: 'Feather' });

    const leaving = new AbortController();
    const left = setup(feedOf('loading', null)).read(leaving.signal);
    leaving.abort();
    await expect(left).resolves.toBeNull();
  });
});
