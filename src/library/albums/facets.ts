import { albumArtistOf, albumKeyOf, albumYearOf, type Album } from '../../host/libraryContract.ts';
import type { FacetCounts, FacetIndexRow } from '../../track/filter-pane/linkedFacets.ts';

// 筛选栏的三节：年代、流派、专辑艺人。取值与过滤都按专辑行上的字段，不问宿主：
// 流派比 `genre`（首曲的首个 genre），年代由 `year` 归出，专辑艺人比 `albumArtistOf`
// 一节内多选是 OR，跨节 AND；一节一个都没选就是这一节不设条件

/** 缺省次序，从上到下 */
export const FACET_FIELDS = ['decade', 'genre', 'albumArtist'] as const;
export type FacetField = (typeof FACET_FIELDS)[number];

export interface FacetValue {
  readonly name: string;
  /** 带这个值的专辑张数 */
  readonly count: number;
}

export type FacetOptions = Readonly<Record<FacetField, readonly FacetValue[]>>;
export type FacetSelection = Readonly<Record<FacetField, ReadonlySet<string>>>;

export const EMPTY_FACET_SELECTION: FacetSelection = {
  genre: new Set(),
  decade: new Set(),
  albumArtist: new Set(),
};

/** `2016` 归 `2010s`；没有年份的不归任何年代 */
export function decadeOf(year: string): string | null {
  return /^\d{4}$/.test(year) ? `${year.slice(0, 3)}0s` : null;
}

function valueOf(album: Album, field: FacetField): string | null {
  switch (field) {
    case 'genre':
      return album.genre || null;
    case 'decade':
      return decadeOf(albumYearOf(album));
    case 'albumArtist':
      return albumArtistOf(album) || null;
  }
}

/** 每张专辑在三节里的值；清单换一份才重算 */
export function albumFacetIndexOf(albums: readonly Album[]): FacetIndexRow<FacetField>[] {
  const valuesOf = (album: Album, field: FacetField) => {
    const value = valueOf(album, field);
    return value === null ? [] : [value];
  };
  return albums.map((album) => ({
    key: albumKeyOf(album),
    values: {
      decade: valuesOf(album, 'decade'),
      genre: valuesOf(album, 'genre'),
      albumArtist: valuesOf(album, 'albumArtist'),
    },
  }));
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** 由计数排出三节的取值：流派与专辑艺人按张数多的在前、同数按名字，年代新的在前 */
export function facetOptionsOf(counts: FacetCounts<FacetField>): FacetOptions {
  const valuesOf = (field: FacetField): FacetValue[] =>
    [...(counts.get(field) ?? [])].map(([name, count]) => ({ name, count }));
  const byCount = (field: FacetField) =>
    valuesOf(field).sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
  return {
    decade: valuesOf('decade').sort((a, b) => b.name.localeCompare(a.name)),
    genre: byCount('genre'),
    albumArtist: byCount('albumArtist'),
  };
}

export function hasFacetSelection(selection: FacetSelection): boolean {
  return FACET_FIELDS.some((field) => selection[field].size > 0);
}

export function facetSelectionCount(selection: FacetSelection): number {
  return FACET_FIELDS.reduce((count, field) => count + selection[field].size, 0);
}

/** 按勾选筛专辑；没设条件时原样复制一份 */
export function applyFacets(albums: readonly Album[], selection: FacetSelection): Album[] {
  const active = FACET_FIELDS.filter((field) => selection[field].size > 0);
  if (active.length === 0) return [...albums];
  return albums.filter((album) =>
    active.every((field) => {
      const value = valueOf(album, field);
      return value !== null && selection[field].has(value);
    }),
  );
}

/** 勾上或取消一个值，返回新的勾选；原来的不改 */
export function toggleFacet(
  selection: FacetSelection,
  field: FacetField,
  name: string,
): FacetSelection {
  const next = new Set(selection[field]);
  if (!next.delete(name)) next.add(name);
  return { ...selection, [field]: next };
}

/**
 * 库变了之后，去掉已经没有专辑带着的勾选：留着会筛出 0 张。`options` 是整个媒体库的取值，不能是联动后的
 * 没有要去掉的时原样答回，调用方可按引用判断
 */
export function pruneFacetSelection(
  selection: FacetSelection,
  options: FacetOptions,
): FacetSelection {
  let changed = false;
  const next = { ...selection };
  for (const field of FACET_FIELDS) {
    const offered = new Set(options[field].map((value) => value.name));
    const kept = new Set([...selection[field]].filter((name) => offered.has(name)));
    if (kept.size !== selection[field].size) {
      next[field] = kept;
      changed = true;
    }
  }
  return changed ? next : selection;
}
