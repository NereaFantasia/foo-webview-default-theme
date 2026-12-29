import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useMemo } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import {
  FACET_ORDER,
  facetIndexOf,
  linkedFacetOptions,
  settleLinkedFacets,
} from '../../track/filter-pane/linkedFacets.ts';
import { TrackFilterPane } from '../../track/filter-pane/TrackFilterPane.tsx';
import { EMPTY_TRACK_FACETS } from '../../track/trackFacets.ts';
import type { TrackFilter } from '../../track/trackFilter.ts';
import type { LibraryTracksState } from '../libraryTracks.ts';
import { playStatsAtom } from '../playStats.ts';
import { FilterPaneHead } from '../../nav/split-view/FilterSplit.tsx';
import { useGenreValues } from '../useGenreValues.ts';
import { SONGS_PANE } from './songsPrefs.ts';
import { songsFacetBaseAtom, songsKey } from './songsServices.ts';

export interface SongsFilterPaneProps {
  readonly filter: TrackFilter;
  readonly library: LibraryTracksState;
  readonly query: string;
  /** 生效的条件个数；一条都没有时不出「清除条件」 */
  readonly conditions: number;
}

/** 歌曲页的筛选栏：取值按整个媒体库数，联动时只数满足其余条件的曲目 */
export function SongsFilterPane({ filter, library, query, conditions }: SongsFilterPaneProps) {
  const t = useAtomValueRawSync(translateAtom);
  const songs = useService(songsKey);
  const { available } = useAtomValueRawSync(playStatsAtom);
  const folded = useAtomValueRawSync(SONGS_PANE.folded);
  const order = useAtomValueRawSync(SONGS_PANE.order);
  const matched = useAtomValueRawSync(songsFacetBaseAtom);
  const valuesOf = useGenreValues(true);
  useEffect(() => songs.acquireFacetBase(), [songs]);
  const index = useMemo(
    () => facetIndexOf(library.byHandle.values(), valuesOf ?? undefined),
    [library.byHandle, valuesOf],
  );
  const all = useMemo(
    () => linkedFacetOptions(index, EMPTY_TRACK_FACETS, null, FACET_ORDER),
    [index],
  );
  const base = useMemo(() => matched && new Set(matched), [matched]);
  // 没有勾选与其他条件时，联动的取值就是全部取值
  const open = base === null && FACET_ORDER.every((facet) => filter.facets[facet].size === 0);
  const options = useMemo(
    () => (open ? all : linkedFacetOptions(index, filter.facets, base, order)),
    [open, all, index, filter.facets, base, order],
  );
  // 真实流派值读成之前按显示串拆的取值不全，不能据此剔勾选
  useEffect(() => {
    if (library.status === 'ready' && valuesOf) songs.filter.pruneFacets(all);
  }, [songs, all, library.status, valuesOf]);
  return (
    <TrackFilterPane
      filter={filter}
      service={songs.filter}
      all={all}
      options={options}
      playcount={available}
      onSelect={(facet, names) => {
        const picked = { ...filter.facets, [facet]: names };
        const facets = settleLinkedFacets(index, picked, base, order, order.indexOf(facet) + 1);
        songs.filter.restore({ ...filter, facets });
      }}
      order={order}
      onOrder={(next) => {
        songs.prefs.setFacetOrder(next);
        const facets = settleLinkedFacets(index, filter.facets, base, next);
        songs.filter.restore({ ...filter, facets });
      }}
      folded={folded}
      onFold={songs.prefs.toggleFolded}
      query={query}
      head={
        <FilterPaneHead
          title={t('query.filterPanel')}
          clear={
            conditions > 0
              ? { label: t('songs.conditionsClear'), run: songs.filter.clearConditions }
              : undefined
          }
        />
      }
    />
  );
}
