import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { useService } from '../../../kit/useService.ts';
import { facetIndexOf } from '../../../track/filter-pane/linkedFacets.ts';
import { TrackFacets } from '../../../track/TrackFacets.tsx';
import { useGenreValues } from '../../useGenreValues.ts';
import { foldersKey } from '../foldersServices.ts';
import { foldersFacetBaseAtom } from './foldersResults.ts';

export function FoldersFacets({
  tracks,
  tabs,
}: {
  readonly tracks: readonly LibraryTrack[];
  readonly tabs: boolean;
}) {
  const folders = useService(foldersKey);
  const base = useAtomValueRawSync(foldersFacetBaseAtom);
  // 显示串里有逗号才需要补读；补读要整库曲目，没有这种曲目时不去读
  const valuesOf = useGenreValues(tracks.some((track) => track.genre.includes(', ')));
  const index = useMemo(() => facetIndexOf(tracks, valuesOf ?? undefined), [tracks, valuesOf]);
  return <TrackFacets service={folders.results} index={index} base={base} tabs={tabs} />;
}
