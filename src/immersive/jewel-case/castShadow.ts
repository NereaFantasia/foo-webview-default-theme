import {
  Box3,
  DoubleSide,
  Matrix4,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import { clamp01, lerp } from './springs.ts';

/**
 * 盒子投在背景上的落影。左上前方的光源将盒子的轮廓沿光线投射到一面不可见的墙上。
 * 落影绘制在盒子所在的深度，大小与盒子相同，不随墙的深度透视缩小，避免缩小后被盒子完全遮住
 *
 * - `wall`：墙的深度（CSS 像素）
 * - `slant`：离墙每一像素的投影偏移，x 向右，y 向上
 * - `soft`、`edge`：离墙每一像素增加的半影半径，以及最小半径（像素）
 * - `far`、`thin`：离墙 `far` 像素时，浓度降到 `thin`
 * - `lift`：盒子顶起每一像素相当于离墙增加的像素数。顶起时落影位置不变，边缘变软、浓度变淡
 */
const CAST = {
  wall: -700,
  slant: [0.04, -0.06],
  soft: 0.09,
  edge: 12,
  opacity: 0.6,
  far: 900,
  thin: 0.5,
  lift: 3,
} as const;

/** 盒子的八个角（毫米），以盒心为原点。盒子宽 142、高 125、厚 10.4 */
const CORNERS = [-1, 1].flatMap((x) =>
  [-1, 1].flatMap((y) => [-1, 1].map((z) => new Vector3(71 * x, 62.5 * y, 5.2 * z))),
);
/** 投影轮廓的最大顶点数。轮廓是盒体与盒盖投影的凸包 */
const MAX = 12;

const VERTEX = `varying vec2 spot;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  spot = world.xy;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// 以圆形面光源照明时的半影：以该点为圆心、`blur` 为半径的圆与投影轮廓重叠的面积比例。转角处因此是圆的。
// 圆与多边形的重叠面积是各边贡献之和：边在圆内的部分与圆心构成三角形，圆外的部分以同角度的扇形代替
const FRAGMENT = `uniform vec2 hull[${MAX}];
uniform int count;
uniform float blur;
uniform float opacity;
varying vec2 spot;
float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
float sector(vec2 a, vec2 b) { return atan(cross2(a, b), dot(a, b) + 1e-7); }
void main() {
  float area = 0.0;
  for (int i = 0; i < ${MAX}; i++) {
    if (i >= count) break;
    vec2 a = (hull[i] - spot) / blur;
    vec2 b = (hull[i == count - 1 ? 0 : i + 1] - spot) / blur;
    vec2 edge = b - a;
    float size = dot(edge, edge), along = dot(a, edge);
    float root = sqrt(max(along * along - size * (dot(a, a) - 1.0), 0.0));
    vec2 enter = a + edge * clamp((-along - root) / size, 0.0, 1.0);
    vec2 leave = a + edge * clamp((-along + root) / size, 0.0, 1.0);
    area += sector(a, enter) + cross2(enter, leave) + sector(leave, b);
  }
  gl_FragColor = vec4(0.0, 0.0, 0.0, opacity * clamp(area / 6.2831853, 0.0, 1.0));
}`;

/** 平面点集的凸包，按逆时针排列 */
function convexHull(points: readonly Vector2[]): Vector2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: readonly Vector2[]) => {
    const out: Vector2[] = [];
    for (const point of list) {
      for (;;) {
        const a = out[out.length - 2];
        const b = out[out.length - 1];
        if (!a || !b || (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) > 0) break;
        out.pop();
      }
      out.push(point);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

export interface CastShadow {
  /** 应添加到盒子的 `group`，并先于盒子的其他网格绘制 */
  readonly mesh: Mesh;
  /** 本帧盒子和落影共同占用的世界坐标范围，供景深合成时限定取样区域 */
  readonly bounds: Box3;
  /**
   * 按当前姿态更新落影。`body` 与 `lid` 是盒体与盒盖的世界矩阵，合着时两者重合，`lid` 传 null。
   * `rise` 是鼓点顶起的高度（CSS 像素，负值表示下沉）
   */
  cast(body: Matrix4, lid: Matrix4 | null, rise: number): void;
  /** 整只盒子的不透明度 */
  setFade(fade: number): void;
  dispose(): void;
}

export function createCastShadow(): CastShadow {
  const hull = Array.from({ length: MAX }, () => new Vector2());
  const uniforms = {
    hull: { value: hull },
    count: { value: 0 },
    blur: { value: 1 },
    opacity: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  const geometry = new PlaneGeometry(1, 1);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  const corner = new Vector3();
  const bounds = new Box3();
  const toLocal = new Matrix4();
  let strength = 1;
  let fade = 0;
  const apply = () => (uniforms.opacity.value = CAST.opacity * strength * fade);

  return {
    mesh,
    bounds,
    cast(body, lid, rise) {
      bounds.makeEmpty();
      const lifted = rise * CAST.lift;
      const flat: Vector2[] = [];
      for (const matrix of lid ? [body, lid] : [body]) {
        for (const at of CORNERS) {
          corner.copy(at).applyMatrix4(matrix);
          bounds.expandByPoint(corner);
          const away = corner.z - CAST.wall + lifted;
          flat.push(
            new Vector2(corner.x + away * CAST.slant[0], corner.y - rise + away * CAST.slant[1]),
          );
        }
      }
      const outline = convexHull(flat).slice(0, MAX);
      outline.forEach((point, index) => hull[index]?.copy(point));
      uniforms.count.value = outline.length;
      const depth = body.elements[14] ?? 0;
      const away = Math.max(0, depth - CAST.wall + lifted);
      const blur = Math.max(CAST.edge, CAST.soft * away);
      uniforms.blur.value = blur;
      strength = lerp(1, CAST.thin, clamp01(away / CAST.far));
      apply();
      // 绘制落影的四边形：在轮廓的外接矩形外扩出虚化宽度，置于盒心的深度，再换算到盒子的局部坐标
      let [left, right, bottom, top] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const point of outline) {
        left = Math.min(left, point.x);
        right = Math.max(right, point.x);
        bottom = Math.min(bottom, point.y);
        top = Math.max(top, point.y);
      }
      toLocal.copy(body).invert();
      const position = geometry.attributes.position;
      if (!position) return;
      const quad = [
        [left - blur, top + blur],
        [right + blur, top + blur],
        [left - blur, bottom - blur],
        [right + blur, bottom - blur],
      ] as const;
      quad.forEach(([x, y], index) => {
        corner.set(x, y, depth);
        bounds.expandByPoint(corner);
        corner.applyMatrix4(toLocal);
        position.setXYZ(index, corner.x, corner.y, corner.z);
      });
      position.needsUpdate = true;
    },
    setFade(next) {
      fade = next;
      apply();
    },
    dispose() {
      material.dispose();
      geometry.dispose();
    },
  };
}
