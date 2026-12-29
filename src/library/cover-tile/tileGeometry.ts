// 封面网格响应式排版计算内核
//
// 供封面墙与平铺网格共用；纯函数计算列数、边长与间距

/** 一行图块的几何尺寸，单位 CSS 像素 */
export interface TileMetrics {
  /** 块间距与行间距，用于计算列数 */
  readonly gap: number;
  /** 图块下方两行文字与其上方 2px 留白的总高度，即 `2 × (2 + lineHeight)`；无字档位为 0 */
  readonly textHeight: number;
  readonly lineHeight: number;
}

/**
 * 封面墙默认档（`grid`）的图块几何规范
 * 平铺专辑与歌单网格沿用该规格；间距与首页横排行相同
 */
export const STANDARD_TILE_METRICS: TileMetrics = {
  gap: 16,
  textHeight: 36,
  lineHeight: 16,
};

/**
 * 封面大小不可调的网格与横排的目标边长，与首页横排行在常见窗口宽度下的边长相近
 * 专辑墙与收藏页的边长由用户调，缺省值另见 `TILE_SIZE_DEFAULT`
 */
export const STANDARD_TILE_SIZE = 200;

/** 计算图块单行高度：边长加上行间距，含字档位计入两行文字高度 */
export function gridRowHeight(tileSize: number, metrics: Pick<TileMetrics, 'gap' | 'textHeight'>) {
  return tileSize + metrics.textHeight + metrics.gap;
}

/** 边长允许区间，两端均包含 */
export interface TileBounds {
  readonly min: number;
  readonly max: number;
}

/**
 * 计算铺满一行时边长最接近 `tileSize` 的列数
 * 列数依据网格容器内宽计算，不依赖窗口宽度；未测出有效宽度时返回 1
 */
export function tilesPerRow(containerWidth: number, tileSize: number, gap: number): number {
  if (!(containerWidth > 0) || !(tileSize > 0)) return 1;
  const spacing = Math.max(0, gap);
  return Math.max(1, Math.round((containerWidth + spacing) / (tileSize + spacing)));
}

/** 单行排版结果：列数、边长与实际块间距 */
export interface RowLayout {
  readonly perRow: number;
  readonly tileSize: number;
  readonly spacing: number;
}

/**
 * 计算单行图块几何排版：图块铺满整行，首末两块与容器左右边缘对齐
 *
 * `target` 是目标边长，实际边长随宽度在它上下浮动，列数越多浮动越小
 * 边长取整，行高因此是整数；取整余下的宽度均分进块间距，每处不足 2 像素
 */
export function layoutRow(
  containerWidth: number,
  target: number,
  metrics: Pick<TileMetrics, 'gap'>,
): RowLayout {
  const gap = Math.max(0, metrics.gap);
  if (!(containerWidth > 0)) return { perRow: 1, tileSize: target, spacing: gap };
  const perRow = tilesPerRow(containerWidth, target, gap);
  const tileSize = Math.max(1, Math.floor((containerWidth + gap) / perRow - gap));
  const spacing = perRow > 1 ? (containerWidth - perRow * tileSize) / (perRow - 1) : gap;
  return { perRow, tileSize, spacing };
}

/** 末行不满时，该行各块要右移的列数（空出来的列的一半），让它在网格里居中；其余行为 0 */
export function tailShift(index: number, count: number, perRow: number): number {
  const tail = count % perRow;
  return tail > 0 && index >= count - tail ? (perRow - tail) / 2 : 0;
}

/**
 * 计算平铺网格指定索引项在内容坐标系中的二维位置（CSS 像素）
 * `shift` 是该块在所在行里额外右移的列数，可为小数，此时 `column` 也是小数
 */
export function flatPlace(
  index: number,
  row: Pick<RowLayout, 'perRow' | 'tileSize' | 'spacing'>,
  rowHeight: number,
  shift = 0,
): { readonly column: number; readonly x: number; readonly y: number } {
  const column = (index % row.perRow) + shift;
  return {
    column,
    x: Math.round(column * (row.tileSize + row.spacing)),
    y: Math.floor(index / row.perRow) * rowHeight,
  };
}

/** 计算平铺网格累计总高度（扣除末行外边距，单位 CSS 像素） */
export function flatHeight(count: number, perRow: number, rowHeight: number, gap: number): number {
  const rows = Math.ceil(count / Math.max(1, perRow));
  return rows > 0 ? rows * rowHeight - gap : 0;
}
