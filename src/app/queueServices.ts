import { atom } from 'jotai/vanilla';
import type { TrackArtwork } from '../covers/trackArtwork.ts';
import type { ServiceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { NavHistoryService } from '../nav/navHistory.ts';
import type { ObjectOpener } from '../nav/objectOpener.ts';
import { sidebarViewAtom } from '../nav/sidebar/sidebarView.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../playback/libraryView.ts';
import { currentTrackAtom, playbackAtom, playbackOrderAtom } from '../playback/playback.ts';
import { playbackSourceAtom, refOfSource, sourceHome } from '../playback/playbackSource.ts';
import type { PlaylistsService } from '../playback/playlists.ts';
import { queueKey, startQueueServices } from '../playback/queue/queueServices.ts';
import type { ListenSource } from '../playback/queue/review/earlierPlays.ts';
import { rightCardKey, startRightCardServices } from '../shell/right-card/rightCardServices.ts';
import type { PageResumeService } from './pageResume.ts';

interface ServiceScope {
  add<T extends { dispose(): void }>(key: ServiceKey<T>, service: T): T;
}

/**
 * 播放队列与右侧卡。队列服务只管队列，卡只管开合、换页与宽度；两边都要的当前曲目与播放状态由这里交给它们。队列先建先停，卡停时队列还在
 */
export function startQueueAndCard(
  store: Store,
  scope: ServiceScope,
  deps: {
    readonly artwork: TrackArtwork;
    readonly history: Pick<NavHistoryService, 'navigate'>;
    readonly objects: Pick<ObjectOpener, 'open'>;
    readonly playlists: Pick<PlaylistsService, 'ready' | 'refresh'>;
    readonly listens: ListenSource;
    /** 刷新时右侧卡按刷新前的换页历史重建，卸载时由它写下 */
    readonly resume: Pick<PageResumeService, 'main' | 'rightCard' | 'trackRightCard'>;
  },
) {
  const stopped = atom((get) => get(playbackAtom).state === 'stopped');
  const openSource = () => {
    const source = store.get(playbackSourceAtom);
    if (!source) return;
    const ref = refOfSource(source);
    if (ref) void deps.objects.open(ref);
    else deps.history.navigate(sourceHome(source));
  };
  scope.add(
    queueKey,
    startQueueServices(store, {
      artwork: deps.artwork,
      order: playbackOrderAtom,
      stopped,
      playlists: deps.playlists,
      playing: atom((get) => get(playbackAtom).state === 'playing'),
      current: currentTrackAtom,
      source: playbackSourceAtom,
      libraryList: LIBRARY_VIEW_PLAYLIST,
      listens: deps.listens,
      openSource,
      openPlaylist: (guid) => void deps.objects.open({ kind: 'playlist', guid }),
    }),
  );
  const card = scope.add(
    rightCardKey,
    startRightCardServices(store, {
      wide: atom((get) => get(sidebarViewAtom).tier === 'wide'),
      stopped,
      current: currentTrackAtom,
      main: deps.resume.main,
      initial: deps.resume.rightCard,
    }),
  );
  deps.resume.trackRightCard(card.card.history);
  return card;
}
