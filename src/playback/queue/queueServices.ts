import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import type { Atom } from 'jotai/vanilla';
import {
  enqueuePaths,
  playHandleNow,
  playKeepingQueue,
  type EnqueuePlace,
} from '../../host/queueCommands.ts';
import type { TrackArtwork } from '../../covers/trackArtwork.ts';
import type { Store } from '../../kit/store.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import { launchOnline } from '../onlineLaunch.ts';
import type { PlaybackSource } from '../playbackSource.ts';
import type { PlaylistsService } from '../playlists.ts';
import { placeInSequence } from '../playSequence.ts';
import { createQueueActions, type QueueActions } from './queueActions.ts';
import { startQueueCovers, type QueueCoversService } from './queueCovers.ts';
import { startQueueMenu, type QueueMenuService } from './queueMenu.ts';
import { queueViewAtom, startQueueState, type QueueStateService } from './queueState.ts';
import type { ListenSource } from './review/earlierPlays.ts';
import { startQueueReview, type QueueReviewService } from './review/queueReview.ts';
import { startUpNext, type UpNextService } from './upNext.ts';

/** 队列从别的业务借的几样，由装配处交进来；队列自己不去 import 那些业务 */
export interface QueueServicesDeps {
  /** 取曲目封面，在线曲目也认得 */
  readonly artwork: TrackArtwork;
  /** 播放顺序的名字，没读到时为 null */
  readonly order: Atom<string | null>;
  readonly stopped: Atom<boolean>;
  /** 播放列表目录的维护者：「接下来」在它的目录里找起点所在的列表 */
  readonly playlists: Pick<PlaylistsService, 'ready' | 'refresh'>;
  /** 正在出声：在播放且没有暂停 */
  readonly playing: Atom<boolean>;
  /** 正在播放的曲目 */
  readonly current: Atom<Track | null>;
  /**
   * 播放来源（种类与记下的名字）；没有记录时为 null。「接下来」在主题的专用列表里时节头写它，
   * 在别的列表里时写那张列表的名字
   */
  readonly source: Atom<PlaybackSource | null>;
  /** 主题起播用的专用列表的名字：这张表的名字不出现在界面上 */
  readonly libraryList: string;
  /** 播放历史从这里读本次运行之前的播放；不给就只列本次运行的 */
  readonly listens?: ListenSource;
  /** 去来源的家并定位到正在播放这一首，进历史 */
  openSource(): void;
  /** 去这张播放列表，进历史 */
  openPlaylist(guid: string): void;
}

export interface QueueCommands {
  /** 按句柄放进播放序列（下一首播放、加入队列），见 `placeInSequence` */
  enqueue(handles: readonly string[], place: EnqueuePlace): Promise<boolean>;
  /** 按句柄写 foobar2000 的插播队列，`next` 插在队首，`last` 接在队尾；已在队列里的挪过去 */
  requeue(handles: readonly string[], place: EnqueuePlace): Promise<boolean>;
  /** 从这张列表的这一行起播，留住队列；这一行已不是 `handle` 那一首时不起播 */
  playFrom(guid: string, row: number, handle: string): Promise<boolean>;
  playHandle(handle: string): Promise<boolean>;
}

export interface QueueServices {
  readonly queue: QueueStateService;
  readonly upNext: UpNextService;
  readonly actions: QueueActions;
  readonly commands: QueueCommands;
  readonly covers: QueueCoversService;
  readonly menu: QueueMenuService;
  readonly review: QueueReviewService;
  readonly deps: QueueServicesDeps;
  dispose(): void;
}

export function startQueueServices(
  store: Store,
  deps: QueueServicesDeps,
  host: typeof fb = fb,
): QueueServices {
  const queue = startQueueState(store, host);
  const upNext = startUpNext(
    store,
    { order: deps.order, stopped: deps.stopped, queue: queueViewAtom, playlists: deps.playlists },
    host,
  );
  const review = startQueueReview(store, host, deps.listens);
  const actions = createQueueActions(store, queue, host);
  const covers = startQueueCovers(store, deps.artwork);
  const menu = startQueueMenu(store, host);
  const launch = (path: string | undefined, command: () => Promise<boolean>) =>
    queue.launch(() => launchOnline(store, path === undefined ? [] : [path], 0, command));
  return {
    queue,
    upNext,
    actions: {
      ...actions,
      playNow: (key) =>
        launch(
          store.get(queueViewAtom).entries.find((entry) => entry.key === key)?.track.path,
          () => actions.playNow(key),
        ),
    },
    review,
    commands: {
      enqueue: async (handles, place) =>
        (await placeInSequence(store, host, handles, place)) === true,
      requeue: (handles, place) => enqueuePaths(host, handles, place),
      playFrom: (guid, row, handle) =>
        launch(handle, () => playKeepingQueue(host, guid, row, handle)),
      playHandle: (handle) => launch(handle, () => playHandleNow(host, handle)),
    },
    covers,
    menu,
    deps,
    dispose() {
      menu.dispose();
      review.dispose();
      covers.dispose();
      upNext.dispose();
      queue.dispose();
    },
  };
}

export const queueKey = serviceKey<QueueServices>('queue');
