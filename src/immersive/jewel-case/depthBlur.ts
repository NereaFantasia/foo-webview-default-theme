import {
  Box3,
  CustomBlending,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type WebGLRenderer,
} from 'three';
import { createSharpViewport } from './sharpViewport.ts';

/** 虚化层相对屏幕分辨率的比例 */
const BLUR_SCALE = 0.5;
/** 中心两侧各取样的像素数。虚化半径超过此值时增大取样间距 */
const TAPS = 8;

/** three 根据此标记按目标纹理的色彩空间编码输出，使结果与直接绘制到屏幕一致 */
class ScreenTarget extends WebGLRenderTarget {
  readonly isXRRenderTarget = true;
}

/** 要绘制的层：`null` 为在同一层绘制全部盒子，`true` 为只绘制完全清晰的盒子，`false` 为只绘制完全虚化的盒子 */
export type PaintLayer = boolean | null;

/**
 * 一只部分清晰的盒子。`sharp` 是清晰图像所占的比例，其余为虚化图像。`paint` 使画面中只显示该盒子，
 * `layer` 为 `true` 时按清晰图像设置，为 `false` 时按虚化图像设置
 */
export interface SharpBlend {
  readonly sharp: number;
  /** 盒体和投影的世界坐标包围盒。展开或没有边界时仍按整窗绘制 */
  readonly bounds?: Box3;
  paint(layer: boolean): void;
}

export interface DepthBlur {
  /**
   * 绘制一帧。`blurPx` 是虚化半径（CSS 像素），`dim` 是下层压暗后的亮度比例，两者都不起作用时一遍绘制完成。
   * `paint` 按要绘制的层设置各盒子的显隐与不透明度。`blends` 应按绘制先后排列，叠加在完全虚化的盒子之上、
   * 完全清晰的盒子之下
   */
  draw(
    scene: Scene,
    camera: Camera,
    blurPx: number,
    dim: number,
    paint: (layer: PaintLayer) => void,
    blends?: readonly SharpBlend[],
  ): void;
  /** 编译期间为需要景深的 CD 盒预先分配清晰层 */
  compile(camera: Camera, prepareBlend: boolean): Promise<void>;
  /** 收回离屏缓冲，保留已编译的材质，恢复时按实际画幅重建 */
  suspend(): void;
  dispose(): void;
}

/**
 * 景深与让位的虚化。完全虚化的盒子先绘制到低分辨率的离屏目标，经横竖各一遍模糊并压暗后绘制到屏幕，最后绘制完全清晰的盒子。
 *
 * 部分清晰的盒子各自绘制虚化与清晰两张图像，按清晰程度混合成一张后再叠加到屏幕。两张图像不分别叠加到屏幕：
 * 落影与边缘是半透明的，分别叠加会重复加深，盒子变为完全清晰时又突然变浅
 *
 * 离屏目标按屏幕的 sRGB 编码输出，不使用硬件的 sRGB 转换，使半透明塑料的混合结果与直接绘制到屏幕一致。
 * 颜色已预乘不透明度，并按预乘方式混合。整个过程在显卡上完成，不回读到主线程
 */
export function createDepthBlur(renderer: WebGLRenderer): DepthBlur {
  const targets = [0, 1].map((k) => {
    const target = new ScreenTarget(1, 1, { depthBuffer: k === 0 });
    target.texture.colorSpace = SRGBColorSpace;
    return target;
  });
  // 部分清晰的盒子保持全分辨率，离屏贴图按投影范围分配。多重采样使边缘平滑，绘制后不再读取深度
  const single = new ScreenTarget(1, 1, {
    depthBuffer: true,
    samples: 2,
    resolveDepthBuffer: false,
  });
  single.texture.colorSpace = SRGBColorSpace;
  // three 为多重采样缓冲与贴图选用的格式不同，不指定时显卡拒绝在两者之间复制，这一层没有画面
  single.texture.internalFormat = 'RGBA8';
  const viewport = createSharpViewport(single);
  const weights = new Float32Array(TAPS + 1);
  const projection = new Matrix4();
  const projected = new Box3();
  const region = new Vector4(0, 0, 1, 1);
  const uniforms = {
    region: { value: region },
    map: { value: targets[0]?.texture ?? null },
    axis: { value: new Vector2() },
    weights: { value: weights },
    gain: { value: 1 },
    clear: { value: single.texture },
    clearUv: { value: viewport.uv },
    sharp: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: `uniform vec4 region;
varying vec2 vUv;
void main() {
  vUv = mix(region.xy, region.zw, uv);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`,
    fragmentShader: `uniform sampler2D map; uniform vec2 axis; uniform float weights[${TAPS + 1}]; uniform float gain; uniform sampler2D clear; uniform vec4 clearUv; uniform float sharp; varying vec2 vUv;
void main() {
  vec4 sum = texture2D(map, vUv) * weights[0];
  for (int i = 1; i <= ${TAPS}; i++) sum += (texture2D(map, vUv + axis * float(i)) + texture2D(map, vUv - axis * float(i))) * weights[i];
  gl_FragColor = mix(vec4(sum.rgb * gain, sum.a), texture2D(clear, vUv * clearUv.xy + clearUv.zw), sharp);
}`,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const blurScene = new Scene();
  blurScene.add(quad);
  const buffer = new Vector2();

  // 横纵两遍保持全窗的纹理坐标，只缩小绘制矩形。最远采样点以外再留两格，覆盖双线性插值和取整
  function setRegion(bounds: Box3 | undefined, camera: Camera, source: ScreenTarget, step: number) {
    if (!bounds || bounds.max.z >= camera.position.z) {
      region.set(0, 0, 1, 1);
      return true;
    }
    const { min, max } = projected.copy(bounds).applyMatrix4(projection);
    const dx = (TAPS * step + 2) / source.width;
    const dy = (TAPS * step + 2) / source.height;
    region.set(
      Math.max(0, (min.x + 1) / 2 - dx),
      Math.max(0, (min.y + 1) / 2 - dy),
      Math.min(1, (max.x + 1) / 2 + dx),
      Math.min(1, (max.y + 1) / 2 + dy),
    );
    return region.x < region.z && region.y < region.w;
  }

  /**
   * 一遍模糊，绘制到屏幕时叠加在已有内容上。`step` 是相邻采样点的间距，单位为离屏像素。`along` 是 [1, 0] 或 [0, 1]。
   * `gain` 只压暗颜色，`sharp` 是混入的清晰图像的比例
   */
  function pass(
    source: ScreenTarget,
    target: ScreenTarget | null,
    step: number,
    along: readonly [number, number],
    gain: number,
    camera: Camera,
    sharp = 0,
  ) {
    uniforms.map.value = source.texture;
    uniforms.axis.value.set((along[0] * step) / source.width, (along[1] * step) / source.height);
    uniforms.gain.value = gain;
    uniforms.sharp.value = sharp;
    render(blurScene, camera, target);
  }

  /** 绘制到离屏目标前清空，绘制到屏幕时保留已有内容 */
  function render(what: Scene, camera: Camera, target: ScreenTarget | null) {
    renderer.setRenderTarget(target);
    renderer.autoClear = target !== null;
    renderer.render(what, camera);
    renderer.autoClear = true;
  }

  return {
    draw(scene, camera, blurPx, dim, paint, blends = []) {
      const [first, second] = targets;
      if (!first || !second || !(blurPx > 0.05 || dim < 0.999)) {
        paint(null);
        renderer.render(scene, camera);
        return;
      }
      renderer.getDrawingBufferSize(buffer);
      const width = Math.max(1, Math.round(buffer.x * BLUR_SCALE));
      const height = Math.max(1, Math.round(buffer.y * BLUR_SCALE));
      for (const target of targets) {
        if (target.width !== width || target.height !== height) target.setSize(width, height);
      }
      if (blends.length) {
        const whole = blends.some(({ bounds }) => !bounds || bounds.max.z >= camera.position.z);
        viewport.prepare(buffer, whole);
      }
      const sigma = blurPx * renderer.getPixelRatio() * BLUR_SCALE;
      // 同一帧各层的虚化半径相同
      const step = Math.max(1, (3 * sigma) / TAPS);
      let total = 0;
      for (let i = 0; i <= TAPS; i++) {
        const weight =
          sigma < 0.3 ? (i === 0 ? 1 : 0) : Math.exp(-((i * step) ** 2) / (2 * sigma * sigma));
        weights[i] = weight;
        total += i === 0 ? weight : 2 * weight;
      }
      for (let i = 0; i <= TAPS; i++) weights[i] = (weights[i] ?? 0) / total;
      renderer.setRenderTarget(null);
      renderer.clear();
      paint(false);
      // 书架两侧可能全是部分清晰的盒子，此时底层为空，无需对透明画面做两遍整窗模糊
      if (scene.children.some((group) => group.visible)) {
        render(scene, camera, first);
        region.set(0, 0, 1, 1);
        pass(first, second, step, [1, 0], 1, camera);
        pass(second, null, step, [0, 1], dim, camera);
      }
      if (blends.length) {
        camera.updateMatrixWorld();
        projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      }
      for (const blend of blends) {
        if (!setRegion(blend.bounds, camera, first, step)) continue;
        blend.paint(false);
        render(scene, camera, first);
        pass(first, second, step, [1, 0], 1, camera);
        blend.paint(true);
        viewport.place(region);
        render(scene, camera, single);
        pass(second, null, step, [0, 1], dim, camera, blend.sharp);
      }
      paint(true);
      if (scene.children.some((group) => group.visible)) render(scene, camera, null);
    },
    async compile(camera, prepareBlend) {
      const compiling = renderer.compileAsync(blurScene, camera);
      if (prepareBlend) {
        renderer.getDrawingBufferSize(buffer);
        viewport.prepare(buffer);
        renderer.initRenderTarget(single);
      }
      await compiling;
    },
    suspend() {
      for (const target of targets) target.setSize(1, 1);
      single.setSize(1, 1);
    },
    dispose() {
      for (const target of targets) target.dispose();
      single.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
