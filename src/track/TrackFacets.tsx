import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useMemo } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { FacetPanel } from '../kit/FacetPanel.tsx';
import {
  linkedFacetOptions,
  settleLinkedFacets,
  type FacetIndexRow,
} from './filter-pane/linkedFacets.ts';
import { FACET_LABELS, facetValueLabel } from './filterLabels.ts';
import { TRACK_FACETS, toggleTrackFacet, type TrackFacet } from './trackFacets.ts';
import type { TrackFilterService } from './trackFilterState.ts';

export interface TrackFacetsProps {
  readonly service: Pick<TrackFilterService, 'state' | 'restore'>;
  /** 集合里每首曲目在各栏里的值，见 `facetIndexOf` */
  readonly index: readonly FacetIndexRow<TrackFacet>[];
  /** 满足分面以外各项条件的曲目；null 是集合里的全部 */
  readonly base: ReadonlySet<string> | null;
  readonly tabs?: boolean;
}

/** 筛选浮层里的曲目分面，从左到右联动：左边的勾选收窄右边的取值，换了左边的，右边对不上的勾选随之去掉 */
export function TrackFacets({ service, index, base, tabs }: TrackFacetsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const { facets } = useAtomValueRawSync(service.state);
  const options = useMemo(
    () => linkedFacetOptions(index, facets, base, TRACK_FACETS, 'list'),
    [index, facets, base],
  );
  return (
    <FacetPanel
      label={t('songs.facets')}
      tabs={tabs}
      columns={TRACK_FACETS.map((facet) => ({
        id: facet,
        label: t(FACET_LABELS[facet]),
        selected: facets[facet],
        options: options[facet].map(({ name, count, label }) => ({
          value: name,
          label: label ?? facetValueLabel(facet, name, t),
          count,
        })),
      }))}
      onToggle={(facet, name) => {
        // 清掉一整栏时同一次点击里连着调几次，每次都要接着上一次的结果
        const filter = store.get(service.state);
        const picked = toggleTrackFacet(filter.facets, facet, name);
        const from = TRACK_FACETS.indexOf(facet) + 1;
        const settled = settleLinkedFacets(index, picked, base, TRACK_FACETS, from);
        service.restore({ ...filter, facets: settled });
      }}
    />
  );
}
