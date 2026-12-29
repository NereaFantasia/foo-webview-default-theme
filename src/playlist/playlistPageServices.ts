import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import type { ConfigWriter } from '../host/configWrite.ts';
import { settle } from '../host/hostCall.ts';
import { trackPathOf } from '../host/libraryContract.ts';
import { evalPatternPreview, type PatternPreview } from '../track/patternPreview.ts';
import type { Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { startPlaylistCovers, type PlaylistCoversService } from './groups/playlistCovers.ts';
import { startPlaylistDuration, type PlaylistDurationService } from './playlistDuration.ts';
import { startPlaylistFacets, type PlaylistFacetsService } from './filter/playlistFacets.ts';
import { startPlaylistFilter, type PlaylistFilterService } from './filter/playlistFilter.ts';
import { startPlaylistGroups, type PlaylistGroupsService } from './groups/playlistGroups.ts';
import { startPlaylistLocate, type PlaylistLocateService } from './playlistLocate.ts';
import type { PlaylistPlaces } from './playlistPlaces.ts';
import type { PlaylistRowsService } from './playlistRows.ts';
import { startPlaylistSelection, type PlaylistSelectionService } from './playlistSelection.ts';
import { createPlaylistTrackActions, type PlaylistTrackActions } from './playlistTrackActions.ts';
import { createPlaylistTrackMenu, type PlaylistTrackMenuService } from './playlistTrackMenu.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { TrackArtwork } from '../covers/trackArtwork.ts';

/** 串对话框示例里的一首 */
export type PatternTrack = Pick<Track, 'handle' | 'path' | 'subsong' | 'title'>;

/** 播放列表页要的服务，页面这一侧只建一份，几张列表的页共用，各自按 GUID 取 */
export interface PlaylistPageServices {
  readonly selection: PlaylistSelectionService;
  readonly groups: PlaylistGroupsService;
  readonly covers: PlaylistCoversService;
  readonly filter: PlaylistFilterService;
  /** 筛选栏里分面的取值 */
  readonly facets: PlaylistFacetsService;
  readonly locate: PlaylistLocateService;
  readonly tracks: PlaylistTrackActions;
  readonly menu: PlaylistTrackMenuService;
  /** 页头的总时长 */
  readonly duration: PlaylistDurationService;
  /** 串对话框的示例曲目：向宿主读列表开头的 `count` 首，不经行服务的分页缓存；读不到答 null */
  sampleTracks(guid: string, count: number): Promise<readonly PatternTrack[] | null>;
  /** 串对话框的示例：用 `pattern` 对这几首各求一次值，不改动任何状态 */
  previewPattern(pattern: string, tracks: readonly PatternTrack[]): Promise<PatternPreview>;
  dispose(): void;
}

export interface PlaylistPageDeps {
  readonly configWriter?: Pick<ConfigWriter, 'set'>;
  readonly rows: PlaylistRowsService;
  readonly places: Pick<PlaylistPlaces, 'open'>;
  /** 评分服务的戳，见 `TrackRatingsService.stamp`：过滤每次扫描之前拿一次 */
  readonly stamp: () => number;
  /** 正在播放那一首的键，停止时为空串；定位正在播放用 */
  readonly playingKey: Atom<string>;
  /** 取曲目封面，在线曲目也认得 */
  readonly artwork: TrackArtwork;
}

/** 建齐播放列表页的服务。行服务、列表跳转与评分归外面，这里只接着用 */
export function startPlaylistPageServices(
  store: Store,
  deps: PlaylistPageDeps,
): PlaylistPageServices {
  const { rows } = deps;
  const selection = startPlaylistSelection(store, { rows });
  const groups = startPlaylistGroups(store, { rows });
  const covers = startPlaylistCovers(store, { rows, groups, artwork: deps.artwork });
  const filter = startPlaylistFilter(
    store,
    { rows, stamp: deps.stamp },
    undefined,
    deps.configWriter,
  );
  const facets = startPlaylistFacets(store, { rows, filter });
  const locate = startPlaylistLocate(store, {
    places: deps.places,
    rows,
    playingKey: deps.playingKey,
  });
  const tracks = createPlaylistTrackActions(store, { selection });
  const menu = createPlaylistTrackMenu(store, { selection, rows });
  const duration = startPlaylistDuration(store, { rows });
  return {
    selection,
    groups,
    covers,
    filter,
    facets,
    locate,
    tracks,
    menu,
    duration,
    async sampleTracks(guid, count) {
      const fields = ['handle', 'path', 'subsong', 'title'];
      const answer = await settle(() => fb.playlist.getTracks(guid, 0, count, undefined, fields));
      if (answer?.success !== true) return null;
      return answer.tracks.map((track) => ({
        handle: track.handle ?? '',
        path: track.path ?? '',
        subsong: track.subsong ?? 0,
        title: track.title ?? '',
      }));
    },
    previewPattern: (pattern, tracks) => evalPatternPreview(fb, pattern, tracks.map(trackPathOf)),
    dispose() {
      tracks.dispose();
      menu.dispose();
      duration.dispose();
      locate.dispose();
      facets.dispose();
      filter.dispose();
      covers.dispose();
      groups.dispose();
      selection.dispose();
    },
  };
}

export const playlistPageKey = serviceKey<PlaylistPageServices>('playlistPage');
