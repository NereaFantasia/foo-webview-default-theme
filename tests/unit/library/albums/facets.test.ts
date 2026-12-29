import { describe, expect, it } from 'vitest';
import {
  albumFacetIndexOf,
  applyFacets,
  decadeOf,
  EMPTY_FACET_SELECTION,
  FACET_FIELDS,
  facetOptionsOf,
  facetSelectionCount,
  hasFacetSelection,
  pruneFacetSelection,
  toggleFacet,
  type FacetSelection,
} from '../../../../src/library/albums/facets.ts';
import type { Album } from '../../../../src/host/libraryContract.ts';
import { linkedCounts } from '../../../../src/track/filter-pane/linkedFacets.ts';
import { albumRow } from '../../../fixtures/libraryRows.ts';

const albums = [
  albumRow('A', 'Miles', { genre: 'Jazz', year: '1959-08-17' }),
  albumRow('B', 'Miles', { genre: 'Jazz', year: '1970' }),
  albumRow('C', 'Various', { genre: 'Rock', year: '' }),
  albumRow('D', 'Solo', { genre: '', year: '1965' }),
];

const optionsOf = (rows: readonly Album[], picks: FacetSelection = EMPTY_FACET_SELECTION) =>
  facetOptionsOf(linkedCounts(albumFacetIndexOf(rows), picks, null, FACET_FIELDS));

describe('取值', () => {
  it('三节都按专辑行算：数目是张数，多的在前；年代新的在前；没有值的不列', () => {
    expect(optionsOf(albums)).toEqual({
      genre: [
        { name: 'Jazz', count: 2 },
        { name: 'Rock', count: 1 },
      ],
      decade: [
        { name: '1970s', count: 1 },
        { name: '1960s', count: 1 },
        { name: '1950s', count: 1 },
      ],
      albumArtist: [
        { name: 'Miles', count: 2 },
        { name: 'Solo', count: 1 },
        { name: 'Various', count: 1 },
      ],
    });
  });

  it('album artist 标签在而值为空：按回落到的 artist 列进去', () => {
    const untagged = [albumRow('X', 'Only Artist', { albumArtist: '' })];
    expect(optionsOf(untagged).albumArtist).toEqual([{ name: 'Only Artist', count: 1 }]);
  });

  it('库里没有的勾选去掉，还在的留着；没有要去掉的时原样答回', () => {
    const picks = toggleFacet(toggleFacet(EMPTY_FACET_SELECTION, 'genre', 'Jazz'), 'genre', 'Rock');
    expect(pruneFacetSelection(picks, optionsOf(albums))).toBe(picks);
    const left = pruneFacetSelection(picks, optionsOf(albums.slice(0, 2)));
    expect([...left.genre]).toEqual(['Jazz']);
  });
});

describe('applyFacets', () => {
  it('列内 OR、跨列 AND；没勾的列不设条件', () => {
    const jazzOr60s = toggleFacet(
      toggleFacet(EMPTY_FACET_SELECTION, 'decade', '1960s'),
      'decade',
      '1950s',
    );
    expect(applyFacets(albums, jazzOr60s).map((album) => album.name)).toEqual(['A', 'D']);
    const jazz50s = toggleFacet(jazzOr60s, 'genre', 'Jazz');
    expect(applyFacets(albums, jazz50s).map((album) => album.name)).toEqual(['A']);
    expect(applyFacets(albums, EMPTY_FACET_SELECTION)).toHaveLength(4);
  });

  it('勾两次等于没勾；计数与有无跟着变，原勾选不改', () => {
    const once = toggleFacet(EMPTY_FACET_SELECTION, 'genre', 'Rock');
    expect(facetSelectionCount(once)).toBe(1);
    expect(hasFacetSelection(once)).toBe(true);
    const twice = toggleFacet(once, 'genre', 'Rock');
    expect(hasFacetSelection(twice)).toBe(false);
    expect(once.genre.has('Rock')).toBe(true);
    expect(EMPTY_FACET_SELECTION.genre.size).toBe(0);
  });
});

describe('decadeOf', () => {
  it('四位年份归年代，其余不归', () => {
    expect(decadeOf('2016')).toBe('2010s');
    expect(decadeOf('')).toBeNull();
    expect(decadeOf('16')).toBeNull();
  });
});
