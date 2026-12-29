import { Euler, Matrix4, Quaternion, Vector2, Vector3, Vector4, WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { createCastShadow } from '../../../../src/immersive/jewel-case/castShadow.ts';
import { MM } from '../../../../src/immersive/jewel-case/formation.ts';

import { createSharpViewport } from '../../../../src/immersive/jewel-case/sharpViewport.ts';

const RAD = Math.PI / 180;
const SCALE = MM * 0.87;

/**
 * 返回落影四边形在画面坐标中的位置与宽高。盒心位于 `at`，转角为 `turn`（度），鼓点顶起 `rise` 像素。
 * 位置是四边形中心相对盒心在未顶起时的偏移
 */
function shadowOf(at: Vector3, turn: readonly [number, number, number], rise = 0) {
  const shadow = createCastShadow();
  shadow.setFade(1);
  const body = new Matrix4().compose(
    at.clone().setY(at.y + rise),
    new Quaternion().setFromEuler(new Euler(turn[0] * RAD, turn[1] * RAD, turn[2] * RAD, 'YXZ')),
    new Vector3(SCALE, SCALE, SCALE),
  );
  shadow.cast(body, null, rise);
  const position = shadow.mesh.geometry.getAttribute('position');
  const corners = Array.from({ length: position.count }, (_, index) =>
    new Vector3(position.getX(index), position.getY(index), position.getZ(index)).applyMatrix4(
      body,
    ),
  );
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const [left, right, bottom, top] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  return {
    x: (left + right) / 2 - at.x,
    y: (bottom + top) / 2 - at.y,
    width: right - left,
    height: top - bottom,
  };
}

describe('createCastShadow', () => {
  it('景深范围包含转向镜头的盒角与整片落影，快速换位后不留旧范围', () => {
    const shadow = createCastShadow();
    const body = new Matrix4().makeRotationY(Math.PI / 3).setPosition(400, 60, -100);
    shadow.cast(body, null, 18);
    for (const x of [-71, 71]) {
      for (const y of [-62.5, 62.5]) {
        for (const z of [-5.2, 5.2]) {
          expect(shadow.bounds.containsPoint(new Vector3(x, y, z).applyMatrix4(body))).toBe(true);
        }
      }
    }
    const quad = shadow.mesh.geometry.getAttribute('position');
    for (let i = 0; i < quad.count; i++) {
      // 顶点存成单精度，换回世界坐标时允许舍入误差
      const corner = new Vector3(quad.getX(i), quad.getY(i), quad.getZ(i)).applyMatrix4(body);
      expect(shadow.bounds.distanceToPoint(corner)).toBeLessThan(0.001);
    }
    shadow.cast(new Matrix4().makeTranslation(-400, 0, 0), null, 0);
    expect(shadow.bounds.max.x).toBeLessThan(0);
    shadow.dispose();
  });

  it('不论盒子怎么转，落影都朝右下偏同样的方向', () => {
    const turns = [
      [0, 0, 0],
      [-10, -45, 29],
      [-13, -76, -87],
    ] as const;
    const angles = turns.map((turn) => {
      const { x, y } = shadowOf(new Vector3(0, 0, 0), turn);
      expect(x).toBeGreaterThan(5);
      expect(y).toBeLessThan(-5);
      return Math.atan2(y, x) / RAD;
    });
    for (const angle of angles) expect(angle).toBeCloseTo(angles[0] ?? 0, 0);
  });

  it('侧对镜头的盒子投出窄影', () => {
    const face = shadowOf(new Vector3(0, 0, 0), [0, 0, 0]);
    const side = shadowOf(new Vector3(0, 0, 0), [0, 90, 0]);
    expect(side.width).toBeLessThan(face.width * 0.4);
    expect(Math.abs(side.height - face.height)).toBeLessThan(face.height * 0.1);
  });

  it('离背景越远，落影偏得越多、边越软', () => {
    const near = shadowOf(new Vector3(0, 0, 0), [0, 0, 0]);
    const far = shadowOf(new Vector3(0, 0, -400), [0, 0, 0]);
    expect(Math.hypot(near.x, near.y)).toBeGreaterThan(Math.hypot(far.x, far.y) * 2);
    expect(near.width).toBeGreaterThan(far.width + 20);
  });

  it('盒子跳起时落影留在原处，边变软', () => {
    const still = shadowOf(new Vector3(0, 0, 0), [0, 0, 0]);
    const jumped = shadowOf(new Vector3(0, 0, 0), [0, 0, 0], 12);
    expect(Math.abs(jumped.y - still.y)).toBeLessThan(3);
    expect(jumped.width).toBeGreaterThan(still.width);
  });
});

describe('CD 盒的景深清晰层', () => {
  const screen = new Vector2(2460, 1325);

  it('局部贴图的采样中心与整窗逐像素对齐，盒子和落影靠边时仍在贴图内', () => {
    const target = new WebGLRenderTarget();
    const view = createSharpViewport(target);
    view.prepare(screen);
    for (const region of [
      new Vector4(0.18, 0.272, 0.415, 0.69),
      new Vector4(0, 0.07, 0.32, 0.51),
      new Vector4(0.79, 0.81, 1, 1),
    ]) {
      view.place(region);
      const { x, y, z, w } = view.uv;
      for (const px of [Math.floor(region.x * screen.x), Math.ceil(region.z * screen.x) - 1]) {
        const sample = (((px + 0.5) / screen.x) * x + z) * target.width;
        expect(sample).toBeCloseTo(px + 0.5 + target.viewport.x, 6);
        expect(sample).toBeGreaterThan(0);
        expect(sample).toBeLessThan(target.width);
      }
      for (const py of [Math.floor(region.y * screen.y), Math.ceil(region.w * screen.y) - 1]) {
        const sample = (((py + 0.5) / screen.y) * y + w) * target.height;
        expect(sample).toBeCloseTo(py + 0.5 + target.viewport.y, 6);
        expect(sample).toBeGreaterThan(0);
        expect(sample).toBeLessThan(target.height);
      }
      expect(target.width * target.height).toBeLessThan(screen.x * screen.y);
    }
    target.dispose();
  });

  it('开盒时沿用整窗，合上后恢复局部贴图，分辨率变化后按新画幅定位', () => {
    const target = new WebGLRenderTarget();
    const view = createSharpViewport(target);
    const edge = new Vector4(0.62, 0.61, 0.96, 0.94);
    view.prepare(screen);
    view.place(edge);
    view.prepare(screen, true);
    view.place(edge);
    expect(target.viewport.toArray()).toEqual([0, 0, screen.x, screen.y]);
    expect(view.uv.toArray()).toEqual([1, 1, 0, 0]);
    view.prepare(screen);
    view.place(edge);
    expect(target.width).toBeLessThan(screen.x);
    view.prepare(new Vector2(400, 250));
    view.place(new Vector4(0, 0, 1, 1));
    expect(target.width).toBe(400);
    expect(target.height).toBe(250);
    expect(view.uv.x).toBe(1);
    expect(view.uv.y).toBe(1);
    target.dispose();
  });
});
