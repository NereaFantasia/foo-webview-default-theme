import type { Atom } from 'jotai/vanilla';
import { trackPathOf } from '../../host/libraryContract.ts';
import type { Store } from '../../kit/store.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import { onlineSeed, type StationSeed } from '../../playback/radioSeed.ts';
import type { ListenEntry } from '../../server/listenHistoryProtocol.ts';
import type { HomeFeedState } from './homeFeed.ts';
import type { HomeTrack } from './homeModel.ts';

export interface HomeSeedDeps {
  /** 首页的播放统计；正在读取时等它读完 */
  readonly feed: Atom<Pick<HomeFeedState, 'status' | 'statistics'>>;
  readonly client: Pick<MusicClient, 'tracks'>;
  /** 收听记录里最近的一条，没有时为 undefined */
  readonly lastEntry: (signal: AbortSignal) => Promise<ListenEntry | undefined>;
}

/** 播放统计里最近播放的一首；`signal` 中止时按此刻的答 */
function lastLocal(
  store: Store,
  feed: HomeSeedDeps['feed'],
  signal: AbortSignal,
): Promise<HomeTrack | null> {
  return new Promise((resolve) => {
    const check = () => {
      const { status, statistics } = store.get(feed);
      if (status === 'loading' && !signal.aborted) return;
      off();
      signal.removeEventListener('abort', check);
      resolve(statistics.latest);
    };
    const off = store.sub(feed, check);
    signal.addEventListener('abort', check);
    check();
  });
}

/** 最近听过的一首：媒体库的播放统计与收听记录里取更晚的，都没有时为 null */
export async function lastListened(
  store: Store,
  deps: HomeSeedDeps,
  signal: AbortSignal,
): Promise<StationSeed | null> {
  const [entry, local] = await Promise.all([
    deps.lastEntry(signal),
    lastLocal(store, deps.feed, signal),
  ]);
  if (local && local.playedAt > (entry?.at ?? 0)) {
    const { track } = local;
    const { title, artist, duration } = track;
    return title ? { path: trackPathOf(track), track: null, title, artist, duration } : null;
  }
  if (!entry) return null;
  if (entry.track.kind === 'online') {
    const { platform, id } = entry.track.ref;
    // 记录里的曲名可能还是空的，按 ID 取
    const [found] = await deps.client.tracks({ platform, ids: [id] }, { signal });
    if (found) return onlineSeed(found);
  }
  const { title, artists, duration } = entry;
  if (!title) return null;
  return {
    path: null,
    track: null,
    title,
    artist: artists.join(' / '),
    duration: duration || null,
  };
}
