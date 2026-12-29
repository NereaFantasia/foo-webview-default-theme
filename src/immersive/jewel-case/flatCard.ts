import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { BACK_PANEL } from './caseModel.ts';
import { paperCanvas, printTexture, type JewelCase } from './jewelCase.ts';

/** 封面卡片的边长（毫米），与曲目表的版面相同 */
export const FLAT_MM = 121;
/** 圆角半径（毫米） */
const RADIUS = 0.0375 * FLAT_MM;
/** 未选中的卡片的压暗程度：从近边到远边线性加深，远边达到此值 */
const SHADE = 0.5;
/**
 * 背后的投影（毫米）。`drop` 是向下的偏移，`blur` 是边缘虚化，两者的取值依次对应未选中与选中，`opacity` 是浓度。
 * 按封面边长 400 像素折算，与平面 Coverflow 卡片的投影大小相同
 */
const SHADOW = { drop: [3.9, 6], blur: [4.2, 14.5], opacity: 0.5 } as const;

const SQUARE = [FLAT_MM, FLAT_MM] as const;
const PLANE = new PlaneGeometry(...SQUARE);
// 封底图的宽高。高度与卡片相同，宽度取自标准封底卡的宽高比，因此左右各超出卡片一部分
const BACK_SIZE = [
  (FLAT_MM * (BACK_PANEL[1] - BACK_PANEL[0])) / (BACK_PANEL[3] - BACK_PANEL[2]),
  FLAT_MM,
] as const;
const BACK_PLANE = new PlaneGeometry(...BACK_SIZE);
const SHADOW_SPAN = FLAT_MM + 2 * (SHADOW.blur[1] + SHADOW.drop[1]);
const SHADOW_PLANE = new PlaneGeometry(SHADOW_SPAN, SHADOW_SPAN);

const glsl = (value: number) => value.toFixed(4);
/** 到圆角矩形的带符号距离，矩形内为负。`q` 是到中心的距离减去半边长 */
const ROUNDED = `float rounded(vec2 q, float radius) {
  q += radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}`;

/**
 * 卡片的一面。贴图坐标的原点在左上，`size` 是宽高（毫米）。倾斜时远边压暗，近边不压暗。
 * 压暗在输出的色彩空间中相乘，效果与网页上叠加半透明黑色相同。
 * 尺寸通过 uniform 传入，各面共用一个着色器程序，只需预编译一次
 */
function faceCoat(map: Texture, size: readonly [number, number] = SQUARE) {
  const coat = {
    map: { value: map },
    fade: { value: 1 },
    lit: { value: 1 },
    size: { value: new Vector2(...size) },
  };
  const material = new ShaderMaterial({
    uniforms: coat,
    vertexShader: `varying vec2 vUv; varying float vFar;
void main() {
  vUv = vec2(uv.x, 1.0 - uv.y);
  vec3 across = normalize((modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
  float toward = clamp(across.z / 0.17, -1.0, 1.0);
  vFar = 0.5 - toward * (uv.x - 0.5);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `uniform sampler2D map; uniform float fade; uniform float lit; uniform vec2 size;
varying vec2 vUv; varying float vFar;
${ROUNDED}
void main() {
  float d = rounded((abs(vUv - 0.5) - 0.5) * size, ${glsl(RADIUS)});
  float inside = 1.0 - smoothstep(-fwidth(d), 0.0, d);
  gl_FragColor = vec4(texture2D(map, vUv).rgb, fade * inside);
  #include <colorspace_fragment>
  gl_FragColor.rgb *= 1.0 - ${glsl(SHADE)} * (1.0 - lit) * vFar;
}`,
    transparent: true,
  });
  return { material, ...coat };
}

function shadowCoat() {
  const coat = { fade: { value: 1 }, lit: { value: 1 } };
  const [drop0, drop1] = SHADOW.drop;
  const [blur0, blur1] = SHADOW.blur;
  const material = new ShaderMaterial({
    uniforms: coat,
    vertexShader: `varying vec2 vAt;
void main() {
  vAt = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `uniform float fade; uniform float lit; varying vec2 vAt;
${ROUNDED}
void main() {
  float drop = mix(${glsl(drop0)}, ${glsl(drop1)}, lit);
  float blur = mix(${glsl(blur0)}, ${glsl(blur1)}, lit);
  float d = rounded(abs(vAt + vec2(0.0, drop)) - ${glsl(FLAT_MM / 2)}, ${glsl(RADIUS)});
  gl_FragColor = vec4(0.0, 0.0, 0.0, ${glsl(SHADOW.opacity)} * fade * (1.0 - smoothstep(-blur, blur, d)));
}`,
    transparent: true,
    depthWrite: false,
  });
  return { material, ...coat };
}

/**
 * 平面封面样式的一张卡片。正面为封面，背面为模糊并压暗的封面，背后带投影，没有盒体、书脊与碟片。
 * 接口与 CD 盒相同，舞台与动作编排无需区分两者，CD 盒独有的方法不执行任何操作
 *
 * - 背面安装在左边缘的合页上，展开时像盒盖一样翻到左侧，作为曲目表的背景
 * - 有封底图时，封底图贴在背面外侧，不随合页翻转，翻到背面时显示。它比卡片宽，投影与点击范围仍按卡片计算
 */
export function createFlatCard(hue: number, renderer: WebGLRenderer): JewelCase {
  const paper = printTexture(paperCanvas(hue), renderer);
  const front = faceCoat(paper);
  const back = faceCoat(paper);
  const backArt = faceCoat(paper, BACK_SIZE);
  const shadow = shadowCoat();
  const group = new Group();
  group.rotation.order = 'YXZ';
  const frontMesh = new Mesh(PLANE, front.material);
  const backMesh = new Mesh(PLANE, back.material);
  backMesh.position.x = FLAT_MM / 2;
  backMesh.rotation.y = Math.PI;
  const backArtMesh = new Mesh(BACK_PLANE, backArt.material);
  backArtMesh.position.z = -0.25;
  backArtMesh.rotation.y = Math.PI;
  backArtMesh.visible = false;
  const shadowMesh = new Mesh(SHADOW_PLANE, shadow.material);
  shadowMesh.position.z = -0.5;
  // 投影最先绘制，绘制前清除深度，使整张卡片覆盖先绘制的卡片。投影不做视锥剔除，确保每次都清除深度
  shadowMesh.frustumCulled = false;
  shadowMesh.onBeforeRender = (drawing) => drawing.clearDepth();
  const hinge = new Group();
  hinge.position.x = -FLAT_MM / 2;
  const disc = new Group();
  // 曲目表贴在背面上，朝向与背面相同
  const anchor = new Object3D();
  anchor.position.x = FLAT_MM / 2;
  anchor.rotation.y = Math.PI;
  hinge.add(backMesh, anchor);
  const gripMaterial = new MeshBasicMaterial({ visible: false });
  const grip = new Mesh(new BoxGeometry(FLAT_MM, FLAT_MM, 2), gripMaterial);
  group.add(shadowMesh, frontMesh, backArtMesh, hinge, disc, grip);
  const faces = [front, back, backArt];

  return {
    group,
    hinge,
    disc,
    grip,
    anchor,
    meshes: [
      [shadowMesh, -1],
      [frontMesh, 0],
      [backMesh, 0],
      [backArtMesh, 1],
    ],
    setFade(fade) {
      for (const coat of [...faces, shadow]) coat.fade.value = fade;
    },
    setLit(lit) {
      for (const coat of [...faces, shadow]) coat.lit.value = lit;
    },
    cast: () => undefined,
    setTray: () => undefined,
    setPrint(slot, texture) {
      if (slot === 'cover') front.map.value = texture ?? paper;
      else if (slot === 'page') back.map.value = texture ?? paper;
      else if (slot === 'back') {
        backArt.map.value = texture ?? paper;
        backArtMesh.visible = texture !== null;
      }
    },
    fitBack: () => undefined,
    setPapers: () => undefined,
    dispose() {
      group.removeFromParent();
      for (const coat of [...faces, shadow]) coat.material.dispose();
      grip.geometry.dispose();
      gripMaterial.dispose();
      paper.dispose();
    },
  };
}
