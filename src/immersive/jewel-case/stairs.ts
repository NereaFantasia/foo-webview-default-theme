import { Euler, Quaternion, type Object3D } from 'three';
import {
  CASE_WIDTH,
  DISTANCE,
  MM,
  type Formation,
  type Pose,
  type StageSize,
} from './formation.ts';
import { lerp, smooth } from './springs.ts';

const RAD = Math.PI / 180;

/**
 * 螺旋阶梯的队形参数
 *
 * 盒子的中心位于一条直线上，从舞台左下延伸到右上。相邻盒子相互重叠，每只比前一只多转 `spin` 度。
 * 选中的盒子在第 0 级，位于直线中段。级数为正的向右上排列，逐渐变小；级数为负的向左下排列，离镜头更近
 *
 * - `scale`：阶梯上的盒子相对原大的比例
 * - `hero`：选中的盒子在此基础上的放大倍数
 * - `space`：选中项处一级的间距，单位为盒宽
 * - `shrink`、`grow`：向后、向前每级的缩放比例
 * - `gap`、`lead`：选中项后方、前方额外让开的级数
 */
const STAIRS = {
  spin: 29,
  scale: 0.87,
  hero: 1.2,
  space: 0.73,
  shrink: 0.93,
  grow: 1.01,
  gap: 0.95,
  lead: 1.1,
} as const;

/**
 * 盒子的朝向（度）
 *
 * - `hyaw`、`hpitch`：选中项的偏航与俯仰
 * - `yaw`、`pitch`：右上方盒子的偏航与俯仰
 * - `yawp`、`pitchp`：左下方盒子的偏航与俯仰
 * - `yawk`、`pitchk`：离选中项每远一只增加的角度
 * - `follow`：偏航与自转的先后。1 为先偏航再自转，偏航方向随盒子转动；0 为先自转再偏航，所有盒子朝同一侧偏。
 *   中间值按比例过渡
 */
const FACING = {
  hyaw: 3,
  hpitch: 3,
  yaw: -40,
  pitch: -10,
  yawp: -40,
  pitchp: -13,
  yawk: 12,
  pitchk: 0,
  follow: 0.55,
} as const;

/** 选中项的位置与直线指向的远端，以舞台中心为原点，单位为舞台宽高的比例，y 轴向上 */
const SPOT = { hero: [0, -0.01], far: [0.37, 0.47] } as const;

/** 直线的方向（单位向量，y 轴向上），由选中项指向右上远端 */
function stairAxis(stage: StageSize): readonly [number, number] {
  const dx = (SPOT.far[0] - SPOT.hero[0]) * stage.width;
  const dy = (SPOT.far[1] - SPOT.hero[1]) * stage.height;
  const length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
}

/** 首项为 1 的等比数列前 n 项和，n 可含小数。每级的间距随盒子大小等比变化，此值即 n 级的累计距离 */
const run = (ratio: number, n: number) =>
  Math.abs(ratio - 1) < 1e-6 ? n : (ratio ** n - 1) / (ratio - 1);

const tilt = new Euler(0, 0, 0, 'ZYX');
const fixedLean = new Euler(0, 0, 0, 'YXZ');
const leaned = new Quaternion();

/**
 * 将盒子摆放到阶梯的第 `level` 级
 *
 * 先计算画面上的位置，再放到使画面大小等于缩放倍数的深度，因此透视与实际距离一致。
 * 选中项两侧的空隙固定在第 0 级两侧，按到第 0 级的距离平滑加入，盒子经过时速度连续。
 * 两侧的朝向在第 0 级前后各半级内过渡
 */
function placeOnStairs(group: Object3D, level: number, pose: Pose, stage: StageSize) {
  const near = smooth(0, 1.25, Math.abs(level));
  const along =
    level + (level > 0 ? STAIRS.gap + pose.room * 0.4 : -STAIRS.lead - pose.room) * near;
  const size = (along >= 0 ? STAIRS.shrink ** along : STAIRS.grow ** -along) * pose.back;
  const reach =
    (along >= 0 ? run(STAIRS.shrink, along) : -run(STAIRS.grow, -along)) *
    STAIRS.space *
    CASE_WIDTH *
    MM *
    STAIRS.scale;
  const [ax, ay] = stairAxis(stage);
  const sx = SPOT.hero[0] * stage.width + ax * reach;
  const sy = SPOT.hero[1] * stage.height + ay * reach;
  group.position.set(sx / size, sy / size, DISTANCE * (1 - 1 / size));
  const beyond = Math.max(0, Math.abs(level) - 1);
  const roll = STAIRS.spin * RAD * level + pose.wobble;
  const up = smooth(-0.5, 0.5, level);
  const sideYaw = lerp(FACING.yawp, FACING.yaw, up) + FACING.yawk * beyond;
  const sidePitch = lerp(FACING.pitchp, FACING.pitch, up) + FACING.pitchk * beyond;
  const leanYaw = lerp(sideYaw, pose.yaw, pose.face) * RAD;
  const leanPitch = lerp(sidePitch, FACING.hpitch, pose.face) * RAD;
  leaned.setFromEuler(tilt.set(leanPitch, leanYaw, roll));
  group.quaternion
    .setFromEuler(fixedLean.set(leanPitch, leanYaw, roll))
    .slerp(leaned, FACING.follow);
}

/** 螺旋阶梯：画面中最多七只盒子，包括选中的一只与前后各三只 */
export const STAIRCASE: Formation = {
  arrangement: 'stairs',
  view: { ahead: 3, past: 3 },
  margin: 6,
  scale: STAIRS.scale,
  hero: STAIRS.hero,
  heroYaw: FACING.hyaw,
  faceSpan: 1.25,
  depth: { from: 1, to: 2.2 },
  tray: 0.34,
  openSpot: [-0.02, -0.01],
  place: placeOnStairs,
  slack: (stage) => ({
    axis: stairAxis(stage),
    step: STAIRS.space * CASE_WIDTH * MM * STAIRS.scale,
    roll: STAIRS.spin * RAD,
  }),
  rank: (level) => level,
};
