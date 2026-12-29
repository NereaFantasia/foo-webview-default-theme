import { Euler, type Object3D } from 'three';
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
 * 横排书架的队形参数
 *
 * 选中的盒子在中间，两侧的盒子书脊朝向镜头，左侧露出封面，右侧露出封底
 *
 * - `first`：第 1 级到中间的距离，单位为盒宽
 * - `pitch`：第 1 级以外每级的间距，单位为盒宽
 * - `back`：两侧盒子的缩小比例
 * - `side`、`fan`：两侧盒子的转角，以及再朝镜头偏转的角度（度）
 * - `hyaw`、`hpitch`：选中项的偏航与俯仰（度）
 * - `y`：队形高出舞台中心的距离，单位为舞台高度
 * - `room`：展开时每让开一级对应的距离，单位为盒宽
 */
const SHELF = {
  first: 0.8,
  pitch: 0.45,
  back: 0.97,
  side: 90,
  fan: 10,
  hyaw: 6,
  hpitch: 3,
  y: 0.02,
  room: 0.4,
} as const;

const lean = new Euler(0, 0, 0, 'YXZ');

/**
 * 将盒子摆放到书架的第 `level` 级，向右为正
 *
 * 第 0 到 1 级之间的距离与偏角以 smoothstep 过渡，在第 1 级处的速度与外侧各级相同。
 * 盒子经过中间时速度与朝向连续，到达中间时正对镜头
 */
function placeOnShelf(group: Object3D, level: number, pose: Pose, stage: StageSize) {
  const out = smooth(0, 1, Math.abs(level));
  const width = CASE_WIDTH * MM;
  const reach =
    (SHELF.pitch * Math.abs(level) + (SHELF.first - SHELF.pitch + SHELF.room * pose.room) * out) *
    width;
  const size = lerp(1, SHELF.back, out) * pose.back;
  const y = SHELF.y * stage.height;
  const yaw = SHELF.side + Math.sign(level) * SHELF.fan * out;
  group.position.set((Math.sign(level) * reach) / size, y / size, DISTANCE * (1 - 1 / size));
  group.quaternion.setFromEuler(
    lean.set(SHELF.hpitch * pose.face * RAD, lerp(yaw, pose.yaw, pose.face) * RAD, pose.wobble),
  );
}

/** 横排书架：每侧绘制 5 只。盒子为原大，选中的盒子不额外放大 */
export const BOOKSHELF: Formation = {
  arrangement: 'shelf',
  view: { ahead: 5, past: 5 },
  margin: 4,
  scale: 1,
  hero: 1,
  heroYaw: SHELF.hyaw,
  faceSpan: 1,
  depth: { from: 3, to: 6 },
  tray: 0.12,
  openSpot: [0, SHELF.y],
  place: placeOnShelf,
  slack: () => ({ axis: [1, 0], step: SHELF.first * CASE_WIDTH * MM, roll: 0 }),
  rank: (level) => Math.abs(level),
  panView: true,
};
