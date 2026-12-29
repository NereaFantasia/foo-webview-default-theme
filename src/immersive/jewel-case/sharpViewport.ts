import { Vector2, Vector4, type WebGLRenderTarget } from 'three';

/** 按物理像素分档，避免盒子随拍轻摆时频繁重建贴图 */
const BLOCK = 128;
const rounded = (pixels: number) => Math.ceil(pixels / BLOCK) * BLOCK;

/**
 * 清晰层与整窗使用同一投影和像素网格。将视口平移整数个像素，贴图只需容纳一只盒子及其落影。
 * 每帧复用同一个目标，正常绘制时只扩容，画幅或自动分辨率变化时重新估计
 */
export function createSharpViewport(target: WebGLRenderTarget) {
  const screen = new Vector2();
  const capacity = new Vector2();
  const uv = new Vector4(1, 1, 0, 0);
  let full = false;

  function resize() {
    const { x, y } = full ? screen : capacity;
    if (target.width !== x || target.height !== y) target.setSize(x, y);
  }

  return {
    /** 全窗纹理坐标乘前两项、再加后两项得到清晰层坐标 */
    uv,
    prepare(buffer: Vector2, whole = false) {
      if (!screen.equals(buffer)) {
        screen.copy(buffer);
        // 预编译时按半个窗高预留，飞入后以实际投影为准
        const edge = rounded(screen.y / 2);
        capacity.set(Math.min(edge, screen.x), Math.min(edge, screen.y));
      }
      full = whole;
      resize();
    },
    /** region 是包含模糊余量的全窗归一化边界，原点在左下角 */
    place(region: Vector4) {
      const { x: width, y: height } = screen;
      if (full) {
        target.viewport.set(0, 0, width, height);
        uv.set(1, 1, 0, 0);
        return;
      }
      const left = Math.max(0, Math.floor(region.x * width) - 1);
      const bottom = Math.max(0, Math.floor(region.y * height) - 1);
      const right = Math.min(width, Math.ceil(region.z * width) + 1);
      const top = Math.min(height, Math.ceil(region.w * height) + 1);
      capacity.x = Math.min(width, Math.max(capacity.x, rounded(right - left)));
      capacity.y = Math.min(height, Math.max(capacity.y, rounded(top - bottom)));
      resize();
      target.viewport.set(-left, -bottom, width, height);
      uv.set(
        width / target.width,
        height / target.height,
        -left / target.width,
        -bottom / target.height,
      );
    },
  };
}
