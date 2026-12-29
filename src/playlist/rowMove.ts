import type { PlaylistItem } from './playlistView.ts';

/** `planRowMove` 的结果 */
export interface RowMovePlan {
  /** `playlist.reorder` 的排列：`order[i]` 是移动后位于第 i 行的那一行当前的行号 */
  readonly order: readonly number[];
  /** 移动后第一条被移动行的行号 */
  readonly start: number;
}

/**
 * 把 `rows` 整体移到 `position` 之前，移动的行保持原有相对顺序。`rows` 是升序且不重复的行号，`position`
 * 取 0 到 `total`，二者都按移动前的行号计。参数无效或移动后列表不变时返回 null
 */
export function planRowMove(
  total: number,
  rows: readonly number[],
  position: number,
): RowMovePlan | null {
  if (rows.length === 0 || position < 0 || position > total) return null;
  for (const [at, row] of rows.entries()) {
    if (!Number.isInteger(row) || row < 0 || row >= total) return null;
    if (at > 0 && row <= (rows[at - 1] ?? -1)) return null;
  }
  const unmoved: number[] = [];
  let before = 0;
  let next = 0;
  for (let row = 0; row < total; row += 1) {
    if (rows[next] === row) {
      next += 1;
      continue;
    }
    if (row < position) before += 1;
    unmoved.push(row);
  }
  const order = [...unmoved.slice(0, before), ...rows, ...unmoved.slice(before)];
  if (order.every((row, at) => row === at)) return null;
  return { order, start: before };
}

/**
 * 把条目流中第 `boundary` 条之前的落点换算为宿主列表的位置：取这一条或其后第一条曲目行的行号，遇到分组头
 * 时取组内第一行；落在末尾时为 `total`。空位不占位置。分组的起止仍在重新读取时位置不可靠，返回 null
 */
export function positionAt(
  items: readonly PlaylistItem[],
  boundary: number,
  total: number,
): number | null {
  for (let at = boundary; at < items.length; at += 1) {
    const item = items[at];
    if (item?.kind === 'row') return item.order;
    if (item?.kind === 'group') return item.data.pending ? null : item.data.start;
  }
  return total;
}
