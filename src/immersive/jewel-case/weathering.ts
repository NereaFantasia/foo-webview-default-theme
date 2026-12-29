import {
  CanvasTexture,
  DataTexture,
  FloatType,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { Wear } from './print/printSpine.ts';

/** 噪声格点表的边长。采样位置按此值取模，两个方向的周期均为此格数 */
const LATTICE = 256;
/** 三张格点表的种子，依次用于大面积受光、细碎磨痕与折线开裂 */
const LATTICE_SEEDS = [0, 0x9e3779b9, 0x85ebca6b] as const;

function mulberry(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 将三张格点表存入一张浮点贴图的红、绿、蓝通道，各盒子共用 */
function latticeTexture(): DataTexture {
  const data = new Float32Array(LATTICE * LATTICE * 4);
  LATTICE_SEEDS.forEach((seed, channel) => {
    const random = mulberry(seed);
    for (let k = 0; k < LATTICE * LATTICE; k++) data[k * 4 + channel] = random();
  });
  const texture = new DataTexture(data, LATTICE, LATTICE, RGBAFormat, FloatType);
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

// 按纸上的位置（像素，左上为原点）逐像素计算。输出为线性值，写入 sRGB 目标时由显卡编码
const FRAGMENT = `uniform sampler2D source;
uniform highp sampler2D lattice;
uniform vec2 offset;
uniform vec2 folds;
uniform float pxPerMm;
uniform float height;
const float AMOUNT = 0.5;
const vec3 FADE = vec3(0.3, 1.0, 1.2);
const vec4 BROAD = vec4(1.0, 0.0, 0.0, 0.0);
const vec4 GRIT = vec4(0.0, 1.0, 0.0, 0.0);
const vec4 CRACK = vec4(0.0, 0.0, 1.0, 0.0);

float at(ivec2 cell, vec4 channel) {
  return dot(texelFetch(lattice, cell & ${LATTICE - 1}, 0), channel);
}

float noise(vec2 p, vec4 channel) {
  vec2 base = floor(p);
  vec2 f = p - base;
  vec2 s = f * f * (3.0 - 2.0 * f);
  ivec2 cell = ivec2(base + offset);
  float a = at(cell, channel);
  float b = at(cell + ivec2(1, 0), channel);
  float c = at(cell + ivec2(0, 1), channel);
  float d = at(cell + ivec2(1, 1), channel);
  return a + (b - a) * s.x + (c - a) * s.y + (a - b - c + d) * s.x * s.y;
}

/** 折线上的裂口：线位随噪声左右轻微摆动，露出一道断续的细白线 */
float crack(float keep, float fold, float lane, float x, float top) {
  float line = fold + (noise(vec2(lane + 7.0, top * 0.7), CRACK) - 0.5) * 2.4;
  float open = smoothstep(
    0.8 - 0.18 * AMOUNT,
    0.86 - 0.18 * AMOUNT,
    0.6 * noise(vec2(lane, top * 1.2), CRACK) + 0.4 * noise(vec2(lane + 20.0, top * 4.0), CRACK)
  );
  return open > 0.0 && abs(x - line) < 0.9 ? min(keep, 1.0 - 0.75 * open) : keep;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  float x = float(pixel.x);
  float y = float(pixel.y);
  float xmm = x / pxPerMm;
  float top = y / pxPerMm;
  float bottom = (height - y) / pxPerMm;
  float fold = min(abs(x - folds.x), abs(x - folds.y)) / pxPerMm;
  vec4 texel = texelFetch(source, pixel, 0);
  float exposed = 0.8 + 0.4 * noise(vec2(xmm, top) / 7.0, BROAD);
  vec3 density = -log2(max(texel.rgb, 1e-4)) * 0.30103;
  float black = min(min(density.r, density.g), density.b) * 0.85;
  vec3 ink = (density - black) * exp(-FADE * exposed * AMOUNT);
  float g = 0.55 * noise(vec2(xmm, top) * 1.8, GRIT) + 0.45 * noise(vec2(xmm, top) * 5.0, GRIT);
  float reach = AMOUNT * (1.15 * exp(-top / 1.1) + 0.6 * exp(-bottom / 1.1) + 0.7 * exp(-fold / 0.3));
  float keep = 1.0 - 0.85 * smoothstep(0.5, 0.8, reach * (0.55 + 0.9 * g));
  keep = crack(keep, folds.x, 0.0, x, top);
  keep = crack(keep, folds.y, 50.0, x, top);
  float yellow = AMOUNT * (0.35 + 0.65 * exposed);
  vec3 aged = (black + ink) * keep + vec3(0.006, 0.02, 0.09) * yellow;
  gl_FragColor = vec4(exp2(-clamp(aged, 0.0, 4.0) * 3.321928), texel.a);
}`;

/**
 * 在显卡上为书脊纸添加长期陈列形成的磨损与褪色。每条书脊绘制一遍，输出到一张带多级纹理的新贴图
 *
 * - 褪色：简化自 Kimmel 等人的光照褪色模型。将各通道换算为光学密度，三色共有的部分视为黑墨，不褪色；
 *   青、品红、黄墨按受光量指数衰减。三面受光相同，若只有书脊褪色，盒子转动后露出的两折会显得过新
 * - 泛黄：为纸底增加以吸收蓝光为主的密度，随受光量变化
 * - 磨损：到上下端与折线的距离加入噪声后取阈值，超过阈值处露出纸底。
 *   上端是从架上抽取盒子时手指按压的位置，磨损比下端更重
 * - 开裂：折线上按一维噪声断续露出细白线
 *
 * 各盒子共用噪声格点表，每张专辑按种子将采样位置平移整数格，因此磨损各不相同。
 * 着色器编译完成（`compile`）前的请求会排队，编译后一并绘制。舞台在此之前不绘制，因此不会显示尚未完成的贴图
 */
export function createWeathering(renderer: WebGLRenderer) {
  const lattice = latticeTexture();
  // 空闲时指向格点表，避免继续引用已释放的书脊纸
  const source: { value: Texture } = { value: lattice };
  const uniforms = {
    source,
    lattice: { value: lattice },
    offset: { value: new Vector2() },
    folds: { value: new Vector2() },
    pxPerMm: { value: 1 },
    height: { value: 1 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const pending = new Map<WebGLRenderTarget, () => void>();
  let compiled = false;

  const target = (width: number, height: number) =>
    new WebGLRenderTarget(width, height, {
      colorSpace: SRGBColorSpace,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      anisotropy: renderer.capabilities.getMaxAnisotropy(),
    });

  function drawInto(into: WebGLRenderTarget) {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(into);
    renderer.render(scene, camera);
    renderer.setRenderTarget(previous);
  }

  return {
    /** 编译着色器并绘制一遍，不阻塞主线程。着色器程序首次使用时会同步查询变量位置，在此提前完成 */
    async compile(): Promise<void> {
      const warm = target(1, 1);
      // 编译结果中的输出色彩空间取决于当时的绘制目标，因此先绑定同类目标再编译
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(warm);
      const done = renderer.compileAsync(scene, camera);
      renderer.setRenderTarget(previous);
      await done;
      drawInto(warm);
      warm.dispose();
      compiled = true;
      for (const draw of pending.values()) draw();
      pending.clear();
    },
    /** 为书脊纸添加磨损与褪色，绘制到一张大小相同的新贴图。贴图由调用方释放 */
    bake(paper: HTMLCanvasElement, wear: Wear): WebGLRenderTarget {
      const into = target(paper.width, paper.height);
      const draw = () => {
        const texture = new CanvasTexture(paper);
        texture.colorSpace = SRGBColorSpace;
        texture.flipY = false;
        texture.generateMipmaps = false;
        texture.minFilter = NearestFilter;
        source.value = texture;
        uniforms.offset.value.set(wear.seed & (LATTICE - 1), (wear.seed >>> 8) & (LATTICE - 1));
        uniforms.folds.value.set(...wear.folds);
        uniforms.pxPerMm.value = wear.pxPerMm;
        uniforms.height.value = paper.height;
        drawInto(into);
        source.value = lattice;
        texture.dispose();
      };
      if (compiled) draw();
      else {
        pending.set(into, draw);
        into.addEventListener('dispose', () => pending.delete(into));
      }
      return into;
    },
    dispose() {
      pending.clear();
      material.dispose();
      quad.geometry.dispose();
      lattice.dispose();
    },
  };
}

export type Weathering = ReturnType<typeof createWeathering>;
