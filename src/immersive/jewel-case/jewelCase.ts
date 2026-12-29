import {
  Box3,
  BoxGeometry,
  CanvasTexture,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  SRGBColorSpace,
  Vector3,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { BACK_FRAME, BACK_PANEL, DISC_MM, LABEL_INNER, type CasePiece } from './caseModel.ts';
import { createCastShadow } from './castShadow.ts';
import {
  bodyCoat,
  glossCoat,
  paperCoat,
  rainbowCoat,
  type BodyKind,
  type GlossKind,
  type PaperCoat,
  type Uniform,
} from './materials.ts';
import { PAPERS, type Paper, type PaperShow } from './papers.ts';

/** 铰链转轴的位置（毫米）。转轴沿书脊方向，距左缘 5 mm，略高于盒子的中间平面 */
const PIVOT = [-66, 0, 0.69] as const;
/** 盒盖完全打开的角度（弧度） */
export const OPEN_ANGLE = (168 * Math.PI) / 180;

const BODY_KINDS: readonly string[] = ['clear', 'satin', 'frost', 'disc-body'] satisfies BodyKind[];
const isBodyKind = (kind: string): kind is BodyKind => BODY_KINDS.includes(kind);

/** 由 canvas 或位图创建贴图。贴图坐标的原点在左上，与 glb 一致，因此不做上下翻转 */
export function printTexture(
  source: TexImageSource | OffscreenCanvas,
  renderer: WebGLRenderer,
): Texture {
  const texture = new CanvasTexture(source);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.flipY = false;
  return texture;
}

/** 素色纸，按盒子的色相着色。换专辑时原地重画，避免为掠过的每只盒子重新分配贴图 */
export function paperCanvas(hue: number, element = document.createElement('canvas')) {
  if (element.width !== 64 || element.height !== 64) element.width = element.height = 64;
  const context = element.getContext('2d');
  if (context) {
    const fill = context.createRadialGradient(32, 32, 0, 32, 32, 45);
    fill.addColorStop(0, new Color().setHSL(hue, 0.28, 0.2).getStyle());
    fill.addColorStop(1, new Color().setHSL(hue, 0.3, 0.11).getStyle());
    context.fillStyle = fill;
    context.fillRect(0, 0, 64, 64);
  }
  return element;
}

/** 模型中的纸面对应的纸张。封面内页为朝向盒内的一面，封底纸包括内外两面 */
function paperOf(mesh: string): Paper | null {
  if (mesh === 'book-front') return 'cover';
  if (mesh === 'book-back') return 'page';
  return mesh.startsWith('inlay') ? 'back' : null;
}

/** 印刷面的贴图位置。没有 `disc` 贴图时碟面印封面 */
export type PrintSlot = 'cover' | 'page' | 'wrap' | 'back' | 'disc';

/**
 * 一只盒子。底座直接位于 `group` 中，盒盖位于 `hinge` 中，转动 `hinge` 即可开合，其原点在铰链转轴上
 *
 * `meshes` 记录各网格在盒子内的绘制层次：落影为 −1，印刷面为 0，料身为 1，反光为 2。盒子之间的绘制次序每帧按位置重新排列
 */
export interface JewelCase {
  readonly group: Group;
  readonly hinge: Group;
  /** 碟片，以碟心为轴心，绕盒面的法线转动 */
  readonly disc: Group;
  /** 用于点击检测的包围盒，不绘制 */
  readonly grip: Mesh;
  /** 朝向盒内的内页中心，展开后曲目表贴在此处 */
  readonly anchor: Object3D;
  readonly bounds?: Box3;
  readonly meshes: readonly (readonly [Mesh, number])[];
  /** 整只盒子的不透明度。`gloss` 是反光层额外的比例，为 0 时不绘制反光层 */
  setFade(fade: number, gloss: number): void;
  /** 选中的程度，未选中的压暗一档 */
  setLit(lit: number): void;
  /** 按当前姿态更新落影。`rise` 是鼓点顶起的高度（CSS 像素，负值表示下沉），`lifted` 是盒盖打开的比例（0 到 1） */
  cast(rise: number, lifted: number): void;
  /** 托盘正对镜头时的不透明度 */
  setTray(tray: number): void;
  /** 更换印刷贴图，传入 `null` 时恢复为素色纸。贴图由调用方释放 */
  setPrint(slot: PrintSlot, texture: Texture | null): void;
  /** 封底纸的外侧是否铺满标准封底卡的正面（`BACK_PANEL`），否则与封面同框 */
  fitBack(panel: boolean): void;
  setPapers(show: PaperShow): void;
  /** 旧贴图释放后将盒体交给另一张专辑。平面封面不复用盒体 */
  reuse?(hue: number): void;
  dispose(): void;
}

/** 按模型创建一只盒子。`hue` 是盒壁与素色纸的色相（0 到 1），`tray` 是托盘正对镜头时的不透明度 */
export function createJewelCase(
  pieces: readonly CasePiece[],
  hue: number,
  tray: number,
  renderer: WebGLRenderer,
): JewelCase {
  const blank = paperCanvas(hue);
  const paper = printTexture(blank, renderer);
  let paintedHue = hue;
  const tints: ((next: number) => void)[] = [];
  let disc: Texture | null = null;
  const prints = {
    wrap: paperCoat(paper),
    book: paperCoat(paper, [0.05, 0.05, 0.022, 0.022], 0.45),
    bookBack: paperCoat(paper, [0.03, 0.03, 0.03, 0.03], 0.35),
    inlay: paperCoat(paper),
    back: paperCoat(paper),
    disc: paperCoat(paper),
  };
  const printOf: Partial<Record<string, PaperCoat>> = {
    'print-wrap': prints.wrap,
    'print-book': prints.book,
    'print-book-back': prints.bookBack,
    'print-inlay': prints.inlay,
    'print-inlay-in': prints.inlay,
    'disc-label': prints.disc,
  };
  const coats = Object.values(prints);
  const rainbow = rainbowCoat();
  const fades: Uniform<number>[] = [rainbow.fade, ...coats.map((coat) => coat.fade)];
  const glossFades: Uniform<number>[] = [];
  const trays: Uniform<number>[] = [];
  const glossMeshes: Mesh[] = [];
  const materials: Material[] = [rainbow.material, ...coats.map((coat) => coat.material)];

  const group = new Group();
  const hinge = new Group();
  const lid = new Group();
  const meshes: (readonly [Mesh, number])[] = [];
  const papers: Record<Paper, Mesh[]> = { cover: [], page: [], back: [] };
  const outwardBacks: Mesh[] = [];
  const add = <T extends Mesh>(into: Object3D, mesh: T, layer: number): T => {
    into.add(mesh);
    meshes.push([mesh, layer]);
    return mesh;
  };
  group.rotation.order = 'YXZ';
  hinge.position.set(...PIVOT);
  lid.position.set(-PIVOT[0], -PIVOT[1], -PIVOT[2]);
  hinge.add(lid);
  group.add(hinge);
  const discSpin = new Group();
  group.add(discSpin);

  /** 碟面印刷及其上光油层的挖空半径 */
  const discHoles: Uniform<number>[] = [prints.disc.hole];
  const addGloss = (into: Object3D, piece: CasePiece, kind: GlossKind) => {
    const coat = glossCoat(kind, piece.name.endsWith('@lid-shell'), piece.ao);
    glossFades.push(coat.fade);
    materials.push(coat.material);
    glossMeshes.push(add(into, new Mesh(piece.geometry, coat.material), 2));
    return coat.hole;
  };
  /** 按碟面印刷的是碟面图还是封面设置印刷圈的内径 */
  const fitLabel = (art: boolean) => {
    for (const hole of discHoles)
      hole.value = (art ? LABEL_INNER.art : LABEL_INNER.cover) / DISC_MM;
  };
  for (const piece of pieces) {
    // 碟片背面为数据面，透过片基只能看到铝层的彩虹反光。背面标签与铝层深度相同，会遮住反光，因此不创建
    if (piece.mesh === 'disc-label-back') continue;
    const into = piece.lid ? lid : piece.kind.startsWith('disc') ? discSpin : group;
    if (piece.kind === 'disc-metal') {
      add(into, new Mesh(piece.geometry, rainbow.material), 0);
      continue;
    }
    // 封底纸的外侧使用单独的材质，翻到背面时显示印好的封底
    const outward =
      piece.mesh.startsWith('inlay') && piece.geometry.getAttribute('normal').getZ(0) < 0;
    const print = outward ? prints.back : printOf[piece.kind];
    if (print) {
      const printed = add(into, new Mesh(piece.geometry, print.material), 0);
      if (outward) outwardBacks.push(printed);
      const paper = paperOf(piece.mesh);
      if (paper) papers[paper].push(printed);
      // 碟面印刷上另有一层光油
      if (piece.kind === 'disc-label') discHoles.push(addGloss(into, piece, 'disc-label'));
      continue;
    }
    if (!isBodyKind(piece.kind)) continue;
    const coat = bodyCoat(piece.kind, hue, tray, piece.ao, piece.name === 'clear@base');
    tints.push(coat.setHue);
    fades.push(coat.fade);
    if (piece.kind === 'satin') trays.push(coat.face);
    materials.push(coat.material);
    add(into, new Mesh(piece.geometry, coat.material), 1);
    addGloss(into, piece, piece.kind);
  }

  fitLabel(false);
  // 碟片的各零件按模型坐标摆放，移入以碟心为原点的组后才能绕碟心转动
  const discCenter = new Box3().setFromObject(discSpin).getCenter(new Vector3());
  discSpin.position.set(discCenter.x, discCenter.y, 0);
  for (const child of discSpin.children) child.position.set(-discCenter.x, -discCenter.y, 0);

  const shadow = createCastShadow();
  add(group, shadow.mesh, -1);
  // 落影在盒子中最先绘制，绘制前清除深度，使整只盒子覆盖先绘制的盒子，避免相邻盒子在偏转角度较大时相互穿插。
  // 落影不做视锥剔除，确保盒子只露出一角时也会清除深度
  shadow.mesh.onBeforeRender = (drawing) => drawing.clearDepth();
  const gripMaterial = new MeshBasicMaterial({ visible: false });
  const grip = new Mesh(new BoxGeometry(142, 125, 10.4), gripMaterial);
  group.add(grip);
  const anchor = new Object3D();
  anchor.position.set(4.8, 0, 2.8);
  anchor.rotation.y = Math.PI;
  lid.add(anchor);

  return {
    group,
    hinge,
    disc: discSpin,
    grip,
    anchor,
    bounds: shadow.bounds,
    meshes,
    setFade(fade, gloss) {
      for (const uniform of fades) uniform.value = fade;
      for (const uniform of glossFades) uniform.value = fade * gloss;
      for (const mesh of glossMeshes) mesh.visible = gloss > 0;
      shadow.setFade(fade);
    },
    setLit(lit) {
      // 快拖时预取区的盒体可能多次换用而从未入画，到首次可见时才为它着色
      if (paintedHue !== hue) {
        for (const tint of tints) tint(hue);
        paperCanvas(hue, blank);
        paper.needsUpdate = true;
        paintedHue = hue;
      }
      for (const coat of [rainbow, ...coats]) coat.lit.value = lit;
    },
    cast(rise, lifted) {
      shadow.cast(group.matrixWorld, lifted > 0.01 ? lid.matrixWorld : null, rise);
    },
    setTray(next) {
      for (const uniform of trays) uniform.value = next;
    },
    setPrint(slot, texture) {
      const map = texture ?? paper;
      if (slot === 'cover') {
        prints.book.map.value = map;
        if (!disc) prints.disc.map.value = map;
      } else if (slot === 'disc') {
        disc = texture;
        prints.disc.map.value = texture ?? prints.book.map.value;
        fitLabel(texture !== null);
      } else if (slot === 'page') prints.bookBack.map.value = map;
      else if (slot === 'back') prints.back.map.value = map;
      else prints.wrap.map.value = map;
    },
    fitBack(panel) {
      const [x0, x1, y0, y1] = BACK_FRAME.to;
      const [p0, p1, q0, q1] = panel ? BACK_PANEL : BACK_FRAME.to;
      const sx = (p1 - p0) / (x1 - x0);
      const sy = (q1 - q0) / (y1 - y0);
      for (const mesh of outwardBacks) {
        mesh.scale.set(sx, sy, 1);
        mesh.position.set(p0 - x0 * sx, q0 - y0 * sy, 0);
      }
    },
    setPapers(show) {
      for (const paper of PAPERS) for (const mesh of papers[paper]) mesh.visible = show[paper];
    },
    reuse(next) {
      // 预取时先按朝向判断是否要印封底，不能沿用上一张专辑的背面或翻转角度
      group.position.set(0, 0, 0);
      group.quaternion.identity();
      group.scale.setScalar(1);
      hinge.rotation.y = 0;
      discSpin.rotation.z = 0;
      disc = null;
      fitLabel(false);
      this.fitBack(false);
      for (const coat of coats) coat.map.value = paper;
      hue = next;
    },
    dispose() {
      group.removeFromParent();
      for (const material of materials) material.dispose();
      shadow.dispose();
      grip.geometry.dispose();
      gripMaterial.dispose();
      paper.dispose();
    },
  };
}
