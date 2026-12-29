import type { Object3D } from 'three';
import type { Arrangement } from './arrangement.ts';

/** 盒子的放大比例：每毫米对应的 CSS 像素。场景单位为 CSS 像素 */
export const MM = 2.9;
/** 镜头到画面的距离（CSS 像素） */
export const DISTANCE = 1500;
/** 盒宽、盒高（毫米） */
export const CASE_WIDTH = 142;
export const CASE_HEIGHT = 125;

/** 舞台尺寸（CSS 像素） */
export interface StageSize {
  readonly width: number;
  readonly height: number;
  /** 平面封面下方除标题与底部预留高度外，再让出的高度。省略时为 0 */
  readonly below?: number;
}

/**
 * 盒子在队形中的姿态
 *
 * - `yaw`：正对镜头时的偏航角（度）
 * - `wobble`：叠加在转角上的摆动（弧度）
 * - `room`：展开时两侧额外让开的级数
 * - `face`：正对镜头的程度，0 为两侧的朝向，1 为选中项的朝向
 * - `back`：退远的比例。画面位置不变，大小乘以此值
 */
export interface Pose {
  readonly yaw: number;
  readonly wobble: number;
  readonly room: number;
  readonly face: number;
  readonly back: number;
}

/**
 * 盒子的队形，只决定各盒子的位置与朝向。滚动、开合、入场与退场、景深由各队形共用
 *
 * 位置以级为单位：选中的盒子在第 0 级，排在其后的级数为正
 */
export interface Formation {
  /** 立体盒子的排列方式。镜像不改变两侧跟随的节奏 */
  readonly arrangement?: Arrangement;
  /** 向后、向前各绘制的只数。再向外一级之内逐渐淡出 */
  readonly view: { readonly ahead: number; readonly past: number };
  /** 画面外每侧额外创建的只数，用于提前读取封面并印刷书脊 */
  readonly margin: number;
  /** 盒子相对原大的比例。`hero` 是选中的盒子在此基础上的放大倍数 */
  readonly scale: number;
  readonly hero: number;
  /** 选中项的偏航角（度），随拍摆动叠加在此角度上 */
  readonly heroYaw: number;
  /** 距第 0 级不足此级数时逐渐转正 */
  readonly faceSpan: number;
  /** 合着时的景深范围：`from` 级以内清晰，`to` 级以外完全虚化 */
  readonly depth: { readonly from: number; readonly to: number };
  /** 托盘正对时的不透明度 */
  readonly tray: number;
  /** 展开后两页的中心，以舞台中心为原点，单位为舞台宽高的比例，y 轴向上 */
  readonly openSpot: readonly [number, number];
  /** 展开后一页的宽度（毫米），缺省为盒宽 */
  readonly width?: number;
  /** 展开后相对原大的最大放大倍数，缺省采用 CD 盒的统一倍数 */
  openScale?(stage: StageSize): number;
  /** 将盒子摆放到第 `level` 级 */
  place(group: Object3D, level: number, pose: Pose, stage: StageSize): void;
  /** 展开的盒子随整串剩余距离的位移：每级沿 `axis`（单位向量，y 轴向上）移动 `step` 像素，并绕视线转动 `roll` 弧度 */
  slack(stage: StageSize): {
    readonly axis: readonly [number, number];
    readonly step: number;
    readonly roll: number;
  };
  /** 绘制次序：值越大离镜头越远，越先绘制 */
  rank(level: number): number;
  /** 为侧栏让位时模拟镜头平移。盒子横移后，再按横移前后视线的夹角回转，使两侧的透视与让位前相同 */
  readonly panView?: boolean;
  /** 是否为左右镜像的队形。镜像时侧栏在左侧，盒子向右让位 */
  readonly mirrored?: boolean;
  /** 是否排列平面封面（`flatCard.ts`）而非 CD 盒 */
  readonly flat?: boolean;
  /** 第 `level` 级的不透明度，缺省为 1 */
  fade?(level: number): number;
}

/**
 * 左右镜像的队形。位置与转角沿竖直中线翻转，盒子本身不镜像，因此朝向相反，露出原先背对镜头的一侧。
 * 展开的两页只移到镜像的位置，盒盖仍在左、托盘仍在右
 */
export function mirrorFormation(formation: Formation): Formation {
  return {
    ...formation,
    mirrored: true,
    openSpot: [-formation.openSpot[0], formation.openSpot[1]],
    place(group, level, pose, stage) {
      formation.place(group, level, pose, stage);
      group.position.x = -group.position.x;
      const { quaternion: q } = group;
      q.set(q.x, -q.y, -q.z, q.w);
    },
    slack(stage) {
      const { axis, step, roll } = formation.slack(stage);
      return { axis: [-axis[0], axis[1]], step, roll: -roll };
    },
  };
}

/** 需要创建盒子、读取封面并印刷书脊的范围：距选中项的最大只数 */
export const reachOf = (formation: Formation) =>
  Math.max(formation.view.ahead, formation.view.past) + formation.margin;

interface BoxWindow {
  readonly first: number;
  readonly last: number;
}

/**
 * 画面和落点各保留一段连续的盒子，边界含预取余量。远跳时两段之间的盒子等进入画面附近再建。
 * 当前位置可能在两级之间，两端向外取整，保留正在淡出的盒子
 */
export function boxWindows(
  { view, margin: fullMargin, flat }: Formation,
  position: number,
  target: number,
  count: number,
  margin = fullMargin,
): readonly BoxWindow[] {
  if (!count) return [];
  // 筛选后列表可能收短，上一帧的位置会暂时落在新表之外
  const center = Math.max(0, Math.min(count - 1, position));
  const near = Math.min(center, target);
  const far = Math.max(center, target);
  const start = (at: number) => Math.max(0, Math.floor(at) - view.past - margin);
  const end = (at: number) => Math.min(count - 1, Math.ceil(at) + view.ahead + margin);
  if (flat || end(near) + 1 >= start(far)) return [{ first: start(near), last: end(far) }];
  return [
    { first: start(near), last: end(near) },
    { first: start(far), last: end(far) },
  ];
}
