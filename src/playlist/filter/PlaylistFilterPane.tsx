import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useMemo } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { FilterPaneHead } from '../../nav/split-view/FilterSplit.tsx';
import { linkedFacetOptions, settleLinkedFacets } from '../../track/filter-pane/linkedFacets.ts';
import { TrackFilterPane } from '../../track/filter-pane/TrackFilterPane.tsx';
import {
  EMPTY_TRACK_FACETS,
  trackFacetCount,
  type TrackFacetSelection,
} from '../../track/trackFacets.ts';
import { trackQueryOf, type TrackFilter } from '../../track/trackFilter.ts';
import { playlistPageKey } from '../playlistPageServices.ts';
import { PLAYLIST_FACETS, type PlaylistFacet } from './playlistFilterPrefs.ts';

const isPlaylistFacet = (facet: string): facet is PlaylistFacet =>
  PLAYLIST_FACETS.some((one) => one === facet);

export interface PlaylistFilterPaneProps {
  readonly guid: string;
  readonly filter: TrackFilter;
  readonly playcount: boolean | null;
  /** 生效的条件个数；一条都没有时不出「清除条件」 */
  readonly conditions: number;
}

/** 播放列表页的筛选栏：取值是这张列表自己的，联动时只数满足其余条件的行。只在栏打开着时向宿主取 */
export function PlaylistFilterPane({
  guid,
  filter,
  playcount,
  conditions,
}: PlaylistFilterPaneProps) {
  const t = useAtomValueRawSync(translateAtom);
  const page = useService(playlistPageKey);
  useEffect(() => page.facets.acquire(guid), [page, guid]);
  const { index, base } = useAtomValueRawSync(page.facets.stateOf(guid));
  const order = useAtomValueRawSync(page.filter.pane.order);
  const folded = useAtomValueRawSync(page.filter.pane.folded);
  const scope = useAtomValueRawSync(page.filter.scopeAtom);
  const all = useMemo(
    () => linkedFacetOptions(index, EMPTY_TRACK_FACETS, null, PLAYLIST_FACETS),
    [index],
  );
  const options = useMemo(
    () => linkedFacetOptions(index, filter.facets, base, order),
    [index, filter.facets, base, order],
  );
  const settled = (
    facets: TrackFacetSelection,
    by: readonly PlaylistFacet[],
    from?: number,
  ): TrackFacetSelection => ({
    ...facets,
    ...settleLinkedFacets(index, facets, base, by, from),
  });
  return (
    <TrackFilterPane
      filter={filter}
      service={{
        restore: (next) => page.filter.restore(guid, next),
        togglePreset: (id) => page.filter.togglePreset(guid, id),
        addCondition: (condition) => page.filter.addCondition(guid, condition),
        removeCondition: (key) => page.filter.removeCondition(guid, key),
      }}
      all={all}
      options={options}
      playcount={playcount}
      onSelect={(facet, names) => {
        const from = order.findIndex((one) => one === facet) + 1;
        const facets = settled({ ...filter.facets, [facet]: names }, order, from);
        page.filter.restore(guid, { ...filter, facets });
      }}
      // 取值还没到或取不到时不出这几节，免得先画出空的再撑高
      order={index.length === 0 ? [] : order}
      onOrder={(next) => {
        const by = next.filter(isPlaylistFacet);
        page.filter.pane.setOrder(by);
        const facets = settled(filter.facets, by);
        // 勾选没有变时不重新求值
        if (trackFacetCount(facets) !== trackFacetCount(filter.facets))
          page.filter.restore(guid, { ...filter, facets });
      }}
      folded={folded}
      onFold={(facet) => {
        if (isPlaylistFacet(facet)) page.filter.pane.toggleFolded(facet);
      }}
      query={trackQueryOf(filter, scope).query}
      head={
        <FilterPaneHead
          title={t('query.filterPanel')}
          clear={
            conditions > 0
              ? {
                  label: t('playlistPage.conditionsClear'),
                  run: () => page.filter.clearConditions(guid),
                }
              : undefined
          }
        />
      }
    />
  );
}
