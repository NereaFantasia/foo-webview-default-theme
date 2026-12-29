import { albumYearOf, type Album } from '../../host/libraryContract.ts';

export type AlbumOrderField = 'year' | 'name';

/**
 * 艺人页专辑的排序：按年份时缺失年份的专辑始终置于末尾，键相同的专辑保持原有相对次序
 */
export function orderAlbums<T>(
  items: readonly T[],
  albumOf: (item: T) => Album,
  field: AlbumOrderField,
  descending: boolean,
): T[] {
  const sign = descending ? -1 : 1;
  return [...items].sort((a, b) => {
    const left = albumOf(a);
    const right = albumOf(b);
    if (field === 'name') return sign * left.name.localeCompare(right.name);
    const leftYear = albumYearOf(left);
    const rightYear = albumYearOf(right);
    if (!leftYear || !rightYear) return Number(!leftYear) - Number(!rightYear);
    return sign * leftYear.localeCompare(rightYear);
  });
}

/**
 * 专辑按发行年份降序排列：缺失年份的专辑置于末尾，相同年份保持原有相对次序
 */
export function newestFirst<T>(items: readonly T[], albumOf: (item: T) => Album): T[] {
  return orderAlbums(items, albumOf, 'year', true);
}
