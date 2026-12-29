import { trackQueryOf, type TrackQuery } from '../../track/trackFilter.ts';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import type { NavHistoryService } from '../../nav/navHistory.ts';
import type { Store } from '../../kit/store.ts';
import { trackPathOf } from '../../host/libraryContract.ts';
import type { TableTrack } from '../../table/tableItems.ts';
import { evalPatternPreview, type PatternPreview } from '../../track/patternPreview.ts';
import { ALL_QUERY, isQueryableValue } from '../../track/trackQuery.ts';
import { EMPTY_TRACK_FACETS, trackFacetCount } from '../../track/trackFacets.ts';
import { QUERY_DEBOUNCE_MS, queryInputText } from '../../track/queryInput.ts';
import type { QueryFill } from '../libraryQueryFill.ts';
import {
  startSongsActions,
  type SongsActionsDeps,
  type SongsActionsFace,
  type SongsActionsService,
} from './songsActions.ts';
import {
  songsFilterAtom,
  EMPTY_SONGS_FILTER,
  startSongsFilter,
  type SongsFilterService,
} from './songsFilter.ts';
import { songsPrefsAtom, startSongsPrefs, type SongsPrefsService } from './songsPrefs.ts';
import { startFacetBase } from './facetBase.ts';
import {
  songsRowsAtom,
  startSongsRows,
  type SongsRowsFace,
  type SongsRowsService,
} from './songsRows.ts';
import { customTrackSortPattern, trackSortPattern } from '../../track/trackSort.ts';
import { serviceKey } from '../../kit/serviceKey.ts';

/** 打字到问宿主之间的静默期，毫秒；勾预设、点分面、换排序不等 */
export const TYPING_DEBOUNCE_MS = QUERY_DEBOUNCE_MS;

/** 此刻的筛选拼成的查询 */
export const songsQueryAtom: Atom<TrackQuery> = atom((get) =>
  trackQueryOf(get(songsFilterAtom), get(songsPrefsAtom).scope),
);

/** 此刻交给宿主的那一份：查询、排序串与方向。表格的顺序与填表起播都按它 */
export const songsFillAtom: Atom<QueryFill> = atom((get) => {
  const { sort, pattern } = get(songsPrefsAtom);
  return {
    query: get(songsQueryAtom).query,
    sort:
      sort.column === 'custom' ? customTrackSortPattern(pattern) : trackSortPattern(sort.column),
    descending: sort.descending,
  };
});

/** 分面以外的条件拼成的查询：框里的字、预设与自定义条件 */
const baseQueryAtom: Atom<string> = atom(
  (get) =>
    trackQueryOf({ ...get(songsFilterAtom), facets: EMPTY_TRACK_FACETS }, get(songsPrefsAtom).scope)
      .query,
);
const facetBaseAtom = atom<readonly string[] | null>(null);

/**
 * 满足分面以外各项条件的曲目，筛选栏在它们里面数各个取值；null 是整个媒体库。换了条件、宿主还没答完时，
 * 沿用上一份
 */
export const songsFacetBaseAtom: Atom<readonly string[] | null> = atom((get) => get(facetBaseAtom));

export type SongsFace = SongsRowsFace &
  SongsActionsFace & { titleformat: Pick<typeof fb.titleformat, 'evalBatch'> };

export interface SongsServices {
  readonly prefs: SongsPrefsService;
  readonly filter: SongsFilterService;
  readonly rows: SongsRowsService;
  readonly actions: SongsActionsService;
  /** 筛选栏挂着时要 `songsFacetBaseAtom`；返回放手函数，没人要时不为它另问宿主 */
  acquireFacetBase(): () => void;
  /** 打开歌曲页，仅保留指定流派（栏内或）；值不能写成精确查询时不改变筛选或地点，答假 */
  openWithGenres(names: readonly string[]): boolean;
  /** 排序串对话框的示例：用 `pattern` 对这几首各求一次值，不改动任何状态 */
  previewPattern(pattern: string, tracks: readonly TableTrack[]): Promise<PatternPreview>;
  dispose(): void;
}

export interface SongsDeps extends SongsActionsDeps {
  readonly history: Pick<NavHistoryService, 'navigate'>;
}

/**
 * 歌曲页的服务：偏好、筛选、宿主排好的顺序与成批命令。筛选或排序一变就按新的查询向顺序服务要一次；只改了框里的字
 * 时等 `TYPING_DEBOUNCE_MS`，回车由页面调 `rows.flush()`
 */
export function startSongs(store: Store, deps: SongsDeps, host: SongsFace = fb): SongsServices {
  const prefs = startSongsPrefs(store);
  const filter = startSongsFilter(store);
  const rows = startSongsRows(store, host, undefined, deps.mirror);
  const actions = startSongsActions(store, deps, host);
  const facetBase = startFacetBase(store, host, songsRowsAtom, facetBaseAtom);
  let disposed = false;
  let previous = store.get(songsFilterAtom);
  const sync = () => {
    const next = store.get(songsFilterAtom);
    const typing = next.mode === previous.mode && queryInputText(next) !== queryInputText(previous);
    previous = next;
    const delay = typing ? TYPING_DEBOUNCE_MS : 0;
    rows.request(store.get(songsFillAtom), delay);
    const query = store.get(baseQueryAtom);
    facetBase.request(query === ALL_QUERY ? null : query, trackFacetCount(next.facets) > 0, delay);
  };
  sync();
  const offFilter = store.sub(songsFilterAtom, sync);
  const offPrefs = store.sub(songsPrefsAtom, sync);
  return {
    prefs,
    filter,
    rows,
    actions,
    acquireFacetBase: facetBase.acquire,
    previewPattern: (pattern, tracks) => evalPatternPreview(host, pattern, tracks.map(trackPathOf)),
    openWithGenres(names) {
      if (disposed || names.length === 0 || !names.every(isQueryableValue)) return false;
      // 先离开旧记录，让它捕获原筛选；新记录只带调用方指定的流派
      deps.history.navigate({ id: 'songs' });
      filter.restore({
        ...EMPTY_SONGS_FILTER,
        facets: { ...EMPTY_SONGS_FILTER.facets, genre: new Set(names) },
      });
      rows.flush();
      return true;
    },
    dispose() {
      disposed = true;
      facetBase.dispose();
      offPrefs();
      offFilter();
      actions.dispose();
      rows.dispose();
      filter.dispose();
    },
  };
}

export const songsKey = serviceKey<SongsServices>('songs');
