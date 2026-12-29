import {
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FrontSide,
  Object3D,
  OneFactor,
  ShaderMaterial,
  Vector3,
  Vector4,
  ZeroFactor,
  type Texture,
} from 'three';

/** 着色器的 uniform 变量。材质与持有方共用同一对象，修改 `value` 后立即生效 */
export interface Uniform<T> {
  value: T;
}

const RAD = Math.PI / 180;

/**
 * 影棚中的发光板。塑料表面只反射发光板，四周为暗部，多层透明件叠加时不会整片发白
 *
 * 每项依次为方位角（以正前方为 0，向右为正）、仰角、宽、高（张角）、亮度与绕视线的倾斜，角度单位为度。
 * 选中项随拍倾向右下时，盖面反射方位约 19 到 40 度的区域。第一块板位于该区域之外，
 * 否则只有向右倾时封面整片发白，视觉上倾侧的幅度小于向左倾
 */
const LAMPS = [
  [70, -14, 30, 40, 0.6, 0],
  [118, -8, 7, 70, 3, 10],
  [-118, -8, 7, 70, 3, -10],
  [-42, 44, 34, 22, 5, 0],
  [0, 76, 70, 16, 3, 0],
  [-8, -52, 44, 18, 1.2, 0],
].map(([azimuth = 0, elevation = 0, width = 0, height = 0, power = 0, roll = 0]) => {
  const frame = new Object3D();
  const a = azimuth * RAD;
  const e = elevation * RAD;
  frame.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  frame.lookAt(0, 0, 0);
  frame.rotateZ(roll * RAD);
  frame.updateMatrix();
  return {
    at: frame.position.clone(),
    u: new Vector3().setFromMatrixColumn(frame.matrix, 0),
    v: new Vector3().setFromMatrixColumn(frame.matrix, 1),
    size: new Vector3(Math.tan((width * RAD) / 2), Math.tan((height * RAD) / 2), power),
  };
});

/** 发光板以外的环境亮度：下方较暗，从地平线向上逐渐变亮。朝上的斜面与盒壁上沿反射亮部，正对镜头的盖面反射暗部 */
const SKY_GLSL = `float sky(vec3 dir) {
  return mix(0.03, mix(0.2, 0.5, smoothstep(0.0, 0.9, dir.y)), smoothstep(-0.35, 0.05, dir.y));
}
`;
const LAMPS_GLSL = `uniform vec3 lampAt[${LAMPS.length}];
uniform vec3 lampU[${LAMPS.length}];
uniform vec3 lampV[${LAMPS.length}];
uniform vec3 lampSize[${LAMPS.length}];
float lamps(vec3 dir, float soft) {
  float light = 0.0;
  for (int i = 0; i < ${LAMPS.length}; i++) {
    float along = dot(dir, lampAt[i]);
    if (along <= 0.0) continue;
    vec3 hit = dir / along - lampAt[i];
    vec2 off = abs(vec2(dot(hit, lampU[i]), dot(hit, lampV[i])));
    vec2 inside = 1.0 - smoothstep(lampSize[i].xy - soft, lampSize[i].xy + soft, off);
    light += inside.x * inside.y * lampSize[i].z;
  }
  return light;
}
`;
const lampUniforms = () => ({
  lampAt: { value: LAMPS.map((lamp) => lamp.at) },
  lampU: { value: LAMPS.map((lamp) => lamp.u) },
  lampV: { value: LAMPS.map((lamp) => lamp.v) },
  lampSize: { value: LAMPS.map((lamp) => lamp.size) },
});

/** 主光的方向（指向光源），来自左上前方。印刷面与托盘的漫反射按此计算 */
const KEY = new Vector3(-0.35, 0.45, 0.82).normalize();
const VERTEX = `varying vec3 vNormal; varying vec3 vView; varying vec2 vUv;
void main() {
  vec4 at = modelMatrix * vec4(position, 1.0);
  vNormal = mat3(modelMatrix) * normal;
  vView = cameraPosition - at.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * at;
}`;
const HEAD = `varying vec3 vNormal; varying vec3 vView; varying vec2 vUv;
const vec3 KEY = vec3(${KEY.toArray()
  .map((value) => value.toFixed(4))
  .join(', ')});
`;

const WHITE = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
WHITE.needsUpdate = true;

/** 塑料件的种类：盒壁与盖面、托盘、磨砂件、碟片片基 */
export type BodyKind = 'clear' | 'satin' | 'frost' | 'disc-body';

export interface BodyCoat {
  readonly material: ShaderMaterial;
  readonly fade: Uniform<number>;
  /** 正对镜头时的不透明度。托盘的取值由队形决定 */
  readonly face: Uniform<number>;
  readonly setHue: (hue: number) => void;
}

function tintPlastic(kind: BodyKind, hue: number, color = new Color()): Color {
  if (kind === 'clear') color.setHSL(hue, 0.45, 0.12);
  if (kind === 'satin') color.setHSL(hue, 0.07, 0.27);
  return color;
}

/**
 * 塑料件的外观。`face`、`edge` 是正对与侧对镜头时的不透明度，`lit` 是受主光影响的程度，`crease` 是凹处额外增加的不透明度。
 * 盒壁染为专辑的暗色，盖面几乎完全透明。托盘为烟灰色，饱和度过高时部分专辑会偏粉。磨砂件正对镜头时仍略微发白
 */
function bodyLook(kind: BodyKind, hue: number, tray: number) {
  switch (kind) {
    case 'clear':
      return {
        color: tintPlastic(kind, hue),
        face: 0.02,
        edge: 0.86,
        lit: 0.5,
        crease: 0.5,
      };
    case 'satin':
      return {
        color: tintPlastic(kind, hue),
        face: tray,
        edge: 0.92,
        lit: 1,
        crease: 0.7,
      };
    case 'frost':
      return { color: new Color(0xcfd6d4), face: 0.05, edge: 0.3, lit: 0.6, crease: 0.3 };
    case 'disc-body':
      return { color: new Color(0xffffff), face: 0.02, edge: 0.25, lit: 0, crease: 0 };
  }
}

/**
 * 塑料件的材质。正对镜头时几乎透明，越接近侧对越不透明，使盒壁与棱边呈现厚度。不写入深度，叠加在先绘制的印刷面上
 *
 * 盖面、底板与托盘底等大面积平板（模型中法线沿 z 轴）只在接近侧对时变得不透明，倾斜时仍可看到碟片。
 * `spine` 用于底座：书脊纸前方的盒壁（x 小于 −66、法线沿 x 轴）同样按平板处理，否则书脊中段会染上盒壁的颜色。
 * `hue` 是色相（0 到 1），`tray` 是托盘正对镜头时的不透明度
 */
export function bodyCoat(
  kind: BodyKind,
  hue: number,
  tray: number,
  ao: Texture | null,
  spine: boolean,
): BodyCoat {
  const look = bodyLook(kind, hue, tray);
  const fade: Uniform<number> = { value: 1 };
  const face: Uniform<number> = { value: look.face };
  const material = new ShaderMaterial({
    uniforms: {
      tint: { value: look.color },
      face,
      edge: { value: look.edge },
      lit: { value: look.lit },
      crease: { value: look.crease },
      aoMap: { value: ao ?? WHITE },
      spine: { value: spine ? 1 : 0 },
      fade,
    },
    vertexShader: VERTEX.replace(
      'void main() {',
      `uniform float spine; varying float vPlate;
void main() {
  vPlate = max(abs(normal.z), spine * step(position.x, -66.0) * abs(normal.x));`,
    ),
    fragmentShader: `${HEAD}varying float vPlate;
uniform vec3 tint; uniform float face; uniform float edge; uniform float lit; uniform float crease;
uniform float fade; uniform sampler2D aoMap;
void main() {
  vec3 n = normalize(vNormal), v = normalize(vView);
  float facing = dot(n, v);
  if (facing < 0.0) n = -n;
  float side = 1.0 - abs(facing), ao = texture2D(aoMap, vUv).r;
  float shade = mix(1.0, 0.5 + 0.8 * max(dot(n, KEY), 0.0), lit) * mix(1.0, ao, 0.6);
  float graze = side * side * mix(1.0, pow(side, 6.0), smoothstep(0.6, 0.9, vPlate));
  gl_FragColor = vec4(tint * shade, clamp(mix(face, edge, graze) + (1.0 - ao) * crease, 0.0, 1.0) * fade);
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  return {
    material,
    fade,
    face,
    setHue(next) {
      tintPlastic(kind, next, look.color);
    },
  };
}

/** 反光层的种类，以及各自的板边虚化宽度（正切值）与强度 */
const GLOSS = {
  clear: [0.003, 1],
  satin: [0.12, 0.8],
  frost: [0.3, 0.4],
  'disc-body': [0.003, 0.9],
  'disc-label': [0.03, 0.6],
} as const;
export type GlossKind = keyof typeof GLOSS;

/** 板边虚化宽度的下限，避免盒子摆动时盖面上扫过边缘清晰的亮条 */
const SOFT_FLOOR = 0.2;
/** 盒盖以内各层的反光减弱比例。每层透明件都会反射同一块发光板，以此模拟外层的遮挡 */
const INNER = 0.3;

export interface GlossCoat {
  readonly material: ShaderMaterial;
  readonly fade: Uniform<number>;
  /** 以贴图中心为圆心的挖空半径（贴图坐标），缺省为 0。仅用于碟面 */
  readonly hole: Uniform<number>;
}

/**
 * 反光层。以视线的反射方向计算环境亮度与各发光板的反射，再乘以菲涅尔系数（正对约 5%，越倾斜越强）
 *
 * 只绘制朝向镜头的面，避免同一倒影重复叠加。只增加颜色亮度，不改变绘图缓冲的不透明度，使盒子透明处仍能透出页面背景。
 * `outer` 表示盒盖外壳，盒盖以内的各层按 `INNER` 减弱
 */
export function glossCoat(kind: GlossKind, outer: boolean, ao: Texture | null): GlossCoat {
  const [soft, strength] = GLOSS[kind];
  const fade: Uniform<number> = { value: 1 };
  const hole: Uniform<number> = { value: 0 };
  const material = new ShaderMaterial({
    uniforms: {
      soft: { value: Math.max(soft, SOFT_FLOOR) },
      strength: { value: strength * (outer ? 1 : INNER) },
      aoMap: { value: ao ?? WHITE },
      fade,
      hole,
      ...lampUniforms(),
    },
    vertexShader: VERTEX,
    fragmentShader: `${HEAD}${SKY_GLSL}${LAMPS_GLSL}
uniform float soft; uniform float strength; uniform float fade; uniform sampler2D aoMap; uniform float hole;
void main() {
  if (distance(vUv, vec2(0.5)) < hole) discard;
  vec3 n = normalize(vNormal), v = normalize(vView), r = reflect(-v, n);
  float fresnel = 0.052 + 0.948 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
  float light = (sky(r) + lamps(r, soft)) * fresnel * strength * fade * mix(1.0, texture2D(aoMap, vUv).r, 0.8);
  gl_FragColor = vec4(vec3(light), 1.0);
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: FrontSide,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  });
  return { material, fade, hole };
}

export interface PaperCoat {
  readonly material: ShaderMaterial;
  readonly map: Uniform<Texture>;
  readonly fade: Uniform<number>;
  /** 选中的程度，未选中的压暗一档 */
  readonly lit: Uniform<number>;
  /** 以贴图中心为圆心的挖空半径（贴图坐标），缺省为 0。仅用于碟面 */
  readonly hole: Uniform<number>;
}

/** 未选中的盒子，印刷面与碟片彩虹的亮度比例 */
const UNLIT = 0.58;

/**
 * 印刷面的材质：贴图颜色乘以主光的漫反射。静止姿态下接近原色，转动后变暗
 *
 * `rim` 是盒壁落在纸面四边的阴影宽度（贴图坐标，依次为左、上、右、下），`dark` 是阴影的浓度
 */
export function paperCoat(
  map: Texture,
  rim: readonly [number, number, number, number] = [1e-3, 1e-3, 1e-3, 1e-3],
  dark = 0,
): PaperCoat {
  const coat = { map: { value: map }, fade: { value: 1 }, lit: { value: 1 }, hole: { value: 0 } };
  const material = new ShaderMaterial({
    uniforms: { ...coat, rim: { value: new Vector4(...rim) }, dark: { value: dark } },
    vertexShader: VERTEX,
    fragmentShader: `${HEAD}uniform sampler2D map; uniform vec4 rim; uniform float dark; uniform float fade; uniform float lit;
uniform float hole;
void main() {
  if (distance(vUv, vec2(0.5)) < hole) discard;
  vec4 inset = vec4(vUv, 1.0 - vUv) / rim;
  float open = smoothstep(0.0, 1.0, min(min(inset.x, inset.y), min(inset.z, inset.w)));
  float shade = (0.68 + 0.5 * max(dot(normalize(vNormal), KEY), 0.0)) * mix(1.0 - dark, 1.0, open) * mix(${UNLIT}, 1.0, lit);
  gl_FragColor = vec4(texture2D(map, vUv).rgb * shade, fade);
  #include <colorspace_fragment>
}`,
    transparent: true,
  });
  return { material, ...coat };
}

export interface RainbowCoat {
  readonly material: ShaderMaterial;
  readonly fade: Uniform<number>;
  /** 选中的程度，未选中的压暗一档 */
  readonly lit: Uniform<number>;
}

/**
 * 碟片铝层的材质。同心轨道（间距 1600 nm）构成光栅，按波长分光：
 * 入射与出射方向之和在半径方向的分量乘以槽距，等于级数乘以波长
 *
 * - 主要的彩虹来自镜头左上方的近处点光源，扇形由内到外为一条完整的彩虹
 * - 影棚的发光板按无限远处理，各产生较淡的扇形
 * - 盒子后方左右两侧略高处另有两块只照亮此层的背光，倾斜时产生一阶彩虹
 *
 * 高级次按级数的一次方减弱。铝层本身反射较暗的影棚，底色压暗以突出彩虹。模型的切线应取半径方向
 */
export function rainbowCoat(): RainbowCoat {
  const fade: Uniform<number> = { value: 1 };
  const lit: Uniform<number> = { value: 1 };
  const material = new ShaderMaterial({
    uniforms: { fade, lit, ...lampUniforms() },
    vertexShader: `attribute vec4 tangent;
varying vec3 vNormal; varying vec3 vView; varying vec3 vAcross; varying vec3 vWorld;
void main() {
  vec4 at = modelMatrix * vec4(position, 1.0);
  vWorld = at.xyz;
  vNormal = mat3(modelMatrix) * normal;
  vAcross = mat3(modelMatrix) * tangent.xyz;
  vView = cameraPosition - at.xyz;
  gl_Position = projectionMatrix * viewMatrix * at;
}`,
    fragmentShader: `varying vec3 vNormal; varying vec3 vView; varying vec3 vAcross; varying vec3 vWorld; uniform float fade; uniform float lit;
${SKY_GLSL}${LAMPS_GLSL}
vec3 spectrum(float nm) {
  return vec3(exp(-pow((nm - 610.0) / 55.0, 2.0)), exp(-pow((nm - 545.0) / 45.0, 2.0)), exp(-pow((nm - 455.0) / 40.0, 2.0)));
}
vec3 diffract(vec3 light, vec3 n, vec3 v, vec3 across, vec3 along, float spread) {
  vec3 both = light + v;
  float facing = smoothstep(0.0, 0.1, dot(light, n));
  if (facing <= 0.0) return vec3(0.0);
  float path = abs(dot(both, across)) * 1600.0, off = dot(both, along) / spread;
  if (off * off > 9.0) return vec3(0.0);
  vec3 sum = vec3(0.0);
  for (int order = 1; order <= 6; order++) sum += spectrum(path / float(order)) / float(order);
  return sum * exp(-off * off) * facing;
}
void main() {
  vec3 n = normalize(vNormal), v = normalize(vView);
  if (dot(n, v) < 0.0) n = -n;
  vec3 across = normalize(vAcross), along = cross(n, across), r = reflect(-v, n);
  vec3 color = vec3(0.55, 0.57, 0.6) * (0.06 + 0.6 * sky(r) + 0.25 * lamps(r, 0.2));
  color += 1.6 * diffract(normalize(cameraPosition + vec3(-350.0, 450.0, -200.0) - vWorld), n, v, across, along, 0.1);
  for (int i = 0; i < ${LAMPS.length}; i++)
    color += lampSize[i].z * 0.1 * diffract(lampAt[i], n, v, across, along, 0.06 + 0.1 * (lampSize[i].x + lampSize[i].y));
  for (int i = -1; i <= 1; i += 2)
    color += 2.0 * diffract(normalize(vec3(0.64 * float(i), 0.25, -0.73)), n, v, across, along, 0.15);
  gl_FragColor = vec4(color * mix(${UNLIT}, 1.0, lit), fade);
  #include <colorspace_fragment>
}`,
    transparent: true,
  });
  return { material, fade, lit };
}
