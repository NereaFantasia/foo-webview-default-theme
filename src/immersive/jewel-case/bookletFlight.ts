import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Rect } from './booklet.ts';
import { clamp01, smooth } from './springs.ts';
import type { StageSize } from './formation.ts';

/** 小册子的边长（毫米），与盒盖内页的单位一致 */
export const BOOKLET_MM = 120;
/** 转身动作在飞行进度中的起止位置 */
const TURN_SPAN = [0.05, 0.85] as const;
/** 飞行途中朝镜头抬起的最大高度（CSS 像素） */
const ARC = 160;

const FACE_FRONT = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);

/**
 * 计算歌词本取出的路径，返回由进度得出元素 `transform` 的函数。进度 0 为在盒盖中，1 为落地，回弹时略大于 1
 *
 * 小册子从盒盖内页的变换 `from`（`pageMatrix`）沿弧线飞到舞台上的 `to`，落地时封面朝前。
 * 元素的正面是小册子的最后一页，背面是封面。最后一页朝向镜头时，途中绕竖轴翻转，否则封面已经朝外，直接转正。
 * 元素应按每毫米 `scale` 像素排版
 */
export function flightPath(
  from: readonly number[],
  to: Rect,
  stage: StageSize,
  scale: number,
): (progress: number) => string {
  const p0 = new Vector3();
  const q0 = new Quaternion();
  const s0 = new Vector3();
  new Matrix4().fromArray(from).decompose(p0, q0, s0);
  const p1 = new Vector3(
    to.x + to.width / 2 - stage.width / 2,
    to.y + to.height / 2 - stage.height / 2,
    0,
  );
  const s1 = new Vector3(to.width / BOOKLET_MM, to.height / BOOKLET_MM, 1);
  // 正面（最后一页）朝向镜头时，途中需要翻转
  const turning = new Vector3(0, 0, 1).applyQuaternion(q0).z > 0;
  const matrix = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const size = new Vector3();
  const spin = new Quaternion();
  const up = new Vector3(0, 1, 0);
  return (progress) => {
    // 位置与大小随弹簧变化，落地时回弹。转身在落地前完成，不受回弹影响
    const turn = smooth(TURN_SPAN[0], TURN_SPAN[1], progress);
    position.lerpVectors(p0, p1, progress);
    position.z += Math.sin(Math.PI * clamp01(progress)) * ARC;
    size.lerpVectors(s0, s1, progress);
    if (turning) {
      rotation.slerpQuaternions(q0, new Quaternion(), turn);
      rotation.multiply(spin.setFromAxisAngle(up, -Math.PI * turn));
    } else rotation.slerpQuaternions(q0, FACE_FRONT, turn);
    matrix.compose(position, rotation, size);
    const values = matrix.elements.map((value) => value.toFixed(5)).join(',');
    return `matrix3d(${values}) scale(${1 / scale})`;
  };
}
