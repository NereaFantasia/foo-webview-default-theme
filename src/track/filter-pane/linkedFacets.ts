import {
  bump,
  facetOptionsOf,
  genresOf,
  trackFacetValues,
  type FacetTrack,
  type TrackFacet,
  type TrackFacetOptions,
} from '../trackFacets.ts';

/** 一条记录（一首曲目或一张专辑）在各栏里的值；媒体库换一份才重算，每次改选只重新计数 */
export interface FacetIndexRow<T extends string> {
  readonly key: string;
  readonly values: Readonly<Record<T, readonly string[]>>;
}

export type FacetPicks<T extends string> = Readonly<Record<T, ReadonlySet<string>>>;

export function facetIndexOf<Row extends FacetTrack & { readonly handle: string }>(
  tracks: Iterable<Row>,
  valuesOf: (track: Row) => readonly string[] = genresOf,
): FacetIndexRow<TrackFacet>[] {
  return Array.from(tracks, (track) => ({
    key: track.handle,
    values: trackFacetValues(track, valuesOf(track)),
  }));
}

/** 曲目四栏的缺省次序，从上到下 */
export const FACET_ORDER: readonly TrackFacet[] = ['decade', 'genre', 'artist', 'album'];

/** 各栏每个值的条数 */
export type FacetCounts<T extends string> = ReadonlyMap<T, ReadonlyMap<string, number>>;

/**
 * 联动后各栏每个值的条数，按 `order` 从上到下收窄：一栏的取值受它上面各栏的勾选限制，不受下面的限制，上面的栏
 * 因此总能换选。年代画成柱子（`bars`）时每一根都在，它的条数按其余各栏的勾选数，与排在第几无关；列成一栏
 * （`list`）时与别的栏一样
 * `base` 是满足分面以外各项条件的记录，null 是全部
 *
 * 选中的值数到 0 时仍留着，否则没有取消它的入口
 */
export function linkedCounts<T extends string>(
  index: readonly FacetIndexRow<T>[],
  picks: FacetPicks<T>,
  base: ReadonlySet<string> | null,
  order: readonly T[],
  decades: 'bars' | 'list' = 'bars',
): FacetCounts<T> {
  const counts = new Map(order.map((facet) => [facet, new Map<string, number>()]));
  const add = (facet: T, names: readonly string[]) => {
    const column = counts.get(facet);
    if (column) for (const name of names) bump(column, name);
  };
  const chart = decades === 'bars' ? order.find((facet) => facet === 'decade') : undefined;
  for (const { key, values } of index) {
    if (base && !base.has(key)) continue;
    let above = true;
    let lists = true;
    for (const facet of order) {
      if (above && facet !== chart) add(facet, values[facet]);
      if (picks[facet].size === 0 || values[facet].some((name) => picks[facet].has(name))) continue;
      above = false;
      if (facet === chart) continue;
      lists = false;
      break;
    }
    if (lists && chart) add(chart, values[chart]);
  }
  for (const [facet, column] of counts)
    for (const name of picks[facet]) if (!column.has(name)) column.set(name, 0);
  return counts;
}

/** 曲目各栏联动后的取值清单；`order` 里没有的栏是空的 */
export function linkedFacetOptions<T extends TrackFacet>(
  index: readonly FacetIndexRow<T>[],
  picks: FacetPicks<T>,
  base: ReadonlySet<string> | null,
  order: readonly T[],
  decades?: 'bars' | 'list',
): TrackFacetOptions {
  const counts: FacetCounts<TrackFacet> = linkedCounts(index, picks, base, order, decades);
  const column = (facet: TrackFacet) => counts.get(facet) ?? new Map<string, number>();
  return facetOptionsOf({
    genre: column('genre'),
    decade: column('decade'),
    artist: column('artist'),
    album: column('album'),
  });
}

/**
 * 从 `order` 的第 `from` 栏起往下，去掉在上面各栏的限制下一条都不剩的勾选。换了某一栏的勾选、或调了次序之后用，
 * 免得筛出空结果，或留下一个 0 条的勾选。`index` 为空（还没读到）时无从判断，原样答回
 */
export function settleLinkedFacets<T extends string>(
  index: readonly FacetIndexRow<T>[],
  picks: FacetPicks<T>,
  base: ReadonlySet<string> | null,
  order: readonly T[],
  from = 0,
): FacetPicks<T> {
  if (index.length === 0) return picks;
  const below = order.slice(from);
  // 逐栏往下加，还没轮到的先当作没勾，它们不该限制上面的栏
  const settled: Record<T, ReadonlySet<string>> = { ...picks };
  for (const facet of below) settled[facet] = new Set();
  for (const facet of below) {
    if (picks[facet].size === 0) continue;
    const left = linkedCounts(index, settled, base, order).get(facet);
    settled[facet] = new Set([...picks[facet]].filter((name) => left?.has(name)));
  }
  return settled;
}
