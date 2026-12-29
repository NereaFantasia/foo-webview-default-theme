import { useAtomValueRawSync } from 'jotai/react';
import { playStatsAtom } from '../playStats.ts';
import { FilterConditions } from '../../track/FilterConditions.tsx';
import type { TrackFilter } from '../../track/trackFilter.ts';
import { useService } from '../../kit/useService.ts';
import { songsKey } from './songsServices.ts';

/** 筛选栏没开时的条件行：没有条件就不出，添加条件在筛选栏里 */
export function SongsConditions({ filter }: { readonly filter: TrackFilter }) {
  const songs = useService(songsKey);
  const { available } = useAtomValueRawSync(playStatsAtom);
  return (
    <FilterConditions
      filter={filter}
      playcount={available}
      hideWhenEmpty
      onAdd={songs.filter.addCondition}
      onClear={songs.filter.clearConditions}
      onRemove={({ ref }) => {
        if (ref.kind === 'preset') songs.filter.togglePreset(ref.id);
        else if (ref.kind === 'condition') songs.filter.removeCondition(ref.key);
        else songs.filter.toggleFacet(ref.facet, ref.name);
      }}
    />
  );
}
