import { Euler, type Object3D } from 'three';
import { coverflowLayout, slotAt } from '../scene/coverflowSlots.ts';
import { FLAT_MM } from './flatCard.ts';
import { DISTANCE, MM, type Formation, type Pose, type StageSize } from './formation.ts';
import { lerp } from './springs.ts';

const RAD = Math.PI / 180;
/** 每侧绘制的张数。再向外一级之内逐渐淡出 */
const SIDE = 3;

const lean = new Euler(0, 0, 0, 'YXZ');

/**
 * 按平面 Coverflow 的槽位摆放第 `level` 级。位置、大小与偏角取自 `slotAt`，封面边长与上沿取自 `coverflowLayout`。
 * 大小通过深度实现，画面位置不变。展开时两侧向外让开 `pose.room` 级，紧邻选中项的封面按距离逐渐让开
 */
function placeFlat(group: Object3D, level: number, pose: Pose, stage: StageSize) {
  const { cover, top, spread } = coverflowLayout(stage);
  const slot = slotAt(level + Math.max(-1, Math.min(1, level)) * pose.room);
  const size = Math.max(1e-3, (cover * slot.size * pose.back) / (FLAT_MM * MM));
  const y = stage.height / 2 - top - cover / 2;
  group.position.set((slot.offset * spread * cover) / size, y / size, DISTANCE * (1 - 1 / size));
  group.quaternion.setFromEuler(
    lean.set(0, lerp(slot.tilt, pose.yaw, pose.face) * RAD, pose.wobble),
  );
}

/**
 * 平面封面：每侧绘制 3 张，不虚化。不透明度取自槽位表，最外一级之外由动作编排淡出。
 * 展开时左页为曲目表，右页为封面，两页的大小与合着时的封面相近
 */
export const FLAT: Formation = {
  view: { ahead: SIDE, past: SIDE },
  margin: 3,
  scale: 1,
  hero: 1,
  heroYaw: 0,
  faceSpan: 1,
  depth: { from: SIDE + 1, to: SIDE + 2 },
  tray: 0,
  openSpot: [0, 0],
  width: FLAT_MM,
  openScale: (stage) => coverflowLayout(stage).cover / (FLAT_MM * MM),
  place: placeFlat,
  slack: () => ({ axis: [1, 0], step: FLAT_MM * MM, roll: 0 }),
  rank: (level) => Math.abs(level),
  panView: true,
  flat: true,
  fade: (level) => slotAt(Math.max(-SIDE, Math.min(SIDE, level))).opacity,
};
