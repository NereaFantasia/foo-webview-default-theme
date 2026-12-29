/** 每列最多几首 */
export const TRACK_ROWS = 4;

/** 按宽度（CSS 像素）排几列曲目；条数不够时少排几列，不留空列 */
export function trackColumns(width: number, count: number): number {
  const fit = width >= 1500 ? 4 : width >= 1080 ? 3 : width >= 640 ? 2 : 1;
  return Math.min(fit, Math.max(1, Math.ceil(count / TRACK_ROWS)));
}

/**
 * 竖着读的次序换成先横后竖的次序，交给按行排的列表后，每一列从上到下是相邻的几项。
 * 除不尽时前几列多一项，空位只留在末行
 */
export function byColumns<T>(items: readonly T[], columns: number): readonly T[] {
  const rows = Math.ceil(items.length / columns);
  const full = items.length % columns || columns;
  const startOf = (column: number) =>
    column <= full ? column * rows : full * rows + (column - full) * (rows - 1);
  return Array.from({ length: items.length }, (_, at) => {
    const column = at % columns;
    return items[startOf(column) + Math.floor(at / columns)];
  }).filter((item): item is T => item !== undefined);
}
