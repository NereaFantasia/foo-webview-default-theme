import { describe, expect, it } from 'vitest';
import {
  FACET_ORDER,
  facetIndexOf,
  linkedFacetOptions,
  settleLinkedFacets,
} from '../../../../src/track/filter-pane/linkedFacets.ts';
import {
  EMPTY_TRACK_FACETS,
  type TrackFacet,
  type TrackFacetSelection,
} from '../../../../src/track/trackFacets.ts';

const row = (handle: string, genre: string, date: string, artist: string) => ({
  handle,
  genre,
  date,
  artist,
  artists: [artist],
  album: `${artist} ${date}`,
  albumArtists: [artist],
  absolutePath: `E:\\${handle}`,
});

const INDEX = facetIndexOf([
  row('a', 'Hip-Hop', '1994', 'Pete Rock'),
  row('b', 'Hip-Hop, Jazz', '2003', 'Madlib'),
  row('c', 'Jazz', '1959', 'Miles Davis'),
  row('d', 'Jazz', '1969', 'Miles Davis'),
]);

const picked = (change: Partial<Record<TrackFacet, string[]>>): TrackFacetSelection => ({
  ...EMPTY_TRACK_FACETS,
  ...Object.fromEntries(Object.entries(change).map(([facet, names]) => [facet, new Set(names)])),
});

function counts(selection: TrackFacetSelection, facet: TrackFacet, base: string[] | null = null) {
  const options = linkedFacetOptions(INDEX, selection, base && new Set(base), FACET_ORDER);
  return Object.fromEntries(options[facet].map((value) => [value.name, value.count]));
}

describe('联动的取值', () => {
  it('选了流派，艺人只剩这个流派的，流派自己仍是全部，可以直接换选', () => {
    const jazz = picked({ genre: ['Jazz'] });
    expect(counts(jazz, 'artist')).toEqual({ 'Miles Davis': 2, Madlib: 1 });
    expect(counts(jazz, 'genre')).toEqual({ Jazz: 3, 'Hip-Hop': 2 });
  });

  it('选了艺人不收窄上面的流派，年代的首数按选中的艺人数', () => {
    const miles = picked({ artist: ['Miles Davis'] });
    expect(counts(miles, 'genre')).toEqual({ Jazz: 3, 'Hip-Hop': 2 });
    expect(counts(miles, 'decade')).toEqual({ '1960s': 1, '1950s': 1 });
  });

  it('年代列成一栏时与别的栏一样，不受后面几栏的限制', () => {
    const miles = picked({ artist: ['Miles Davis'] });
    const { decade } = linkedFacetOptions(INDEX, miles, null, FACET_ORDER, 'list');
    expect(decade.map((value) => value.name)).toEqual(['2000s', '1990s', '1960s', '1950s']);
  });

  it('分面以外的条件先筛一遍；选中的值数到 0 首也留着，能取消', () => {
    expect(counts(picked({ genre: ['Hip-Hop'] }), 'genre', ['c', 'd'])).toEqual({
      Jazz: 2,
      'Hip-Hop': 0,
    });
  });
});

/** 换一栏的勾选，只整理它下面的各栏，同筛选栏里点选 */
const pick = (
  before: TrackFacetSelection,
  facet: TrackFacet,
  names: string[],
  order = FACET_ORDER,
) =>
  settleLinkedFacets(
    INDEX,
    { ...before, [facet]: new Set(names) },
    null,
    order,
    order.indexOf(facet) + 1,
  );

describe('换选与换次序', () => {
  it('换了流派，下面对不上的勾选去掉、对得上的留下', () => {
    const before = picked({ genre: ['Hip-Hop'], artist: ['Pete Rock', 'Madlib'] });
    const after = pick(before, 'genre', ['Jazz']);
    expect([...after.genre]).toEqual(['Jazz']);
    expect([...after.artist]).toEqual(['Madlib']);
  });

  it('换艺人不动上面的流派与年代', () => {
    const after = pick(picked({ decade: ['1960s'], genre: ['Jazz'] }), 'artist', ['Miles Davis']);
    expect([...after.decade]).toEqual(['1960s']);
    expect([...after.genre]).toEqual(['Jazz']);
  });

  it('曲目还没读到时不动勾选', () => {
    const before = picked({ genre: ['Jazz'], artist: ['Miles Davis'] });
    expect(settleLinkedFacets([], before, null, FACET_ORDER)).toBe(before);
  });

  it('艺人排到流派上面后反过来收窄：艺人是全部，流派只剩这位艺人有的', () => {
    const order: TrackFacet[] = ['artist', 'genre', 'decade', 'album'];
    const miles = picked({ artist: ['Miles Davis'] });
    const options = linkedFacetOptions(INDEX, miles, null, order);
    expect(options.artist).toHaveLength(3);
    expect(options.genre.map((value) => value.name)).toEqual(['Jazz']);
  });

  it('换次序时去掉对不上的勾选；下面还没整理的一栏不会连累中间的一栏', () => {
    const order: TrackFacet[] = ['artist', 'genre', 'decade', 'album'];
    const moved = settleLinkedFacets(
      INDEX,
      picked({ genre: ['Hip-Hop', 'Jazz'], artist: ['Miles Davis'] }),
      null,
      order,
    );
    expect([...moved.genre]).toEqual(['Jazz']);
    // 年代在流派与艺人之间：换成 Hip-Hop 后 1990 年代仍有曲目，Miles Davis 才是对不上的
    const between: TrackFacet[] = ['genre', 'decade', 'artist', 'album'];
    const after = pick(
      picked({ genre: ['Jazz'], decade: ['1990s', '1950s'], artist: ['Miles Davis'] }),
      'genre',
      ['Hip-Hop'],
      between,
    );
    expect([...after.decade]).toEqual(['1990s']);
    expect([...after.artist]).toEqual([]);
  });
});
