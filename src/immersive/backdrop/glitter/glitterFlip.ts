import type { GlitterPaints } from './glitterPalette.ts';

/** 翻动在画面上推进的方向：-1 向左，1 向右，0 没有方向 */
export type FlipWay = -1 | 0 | 1;

/** 一次换曲的翻转。亮片正面为 `GlitterFrame.paints`，背面为 `paints` */
export interface GlitterFlip {
  readonly paints: GlitterPaints;
  /** 开始至今的时间，秒 */
  readonly age: number;
  readonly way: FlipWay;
}

/**
 * 翻转的参数，时间单位为秒。`span` 是扫过画面的时长，`bend` 是水流使前沿弯曲的程度，`lag` 是主色与各辅色依次开始的间隔；
 * `each` 是单颗亮片的翻转时长，`stagger` 是各颗开始时刻的随机错开范围
 */
export const FLIP = { span: 1.2, bend: 0.3, lag: 0.15, each: 0.5, stagger: 0.3 };
/** 全部翻完所需的时间，秒。水流使部分位置推迟，因此长于扫过画面的时长 */
export const FLIP_LENGTH = FLIP.span * (1.1 + FLIP.bend) + 3 * FLIP.lag + FLIP.stagger + FLIP.each;
