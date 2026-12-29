/**
 * 平面 Coverflow 的槽位与版面计算
 *
 * 选中的封面位于第 0 级，两侧各显示 3 张。距离与尺寸以选中封面的边长为单位
 */

/** 绘制范围。与选中项的距离达到此级数的封面不可见 */
const RENDER_RADIUS = 4;

/** 封面在某一位置的姿态 */
export interface Pose {
  /** 中心到舞台中线的水平距离，单位为选中封面的边长 */
  readonly offset: number;
  /** 边长相对选中封面的比例 */
  readonly size: number;
  /** 绕竖轴的偏转角（度） */
  readonly tilt: number;
  readonly opacity: number;
}

interface SlotSpec {
  readonly offset: number;
  readonly size: number;
  /** 偏转角的绝对值（度），方向由所在的一侧决定 */
  readonly angle: number;
  readonly opacity: number;
}

/**
 * 各级槽位的规格，下标为到选中项的级数。最后一项是淡出的终点。
 * 两侧封面的边长与偏转角不宜增大，否则封面重叠过密、偏转过度
 */
const SLOTS: readonly SlotSpec[] = [
  { offset: 0, size: 1, angle: 0, opacity: 1 },
  { offset: 0.9375, size: 0.62, angle: 20, opacity: 0.95 },
  { offset: 1.375, size: 0.44, angle: 26, opacity: 0.8 },
  { offset: 1.75, size: 0.31, angle: 30, opacity: 0.6 },
  { offset: 2.0625, size: 0.22, angle: 30, opacity: 0 },
];

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/**
 * 计算距选中项 `d` 级处的姿态
 *
 * 整数级采用 `SLOTS` 中的值，级间线性插值。左右两侧的偏转方向相反。`d` 的绝对值达到 `RENDER_RADIUS` 时完全透明
 */
export function slotAt(d: number): Pose {
  const distance = Math.min(Math.abs(d), RENDER_RADIUS);
  const low = Math.min(Math.floor(distance), RENDER_RADIUS - 1);
  const t = distance - low;
  const from = SLOTS[low] as SlotSpec;
  const to = SLOTS[low + 1] as SlotSpec;
  const side = d < 0 ? -1 : 1;
  return {
    offset: side * lerp(from.offset, to.offset, t),
    size: lerp(from.size, to.size, t),
    tilt: -side * lerp(from.angle, to.angle, t),
    opacity: lerp(from.opacity, to.opacity, t),
  };
}

/** 封面边长相对舞台高度的比例，如 1280 × 800 时为 400。与分栏预设的封面大小相同，避免进出模式时封面先缩小再放大 */
const COVER_HEIGHT_SHARE = 0.5;
/** 封面上沿到舞台顶部的最小距离（像素），为顶部的按键留出空间 */
const TOP_MIN = 56;
/** 为底部播放栏预留的高度（像素），由栏高 88（与主窗口底栏 LCD 中档相同）与下边距 12 组成 */
export const BAR_HEIGHT = 100;
/** 封面下方预留的高度（像素）：标题与副标题 76，上下间隔各 24，以及播放栏的高度 */
const BELOW_COVER = 124 + BAR_HEIGHT;
/** 封面边长相对舞台宽度的最大比例 */
const COVER_WIDTH_SHARE = 0.8;
/** 最外一级封面的外缘到中线的距离，单位为选中封面的边长 */
const OUTER_REACH = (() => {
  const outer = SLOTS[RENDER_RADIUS - 1] as SlotSpec;
  return outer.offset + outer.size / 2;
})();

export interface CoverflowLayout {
  /** 选中封面的边长（像素） */
  readonly cover: number;
  /** 选中封面上沿到舞台顶部的距离（像素） */
  readonly top: number;
  /** 两侧封面水平间距的缩放系数。为 1 时采用槽位规格，宽度不足时小于 1，使两侧各三张封面保持在舞台内 */
  readonly spread: number;
}

/**
 * 由舞台尺寸计算选中封面的边长与位置，以及两侧封面的间距
 *
 * 封面边长为舞台高度的一半，并受预留高度与宽度比例限制。封面垂直居中，下方空间不足时上移，但不超出 `TOP_MIN`。
 * 宽度不足以容纳最外一级封面时，按比例缩小水平间距。结果取整，避免次像素引起的模糊与抖动
 */
export function coverflowLayout(frame: {
  readonly width: number;
  readonly height: number;
  /** 封面下方除标题与底部预留高度外，再让出的高度（像素） */
  readonly below?: number;
}): CoverflowLayout {
  const below = BELOW_COVER + (frame.below ?? 0);
  const cover = Math.max(
    0,
    Math.floor(
      Math.min(
        frame.height * COVER_HEIGHT_SHARE,
        frame.height - TOP_MIN - below,
        frame.width * COVER_WIDTH_SHARE,
      ),
    ),
  );
  const centered = Math.round((frame.height - cover) / 2);
  const top = Math.max(TOP_MIN, Math.min(centered, frame.height - below - cover));
  const spread = cover > 0 ? Math.min(1, frame.width / 2 / (cover * OUTER_REACH)) : 1;
  return { cover, top, spread };
}
