/** 横排行的条目尺寸：宽度的下限与上限（像素），以及宽度在两者之间时一屏露出的整张数 */
export interface RailShape {
  readonly min: number;
  readonly max: number;
  readonly per: number;
}

/** 条目多于一屏时，行的右边留给下一张的宽度（像素） */
export const RAIL_PEEK = 44;
/** 相邻两张之间的间距（像素） */
export const RAIL_GAP = 16;

/** 放不下时一屏排整数张再露出半张，看得出后面还有；放得下时每张不超过 `size` */
export function peekShape(rowWidth: number, itemCount: number, size: number): RailShape {
  const whole = Math.max(1, Math.round((rowWidth - size / 2) / (size + RAIL_GAP)));
  if (itemCount <= whole) return { min: 0, max: size, per: itemCount };
  const width = (rowWidth - whole * RAIL_GAP) / (whole + 0.5);
  return { min: 0, max: Infinity, per: (rowWidth - RAIL_PEEK) / (width + RAIL_GAP) };
}

/** 与 railLayout 使用同一套宽度约束。100cqw 是当前行的宽度，拖动分栏时随布局更新 */
export function railItemSize(shape: RailShape, itemCount: number, paged: boolean): string {
  const { min, max, per } = shape;
  const gap = `${RAIL_GAP}px`;
  const base = `(100cqw - ${RAIL_PEEK}px) / ${per} - ${gap}`;
  const fill = paged ? '' : `, (100cqw + ${gap}) / ${Math.max(1, itemCount)} - ${gap}`;
  const limit = Number.isFinite(max) ? `${max}px, ` : '';
  return `min(100cqw, ${limit}max(${min}px, ${base}${fill}))`;
}

export interface RailLayout {
  /** 每张的宽度，像素 */
  readonly width: number;
  /** 一屏露出的整张数 */
  readonly count: number;
  /** 条目多于一屏，要翻页 */
  readonly paged: boolean;
}

/**
 * 横排行的条目宽度与一屏的整张数
 * 行宽变大时宽度只增不减，只在上下限处封顶；一屏放得下时不留露边，宽度撑满到上限
 */
export function railLayout(
  rowWidth: number,
  itemCount: number,
  shape: RailShape,
  gap: number,
): RailLayout {
  const { min, max, per } = shape;
  const room = rowWidth - RAIL_PEEK;
  const width = Math.min(rowWidth, max, Math.max(min, room / per - gap));
  // 浮点误差会让恰好放下的那一张被舍掉
  const count = Math.max(1, Math.floor(room / (width + gap) + 1e-6));
  if (itemCount > count) return { width, count, paged: true };
  const items = Math.max(1, itemCount);
  const filled = Math.min(max, (rowWidth + gap) / items - gap);
  return { width: Math.min(rowWidth, Math.max(width, filled)), count: items, paged: false };
}

/** 翻一页滚动的距离（像素）：一屏的整张数所占的宽度，正好落在条目的吸附点上 */
export const railStep = ({ width, count }: RailLayout): number => count * (width + RAIL_GAP);

/** 共几页，`room` 是最多能滚多远（像素）。最后一页是滚到底的那一屏，不足一整页也算一页 */
export const railPages = (room: number, step: number): number =>
  room > 1 && step > 0 ? Math.ceil((room - 1) / step) + 1 : 1;

/** 滚动位置取整会差出的像素 */
const SCROLL_SLACK = 2;

/**
 * 从滚动位置 `left` 朝 `direction` 翻一页，滚到哪里（像素）
 * 停在两页之间时先对齐那个方向上最近的页边，不跳过还没看到的条目
 */
export function railTarget(left: number, room: number, step: number, direction: 1 | -1): number {
  const page =
    direction > 0
      ? Math.floor((left + SCROLL_SLACK) / step) + 1
      : Math.ceil((left - SCROLL_SLACK) / step) - 1;
  return Math.max(0, Math.min(room, page * step));
}
