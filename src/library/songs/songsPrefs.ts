import type { Atom } from 'jotai/vanilla';
import {
  browserStorage,
  defineLocalPref,
  recordOf,
  storedRecord,
  type PrefStorage,
} from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import type { ColumnId } from '../../table/columns/columns.ts';
import type { TableSort } from '../../table/TrackTableHeader.tsx';
import { FACET_ORDER } from '../../track/filter-pane/linkedFacets.ts';
import { definePaneLayout } from '../../track/filter-pane/paneLayout.ts';
import type { TrackFacet } from '../../track/trackFacets.ts';
import { isQueryScope, type QueryScope } from '../../track/trackQuery.ts';
import { isTrackSortColumn, nextTrackSort } from '../../track/trackSort.ts';

/**
 * 歌曲页在这台机器上的偏好：按哪一列（或用户写的排序串）排、过滤框的字段范围、筛选栏开没开、行的疏密。
 * 界面偏好，存 localStorage，不进宿主 config。读回逐项校验，坏了哪一项就用缺省补哪一项
 */
export const SONGS_STORAGE_KEY = 'default-theme.songs.v1';

/** `custom` 是按 `SongsPrefs.pattern` 排 */
export interface SongsSort {
  readonly column: ColumnId | 'custom';
  readonly descending: boolean;
}

/** 表头上的排序记号：按排序串排时没有对应的列 */
export function tableSortOf(sort: SongsSort): TableSort | null {
  return sort.column === 'custom' ? null : { column: sort.column, descending: sort.descending };
}

/** 行的疏密，从密到疏。行高与缩略图边长随它走 */
export const SONGS_DENSITIES = ['compact', 'standard', 'comfortable'] as const;
export type SongsDensity = (typeof SONGS_DENSITIES)[number];

export function isSongsDensity(value: unknown): value is SongsDensity {
  return SONGS_DENSITIES.some((density) => density === value);
}

export interface SongsPrefs {
  readonly sort: SongsSort;
  readonly scope: QueryScope;
  /** 宽窗里左侧筛选栏开没开 */
  readonly facetsOpen: boolean;
  readonly density: SongsDensity;
  /** 「自定义字符串」一档的排序串，交给宿主排；空串表示没有设置 */
  readonly pattern: string;
}

export const DEFAULT_SONGS_PREFS: SongsPrefs = {
  sort: { column: 'artist', descending: false },
  scope: 'all',
  facetsOpen: false,
  density: 'standard',
  pattern: '',
};

/** 校验一份存档；不是 JSON、不是对象都当没有存档 */
export function parseSongsPrefs(raw: string | null): SongsPrefs {
  const source = storedRecord(raw);
  const sort = recordOf(source['sort']);
  const column = sort['column'];
  const scope = source['scope'];
  const density = source['density'];
  const pattern = typeof source['pattern'] === 'string' ? source['pattern'] : '';
  return {
    sort: {
      // 「自定义字符串」一档要有排序串才能用
      column:
        isTrackSortColumn(column) || (column === 'custom' && pattern.trim() !== '')
          ? column
          : DEFAULT_SONGS_PREFS.sort.column,
      descending: sort['descending'] === true,
    },
    scope: isQueryScope(scope) ? scope : DEFAULT_SONGS_PREFS.scope,
    facetsOpen: source['facetsOpen'] === true,
    density: isSongsDensity(density) ? density : DEFAULT_SONGS_PREFS.density,
    pattern,
  };
}

const PREF = defineLocalPref<SongsPrefs>({
  key: SONGS_STORAGE_KEY,
  fallback: DEFAULT_SONGS_PREFS,
  parse: parseSongsPrefs,
  format: JSON.stringify,
});

export const songsPrefsAtom: Atom<SongsPrefs> = PREF.atom;

/** 筛选栏四节的次序与折叠，各存一个键：歌曲偏好的格式不变 */
export const SONGS_PANE = definePaneLayout('songs', FACET_ORDER);

export interface SongsPrefsService {
  /** 点了这一列的列头：同一列再点换方向，换一列按它的缺省方向起。能不能排由调用方先判断 */
  sortBy(column: ColumnId): void;
  /** 排序菜单选的字段与方向 */
  setSort(sort: SongsSort): void;
  setScope(scope: QueryScope): void;
  setFacetsOpen(open: boolean): void;
  /** 筛选栏里的一节折叠或展开 */
  toggleFolded(facet: TrackFacet): void;
  setFacetOrder(order: readonly TrackFacet[]): void;
  setDensity(density: SongsDensity): void;
  /** 排序回到缺省（艺术家升序） */
  resetSort(): void;
  /** 改「自定义字符串」一档的排序串并切到这一档，方向不变 */
  setPattern(pattern: string): void;
}

export function startSongsPrefs(
  store: Store,
  storage: PrefStorage | null = browserStorage(),
): SongsPrefsService {
  PREF.load(store, storage);
  SONGS_PANE.load(store, storage);

  function save(change: Partial<SongsPrefs>): void {
    PREF.set(store, { ...store.get(PREF.atom), ...change }, storage);
  }

  return {
    sortBy(column) {
      save({ sort: nextTrackSort(tableSortOf(store.get(PREF.atom).sort), column) });
    },
    setSort(sort) {
      save({ sort });
    },
    setScope(scope) {
      if (store.get(PREF.atom).scope !== scope) save({ scope });
    },
    setFacetsOpen(open) {
      if (store.get(PREF.atom).facetsOpen !== open) save({ facetsOpen: open });
    },
    toggleFolded(facet) {
      SONGS_PANE.toggle(store, facet, storage);
    },
    setFacetOrder(order) {
      SONGS_PANE.setOrder(store, order, storage);
    },
    setDensity(density) {
      if (store.get(PREF.atom).density !== density) save({ density });
    },
    resetSort() {
      save({ sort: DEFAULT_SONGS_PREFS.sort });
    },
    setPattern(pattern) {
      const { sort } = store.get(PREF.atom);
      save({ pattern, sort: { column: 'custom', descending: sort.descending } });
    },
  };
}
