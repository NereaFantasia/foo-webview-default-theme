import { useAtomValueRawSync } from 'jotai/react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import type { Translate } from '../../i18n/translate.ts';
import { FacetConditions } from '../../kit/FacetConditions.tsx';
import { useService } from '../../kit/useService.ts';
import { FilterPane, type FilterPaneSection } from '../../track/filter-pane/FilterPane.tsx';
import { albumsKey } from '../albumServices.ts';
import { FilterPaneHead } from '../../nav/split-view/FilterSplit.tsx';
import { albumFilterStateAtom, allFacetOptionsAtom, facetOptionsAtom } from './albumBrowse.ts';
import styles from './AlbumsFilterPane.module.css';
import { ALBUMS_PANE } from './browserPrefs.ts';
import { FACET_FIELDS, hasFacetSelection, type FacetField, type FacetValue } from './facets.ts';

const LABELS: Readonly<Record<FacetField, MessageKey>> = {
  genre: 'album.facetGenre',
  decade: 'album.facetDecade',
  albumArtist: 'album.facetAlbumArtist',
};

function labelOf(t: Translate, field: FacetField, name: string): string {
  return field === 'decade' ? t('album.decade', { decade: name.slice(0, 4) }) : name;
}

/** 专辑页的筛选栏：年代、流派与专辑艺人三节，数目是专辑张数 */
export function AlbumsFilterPane() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const albums = useService(albumsKey);
  const { facets } = useAtomValueRawSync(albumFilterStateAtom);
  const all = useAtomValueRawSync(allFacetOptionsAtom);
  const options = useAtomValueRawSync(facetOptionsAtom);
  const numbers = new Intl.NumberFormat();
  const sectionOf = (field: FacetField) => {
    const optionOf = ({ name, count }: FacetValue) => ({
      value: name,
      label: labelOf(t, field, name),
      count,
    });
    return {
      label: t(LABELS[field]),
      all: all[field].map(optionOf),
      options: options[field].map(optionOf),
      selected: facets[field],
    };
  };
  const listOf = (field: FacetField): FilterPaneSection => ({
    kind: 'list',
    capacity: all[field].length,
    ...sectionOf(field),
  });
  return (
    <FilterPane
      order={useAtomValueRawSync(ALBUMS_PANE.order)}
      folded={useAtomValueRawSync(ALBUMS_PANE.folded)}
      sections={{
        decade: {
          kind: 'decades',
          ...sectionOf('decade'),
          countText: (count) =>
            t(plural(count, 'album.countOne', 'album.count'), { count: numbers.format(count) }),
        },
        genre: listOf('genre'),
        albumArtist: listOf('albumArtist'),
      }}
      onSelect={albums.browse.selectFacet}
      onOrder={(order) => {
        albums.prefs.setFacetOrder(order);
        albums.browse.settleFacets();
      }}
      onFold={albums.prefs.toggleFolded}
      head={
        <FilterPaneHead
          title={t('query.filterPanel')}
          clear={
            hasFacetSelection(facets)
              ? { label: t('album.facetClear'), run: albums.browse.clearFacets }
              : undefined
          }
        />
      }
    />
  );
}

/** 筛选栏没开时，生效的条件列在结果上方，可以逐个移除 */
export function AlbumFacetConditions() {
  const t = useAtomValueRawSync(translateAtom);
  const { facets } = useAtomValueRawSync(albumFilterStateAtom);
  const albums = useService(albumsKey);
  const chips = FACET_FIELDS.flatMap((field) =>
    [...facets[field]].map((name) => ({
      field,
      name,
      key: JSON.stringify([field, name]),
      label: labelOf(t, field, name),
    })),
  );
  return (
    <FacetConditions
      className={styles.conditions}
      label={t('album.facets')}
      chips={chips}
      removeLabel={(chip) => t('album.facetRemove', { value: chip.label })}
      clearLabel={t('album.facetClear')}
      onRemove={(key) => {
        const chip = chips.find((item) => item.key === key);
        if (chip) albums.browse.toggleFacet(chip.field, chip.name);
      }}
      onClear={albums.browse.clearFacets}
    />
  );
}
