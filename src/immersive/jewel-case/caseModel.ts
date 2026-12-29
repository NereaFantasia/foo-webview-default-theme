import {
  BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * 模型中的一块网格。几何体与遮蔽图由各盒子共用，材质由每只盒子各自创建
 *
 * 模型单位为毫米，盒子中心为原点，盒盖朝 +z，铰链在 x 轴负方向
 */
export interface CasePiece {
  readonly geometry: BufferGeometry;
  /** 材质类别。`clear`、`satin`、`frost`、`disc-body` 为塑料件，`print-*`、`disc-label`、`disc-metal` 为印刷面与碟面 */
  readonly kind: string;
  /** 材质全名，塑料件的格式为「类别@零件」 */
  readonly name: string;
  /** 物体名，如 `book-front`、`inlay-out` */
  readonly mesh: string;
  /** 零件各自烘焙的环境光遮蔽图 */
  readonly ao: Texture | null;
  /** 是否随盒盖翻转 */
  readonly lid: boolean;
}

/** 碟片圆心（毫米） */
const DISC_AT = [3.88, 0.01] as const;
/** 碟面贴图的边长（毫米），覆盖直径 120 mm 的整张碟片 */
export const DISC_MM = 120;
/**
 * 碟面印刷圈的内半径（毫米）。碟面图多为全幅印刷，印到直径 23 mm 的透明中心区边缘。以封面代替碟面图时采用丝印常用的
 * 直径 38.4 mm，露出内侧的镭射圈与透明区。模型的印刷圈按较小的内径拉伸，较大的内径由着色器挖空
 */
export const LABEL_INNER = { art: 11.5, cover: 19.2 } as const;

/**
 * 封底纸（内外两面）缩放后的范围，与封面同框，依次为 x 起止、y 起止（毫米）。
 * 模型中的封底纸比封面宽，靠铰链一侧还会遮住书脊纸背面的一折。贴图坐标不变，因此贴图随之缩小
 */
export const BACK_FRAME = {
  from: [-60.85, 68.7, -60.5, 60.5],
  to: [-55.7, 65.3, -59.95, 59.95],
} as const;

/**
 * 标准封底卡去除两侧书脊后的正面范围，137.4 × 118 mm，以 x = 0 居中，依次为 x 起止、y 起止（毫米）。
 * 扫描件与宿主提供的封底按此范围铺满，生成的封底与封面同框
 */
export const BACK_PANEL = [-68.7, 68.7, -59, 59] as const;

/** 碟片铝层的切线取半径方向，衍射按此方向计算 */
function addRadialTangents(geometry: BufferGeometry) {
  const at = geometry.getAttribute('position');
  const tangent = new Float32Array(at.count * 4);
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i) - DISC_AT[0];
    const y = at.getY(i) - DISC_AT[1];
    const length = Math.hypot(x, y) || 1;
    tangent.set([x / length, y / length, 0, 1], i * 4);
  }
  geometry.setAttribute('tangent', new BufferAttribute(tangent, 4));
}

function fitBackFrame(geometry: BufferGeometry) {
  const at = geometry.getAttribute('position');
  const [x0, x1, y0, y1] = BACK_FRAME.from;
  const [u0, u1, v0, v1] = BACK_FRAME.to;
  for (let i = 0; i < at.count; i++) {
    at.setXY(
      i,
      u0 + ((at.getX(i) - x0) / (x1 - x0)) * (u1 - u0),
      v0 + ((at.getY(i) - y0) / (y1 - y0)) * (v1 - v0),
    );
  }
  at.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/** 将印刷圈按半径线性拉伸到 `LABEL_INNER.art`，外缘不变。贴图坐标按新位置重新计算，图案不变形 */
function widenLabel(geometry: BufferGeometry) {
  const at = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const radii = Array.from({ length: at.count }, (_, i) =>
    Math.hypot(at.getX(i) - DISC_AT[0], at.getY(i) - DISC_AT[1]),
  );
  const inner = Math.min(...radii);
  const outer = Math.max(...radii);
  radii.forEach((radius, i) => {
    const scale =
      (LABEL_INNER.art + ((radius - inner) / (outer - inner)) * (outer - LABEL_INNER.art)) / radius;
    const x = DISC_AT[0] + (at.getX(i) - DISC_AT[0]) * scale;
    const y = DISC_AT[1] + (at.getY(i) - DISC_AT[1]) * scale;
    at.setXY(i, x, y);
    uv.setXY(i, 0.5 + (x - DISC_AT[0]) / DISC_MM, 0.5 - (y - DISC_AT[1]) / DISC_MM);
  });
  at.needsUpdate = true;
  uv.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

function insideLid(node: Object3D): boolean {
  for (let up = node.parent; up; up = up.parent) if (up.name === 'lid') return true;
  return false;
}

let model: Promise<CasePiece[]> | null = null;

/** 按下入口和舞台挂载共用同一次解码。失败不留在缓存里，以便下次进入时重试 */
export function loadCaseModel(): Promise<CasePiece[]> {
  model ??= readCaseModel(new URL('jewel-case/', document.baseURI).href).catch((error: unknown) => {
    model = null;
    throw error;
  });
  return model;
}

/**
 * 读取盒子模型并拆分为网格清单
 *
 * `base` 是模型与解码器所在目录的地址，以 `/` 结尾。解码器在 Worker 中运行，模型读取完成后即可释放
 */
async function readCaseModel(base: string): Promise<CasePiece[]> {
  const draco = new DRACOLoader().setDecoderPath(`${base}draco/`);
  const loader = new GLTFLoader().setDRACOLoader(draco);
  try {
    const gltf = await loader.loadAsync(`${base}case.glb`);
    const pieces: CasePiece[] = [];
    gltf.scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const parent = node.parent;
      const mesh =
        parent instanceof Group && parent.name !== 'body' && parent.name !== 'lid'
          ? parent.name
          : node.name;
      const { geometry, material } = node;
      if (mesh.startsWith('disc-metal')) addRadialTangents(geometry);
      if (mesh === 'inlay-out' || mesh === 'inlay-in') fitBackFrame(geometry);
      if (mesh === 'disc-label') widenLabel(geometry);
      const name = Array.isArray(material) ? '' : material.name;
      pieces.push({
        geometry,
        name,
        kind: name.split('@')[0] ?? '',
        mesh,
        ao: material instanceof MeshStandardMaterial ? material.map : null,
        lid: insideLid(node),
      });
    });
    return pieces;
  } finally {
    draco.dispose();
  }
}
