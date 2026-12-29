import {
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import type { CoverflowStyle } from './arrangement.ts';
import { createBoxRack, type Slot } from './boxRack.ts';
import { createArtGate, type HostArtUrl } from './caseArt.ts';
import type { CasePiece } from './caseModel.ts';
import { caseTableOf, type CaseTable, type SceneBox } from './caseTable.ts';
import { createChoreography, type BoxMotion } from './choreography.ts';
import type { CaseMotion } from './coverMotion.ts';
import { createDepthBlur, type PaintLayer, type SharpBlend } from './depthBlur.ts';
import { FLAT } from './flat.ts';
import { createFlatCard } from './flatCard.ts';
import { DISTANCE, mirrorFormation, reachOf, type Formation, type StageSize } from './formation.ts';
import { createJewelCase } from './jewelCase.ts';
import { createWeathering } from './weathering.ts';
import type { PaperShow } from './papers.ts';
import { createResolutionGovernor, LEVELS } from './resolutionGovernor.ts';
import { BOOKSHELF } from './shelf.ts';
import { clamp01, lerp } from './springs.ts';
import { STAIRCASE } from './stairs.ts';
import type { BeatFeed } from '../scene/beatFeed.ts';

/** 曲目表每毫米对应的 CSS 像素。先按此密度排版，再由变换缩小，使倾斜时文字保持清晰 */
export const PAGE_SCALE = 5.8;

export interface JewelSceneOptions {
  /** 曲目表所贴的盒子改变时调用。-1 表示没有展开的盒子 */
  readonly onListed: (index: number) => void;
  /** 选中的盒子进入或离开查看状态时调用。展开、翻到背面或拖动旋转均属查看状态，离开时序号为 -1 */
  readonly onEngaged: (index: number) => void;
  /** 拖动整串盒子时反复调用，报告指针带到的落点，松手时报告最终落点。调用方应据此更换选中项 */
  readonly onPan: (index: number) => void;
  readonly hostArt: HostArtUrl;
  /** 初始样式与是否左右镜像，之后通过 `arrange` 更改 */
  readonly style: CoverflowStyle;
  readonly mirror: boolean;
  /** 侧栏滑出的进度改变时调用：0 为收起，1 为在右侧展开，-1 为在左侧展开。侧栏按此值定位 */
  readonly onSide?: (shown: number) => void;
  /** 选中的盒子为侧栏让位的横移量改变时调用（屏幕上的 CSS 像素，向右为正） */
  readonly onShift?: (x: number) => void;
  /** 以临时封面入场（`enter(true)`）后，舞台开始绘制中间的盒子时调用一次。调用方应在此时移除临时封面 */
  readonly onHeroShown?: () => void;
}

const FORMATIONS: Readonly<Record<CoverflowStyle, Formation>> = {
  flat: FLAT,
  stairs: STAIRCASE,
  shelf: BOOKSHELF,
};
/** 各样式的镜像队形。平面封面不支持镜像，沿用原队形 */
const MIRRORED: Readonly<Record<CoverflowStyle, Formation>> = {
  flat: FLAT,
  stairs: mirrorFormation(STAIRCASE),
  shelf: mirrorFormation(BOOKSHELF),
};
const formationOf = (style: CoverflowStyle, mirror: boolean) =>
  (mirror ? MIRRORED : FORMATIONS)[style];

/** 需要提供封面地址的范围：距选中项不超过此数的盒子都会读取封面并印刷书脊 */
export const artReach = (style: CoverflowStyle) => reachOf(FORMATIONS[style]);
/** 选中的盒子合上时相对原大的放大倍数，取各样式的最大值 */
export const HERO_SCALE = Math.max(
  ...Object.values(FORMATIONS).map((formation) => formation.scale * formation.hero),
);
/** 封底与碟面图的读取范围在画面之外每侧增加的只数。查找扫描件并读取大图的开销远高于封面，因此范围较小 */
const EXTRA_MARGIN = 2;
/** 更换条目或样式后，等待画面中盒子的封面印好再入场的最长时间（毫秒）。超时后先以素色纸入场 */
const ENTER_WAIT_MS = 250;
/** 清晰程度与 0 或 1 的差小于此值时，按完全虚化或完全清晰绘制，不再混合两张图像（`SharpBlend`） */
const SHARP_EPS = 0.002;
/** 只剩自由摆动、碟片转动或封面动图时的绘制帧率 */
const IDLE_FPS = 30;

/**
 * Coverflow 的三维舞台。CD 盒排成螺旋阶梯或横排书架，或以平面封面排列（见 `CoverflowStyle`），选中的盒子正对镜头
 *
 * 只为画面和落点附近的 CD 盒创建网格与贴图，网格数量不随条目数增长。
 * 画面按需绘制：没有动画时停止，只剩自由摆动等次要动画时降低帧率，状态改变时恢复绘制
 */
export function createJewelScene(
  canvas: HTMLCanvasElement,
  pieces: readonly CasePiece[],
  options: JewelSceneOptions,
) {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  const basePixelRatio = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(basePixelRatio);
  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 100, 40000);
  camera.position.set(0, 0, DISTANCE);
  const blur = createDepthBlur(renderer);
  const motion = createChoreography(formationOf(options.style, options.mirror));
  const ray = new Raycaster();
  const pointer = new Vector2();
  let stage: StageSize = { width: 1, height: 1 };
  let table = caseTableOf([], 512);
  let coverUrls: ReadonlyMap<string, string | null> = new Map();
  let animated: CaseMotion | null = null;
  const motionOf = (box: SceneBox | undefined) =>
    animated && box?.motion === animated.key ? animated : null;
  let page: HTMLElement | null = null;
  let listed = -1;
  let engaged = false;
  let visible = true;
  let parked = false;
  let disposed = false;
  // `prepare` 编译完着色器之前不绘制，否则主线程会同步等待编译结束
  let ready = false;
  let papers: PaperShow = { cover: true, page: true, back: true };
  // 取出歌词本的盒子，以及歌词本离开盒盖的程度（见 `lend`）。曲目表随之淡出，完全离开后盒盖内没有封面与内页
  let lent: Slot | null = null;
  let lending = 0;
  /** 盒子当前应显示的纸张。歌词本完全离开后，盒盖内不显示封面与内页 */
  const paperOf = (slot: Slot): PaperShow =>
    slot === lent && lending >= 1 ? { ...papers, cover: false, page: false } : papers;
  const gate = createArtGate(() => wake());
  const weathering = createWeathering(renderer);
  const rack = createBoxRack({
    scene,
    pieces,
    renderer,
    motion,
    gate,
    weathering,
    hostArt: options.hostArt,
    papers: () => papers,
    coverSize: () => table.size,
    // 取出歌词本的盒子释放后不转用，它的纸张仍按取出的进度更改
    reusable: (slot) => slot !== lent,
  });
  const { slots } = rack;
  // 仅用于预编译的盒子，不绘制。three 在最后一个使用某着色器程序的材质释放时删除该程序，
  // 因此这两只盒子保留到舞台释放，供后续创建的盒子复用程序
  const warm = createJewelCase(pieces, 0, motion.formation.tray, renderer);
  const warmFlat = createFlatCard(0, renderer);
  // 更换样式时的目标队形。整串盒子退场后换用该队形，再入场（见 `arrange`）
  let rearranging: Formation | null = null;
  // 更换条目时的新条目。整串盒子退场后换用这组条目，再入场（见 `refill`）
  let refilling: { readonly table: CaseTable; readonly selected: number } | null = null;
  const hasPendingChange = () => rearranging !== null || refilling !== null;
  // 更换后等待封面的截止时刻（帧时间），不在等待时为 null
  let enterBy: number | null = null;

  /** 对位完成或无需对位时，按新表的序号设置滚动目标 */
  function fill(next: CaseTable, selected: number) {
    table = next;
    motion.setCount(next.entries.length);
    motion.goTo(selected);
  }

  /** 换用新队形。在盒子与平面封面之间切换时，释放全部已创建的盒子并按新样式重建 */
  function applyFormation(next: Formation) {
    if (Boolean(next.flat) !== Boolean(motion.formation.flat)) rack.clear();
    motion.setFormation(next);
    for (const slot of slots.values()) slot.box.setTray(next.tray);
  }

  const frontAxis = new Vector3();
  const towardCamera = new Vector3();
  /** 盒背是否朝向镜头 */
  function backFacing(group: Object3D): boolean {
    frontAxis.set(0, 0, 1).applyQuaternion(group.quaternion);
    return frontAxis.dot(towardCamera.copy(camera.position).sub(group.position)) < 0;
  }

  /** 设置盒子的显隐。虚化层中不绘制反光 */
  function show(slot: Slot, visible: boolean, glossy: boolean) {
    slot.box.group.visible = visible;
    if (visible) slot.box.setFade(slot.whole, glossy ? lerp(0.55, 1, slot.motion.lit) : 0);
  }

  /** 绘制一层，每只盒子都完整绘制。部分清晰的盒子不在任何一层中，由 `sharpBlends` 单独绘制 */
  function paint(layer: PaintLayer) {
    for (const { slot } of rack.placed()) {
      const inLayer =
        layer === null || (layer ? slot.sharp > 1 - SHARP_EPS : slot.sharp <= SHARP_EPS);
      show(slot, slot.shown && inLayer, layer !== false);
    }
  }

  const orderOf = (slot: Slot) => slot.box.meshes[0]?.[0].renderOrder ?? 0;

  /** 部分清晰的盒子，按绘制先后排列 */
  function sharpBlends(): SharpBlend[] {
    return rack
      .placed()
      .map(({ slot }) => slot)
      .filter((slot) => slot.shown && slot.sharp > SHARP_EPS && slot.sharp <= 1 - SHARP_EPS)
      .sort((a, b) => orderOf(a) - orderOf(b))
      .map((slot) => ({
        sharp: slot.sharp,
        bounds: slot.lifted > 0 ? undefined : slot.box.bounds,
        paint: (layer) => {
          for (const { slot: other } of rack.placed()) show(other, other === slot, layer);
        },
      }));
  }

  /**
   * 内页平面在网页中的变换矩阵，长度单位为毫米，原点在舞台中心。
   * 三维坐标的 y 轴向上，网页的 y 轴向下，因此将世界矩阵的第二行与第二列取反
   */
  function cssMatrix(slot: Slot): number[] {
    slot.box.anchor.updateWorldMatrix(true, false);
    const matrix = Array.from(slot.box.anchor.matrixWorld.elements);
    for (const k of [1, 9, 13, 4, 6, 7]) matrix[k] = -(matrix[k] ?? 0);
    return matrix;
  }

  /**
   * 摆放曲目表。曲目表贴在盒盖打开程度最大的盒子的内页上，盒盖打开超过七成后逐渐显示，翻到背面或取出歌词本时淡出。
   * 变换取自 `cssMatrix`。版面按 `PAGE_SCALE` 排版，因此最后再缩小相同的倍数
   */
  function placePage() {
    let nearest: [number, Slot] | null = null;
    for (const entry of slots) {
      if (entry[1].shown && (!nearest || entry[1].lifted > nearest[1].lifted)) nearest = entry;
    }
    const show =
      nearest && motion.phase === 'on'
        ? clamp01((nearest[1].lifted - 0.7) / 0.3) *
          clamp01(1 - 2 * nearest[1].motion.flip.x) *
          (nearest[1] === lent ? 1 - lending : 1)
        : 0;
    const index = nearest && show > 0 ? nearest[0] : -1;
    if (index !== listed) {
      listed = index;
      options.onListed(index);
    }
    if (!page) return;
    page.style.opacity = String(show);
    page.toggleAttribute('data-live', show > 0.98);
    if (!nearest || show <= 0) return;
    const matrix = cssMatrix(nearest[1]);
    page.style.transform = `matrix3d(${matrix.map((value) => value.toFixed(5)).join(',')}) scale(${1 / PAGE_SCALE})`;
  }

  // 自动调整分辨率（见 `createResolutionGovernor`）。唤醒后的第一帧与降低帧率的绘制不计入
  const governor = createResolutionGovernor();
  let quality = 0;
  let lastReal = 0;
  let continued = false;
  function adapt(real: number) {
    const gap = real - lastReal;
    lastReal = real;
    if (!continued) return;
    const next = governor.record(gap, real);
    if (next === quality) return;
    quality = next;
    renderer.setPixelRatio(Math.max(0.5, basePixelRatio * (LEVELS[quality] ?? 1)));
  }

  let scheduled = 0;
  let sideShown = 0;
  let heroShift = 0;
  // 由网页中的临时封面代替的盒子序号，以及调用方是否仍要求不绘制该盒子（入场的视图过渡尚未结束）
  let standIn: number | null = null;
  let standInHeld = false;
  let before = 0;
  let swayOnly = false;
  let drawnAt = 0;
  // 上一帧的碟片总转角，各盒子按两帧之差累加
  let turnedTo = 0;
  function wake() {
    if (disposed || !visible) return;
    // 空闲摆动也会预约下一帧。用户开始浏览后，已预约的那一帧就应响应
    swayOnly = false;
    if (scheduled) return;
    before = performance.now();
    continued = false;
    scheduled = requestAnimationFrame(frame);
  }

  /** 在当前位置和落点附近由近及远读取封面并印刷书脊，全部完成后再读取封底与碟面图 */
  function tend(at: number, now: number) {
    if (motion.phase === 'out') {
      // 远跳的滚动在退场时仍会继续。补齐途中入画的盒子，无需为即将离场的内容预取或印刷
      rack.fit(table.entries, at, 0);
      return;
    }
    rack.fit(table.entries, at, gate.beginFrame(motion, now));
    const { formation, rest } = motion;
    const reach = reachOf(formation);
    const extraReach = Math.max(formation.view.ahead, formation.view.past) + EXTRA_MARGIN;
    // 快拖松手后，落点也要尽早拿到解码名额，不能排在途中每只盒子之后
    const distanceOf = (index: number) => {
      if (formation.flat && (index - at) * (index - rest) <= 0) return 0;
      return Math.min(Math.abs(index - at), Math.abs(index - rest));
    };
    const order = [...slots].sort(
      ([a], [b]) => distanceOf(a) - distanceOf(b) || Math.abs(a - at) - Math.abs(b - at),
    );
    let waiting = false;
    for (const [index, slot] of order) {
      const box = table.entries[index];
      const cover = table.cover(index, coverUrls);
      if (box && slot.art.update(cover, box.album, distanceOf(index), reach)) waiting = true;
    }
    // 封底在主线程上绘制，每帧只印一张。飞入时与书脊错开
    if (gate.canPrintBack) {
      for (const [, slot] of order) if (backFacing(slot.box.group) && slot.art.revealBack()) break;
    }
    if (waiting || gate.limited) return;
    for (const [index, slot] of order) {
      const box = table.entries[index];
      if (box && distanceOf(index) <= extraReach) slot.art.fetchExtra(box.source, box.file);
    }
  }

  function drawBoxes(
    placing: ReturnType<typeof rack.placed>,
    state: ReturnType<typeof motion.end>,
  ) {
    const anySoft = placing.some(({ slot }) => slot.shown && slot.sharp <= 1 - SHARP_EPS);
    if (anySoft) blur.draw(scene, camera, state.blur, state.dim, paint, sharpBlends());
    else blur.draw(scene, camera, 0, 1, paint);
  }

  function frame(real: number) {
    scheduled = 0;
    // 着色器编译完成前不绘制，只读取封面并印刷书脊，每件完成后各自唤醒下一帧。此时尚未滚动，以选中项为中心
    if (!ready) {
      tend(motion.rest, real);
      return;
    }
    if (swayOnly && real - drawnAt < 1000 / IDLE_FPS) {
      scheduled = requestAnimationFrame(frame);
      return;
    }
    adapt(real);
    drawnAt = real;
    const dt = Math.min(0.05, Math.max(0, real - before) / 1000);
    before = Math.max(before, real);
    const motions = new Map<number, BoxMotion>();
    for (const [index, slot] of slots) motions.set(index, slot.motion);
    motion.setFlippable(flipAllowed());
    motion.begin(dt, motions);
    if (hasPendingChange() && motion.phase === 'off') {
      if (rearranging) applyFormation(rearranging);
      if (refilling) fill(refilling.table, refilling.selected);
      rearranging = refilling = null;
      enterBy = real + ENTER_WAIT_MS;
    }
    tend(motion.position, real);
    if (enterBy !== null && (real >= enterBy || viewPrinted())) {
      enterBy = null;
      motion.enter();
    }
    let animating = false;
    // 碟片正在转动且可见（盒子展开，或封面、封底已隐藏）时，即使没有其他动画也按空闲帧率继续绘制
    let spinning = false;
    const turned = motion.discTurn - turnedTo;
    turnedTo = motion.discTurn;
    const placing = rack.placed();
    for (const { index, slot, gone } of placing) {
      if (slot.motion.flip.x > 0.01) slot.art.ensureBack();
      const box = gone ? undefined : table.entries[index];
      slot.motion.move.printed = !gone && printed(index);
      slot.art.setMotion(motionOf(box));
      const placed = motion.place(index, slot.motion, slot.box.group, slot.box.hinge, stage, dt);
      if (box?.current) {
        slot.spin += turned;
        const open = placed.lifted > 0 || !paperOf(slot).cover || !paperOf(slot).back;
        if (placed.shown && open && !motion.formation.flat && motion.discSpinning) spinning = true;
      }
      // 从碟面方向看为顺时针
      slot.box.disc.rotation.z = -slot.spin;
      slot.shown = placed.shown;
      slot.whole = placed.whole;
      slot.sharp = placed.sharp;
      slot.lifted = placed.lifted;
      if (!placed.shown) {
        if (gone) rack.retire(slot);
        continue;
      }
      // 淡入淡出时封面半透明，合着且正面朝向镜头的盒子不绘制碟片，避免透出
      slot.box.disc.visible =
        placed.whole > 0.99 ||
        placed.lifted > 0 ||
        !paperOf(slot).cover ||
        backFacing(slot.box.group);
      // 景深的各层共用同一姿态。投影、曲目表和点击检测都要用这一帧的矩阵
      slot.box.group.updateMatrixWorld();
      slot.box.cast(placed.rise, placed.lifted);
      if (slot.art.animate(real)) animating = true;
      slot.box.setLit(slot.motion.lit);
      // 同一只盒子内依次绘制落影、印刷面、料身与反光。绘制每只盒子前清除深度，后绘制的盒子完整覆盖先绘制的盒子
      for (const [mesh, layer] of slot.box.meshes) mesh.renderOrder = placed.order + layer;
    }
    handOff();
    placePage();
    if (motion.engaged !== engaged) {
      engaged = motion.engaged;
      options.onEngaged(engaged ? motion.rest : -1);
    }
    const state = motion.end();
    if (state.side !== sideShown) {
      sideShown = state.side;
      options.onSide?.(sideShown);
    }
    // 盒子向侧栏的反方向让位，侧栏在右侧时向左
    const away = slots.get(motion.rest)?.motion.shift?.x;
    const shift = away === undefined ? heroShift : motion.formation.mirrored ? away : -away;
    if (shift !== heroShift) {
      heroShift = shift;
      options.onShift?.(heroShift);
    }
    drawBoxes(placing, state);
    swayOnly = !state.moving && (state.swaying || animating || spinning);
    continued = state.moving;
    if (state.moving || state.swaying || animating || spinning || enterBy !== null) {
      scheduled = requestAnimationFrame(frame);
    }
  }

  /** 指针下的盒子序号，没有时为 -1。后绘制的盒子覆盖先绘制的盒子，因此取最后绘制的一只，不比较深度 */
  function pick(x: number, y: number): number {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    let hit = -1;
    let top = -Infinity;
    for (const [index, slot] of slots) {
      if (!slot.shown) continue;
      const [found] = ray.intersectObject(slot.box.grip, false);
      const order = orderOf(slot);
      if (found && order > top) {
        top = order;
        hit = index;
      }
    }
    return hit;
  }

  /**
   * 临时封面的交接。调用方解除 `holdHero` 且中间盒子的封面印好后，舞台开始绘制该盒子并通知调用方。
   * 中间换成另一只盒子时立即交接。临时封面覆盖在该盒子上，交接时两者重合
   */
  function handOff() {
    if (standIn === null) return;
    const slot = slots.get(standIn);
    if (standIn === motion.rest && (standInHeld || !printed(standIn))) {
      if (slot) slot.shown = false;
      return;
    }
    standIn = null;
    options.onHeroShown?.();
  }

  /** 封面是否已印好，或已确定没有封面、无法读取 */
  function printed(index: number): boolean {
    const cover = table.cover(index, coverUrls);
    return (
      cover === null || (cover !== undefined && (slots.get(index)?.art.showsCover(cover) ?? false))
    );
  }

  /** 画面中的盒子是否都已满足 `printed` */
  function viewPrinted(): boolean {
    const { view } = motion.formation;
    const last = Math.min(table.entries.length - 1, motion.rest + view.ahead);
    for (let index = Math.max(0, motion.rest - view.past); index <= last; index++) {
      if (!printed(index)) return false;
    }
    return true;
  }

  const restMotion = () => slots.get(motion.rest)?.motion;
  /** 选中项当前能否翻面。平面封面需要已读到封底图，且展开时不能翻面：平面卡片只绘制朝外的一面，翻转后两页都不可见 */
  function flipAllowed() {
    if (!motion.formation.flat) return true;
    return !motion.open && (slots.get(motion.rest)?.art.hasBackArt() ?? false);
  }

  return {
    /** 队列、播放栏与舞台共用封面池。画面停着时，只有已建盒子的地址变了才重绘 */
    setCoverUrls(next: ReadonlyMap<string, string | null>) {
      const previous = coverUrls;
      coverUrls = next;
      if (scheduled || disposed || !visible) return;
      for (const index of slots.keys()) {
        if (table.cover(index, previous) !== table.cover(index, next)) {
          wake();
          break;
        }
      }
    },
    /** 更换条目与选中项。前后两张表中都有的盒子滑到新位置，见 `createBoxRack` 的 `realign` */
    setBoxes(next: CaseTable, selected: number) {
      // 退场时编排不接受滚动。即使只换队形，也要把这期间的最后一次选择带到下一次入场
      if (hasPendingChange()) {
        refilling = { table: next, selected };
        return;
      }
      if (next.entries !== table.entries) {
        const shift = rack.realign(table, next, selected);
        if (standIn !== null) standIn += shift;
      }
      fill(next, selected);
      wake();
    },
    /**
     * 更换为一组无关的条目。在场时整串盒子先退场，再换用新条目、停在 `selected` 上并重新入场。
     * 换场期间只保留最新的条目和选择，和新队形一起应用
     */
    refill(next: CaseTable, selected: number) {
      if (motion.phase === 'on' || hasPendingChange()) {
        refilling = { table: next, selected };
        motion.leave();
      } else fill(next, selected);
      wake();
    },
    goTo(index: number) {
      motion.goTo(index);
      wake();
    },
    /** 画面中心对应的序号，快拖停留时据此判断落点是否已经进入预取范围 */
    get position() {
      return motion.position;
    },
    /** 选中项是否展开，包括正在展开 */
    get open() {
      return motion.open;
    },
    get flipped() {
      return motion.flipped;
    },
    /**
     * 入场前编译着色器，并以全透明方式绘制一遍。着色器程序首次使用时，主线程会同步查询其状态与变量位置，
     * 显卡繁忙时一次查询可能耗时上百毫秒。提前完成可避免入场的前几帧卡顿
     */
    async prepare(): Promise<void> {
      scene.add(warm.group, warmFlat.group);
      await Promise.all([
        renderer.compileAsync(scene, camera),
        blur.compile(camera, !motion.formation.flat),
        weathering.compile(),
      ]);
      if (disposed) return;
      warm.setFade(0, 1);
      warmFlat.setFade(0, 1);
      blur.draw(scene, camera, 1, 1, () => undefined);
      scene.remove(warm.group, warmFlat.group);
      // 预绘结束后由每帧的可见盒子更新矩阵，避免每个景深层都遍历整架网格
      scene.matrixWorldAutoUpdate = false;
      ready = true;
      wake();
    },
    /** 入场。`standInHero` 为 true 时，中间的盒子由网页中的临时封面代替，不播放飞入动画，交接见 `holdHero` 与 `onHeroShown` */
    enter(standInHero = false) {
      enterBy = null;
      motion.enter(standInHero);
      standIn = standInHero ? motion.rest : null;
      wake();
      // 预绘可能已排好下一帧，首帧不应把等待编译和上传的时间算进飞入
      before = performance.now();
    },
    /** 以临时封面入场时使用：为 true 期间不绘制中间的盒子，供视图过渡继续使用临时封面 */
    holdHero(held: boolean) {
      standInHeld = held;
      wake();
    },
    /** 开始退场，返回退场时长（毫秒）。正在更换样式或条目时直接换用，不再入场 */
    leave(): number {
      if (rearranging) applyFormation(rearranging);
      if (refilling) fill(refilling.table, refilling.selected);
      rearranging = refilling = enterBy = null;
      standIn = null;
      const ms = motion.leave();
      wake();
      return ms;
    },
    setOpen(next: boolean) {
      motion.setOpen(next);
      wake();
    },
    /**
     * 更换样式或镜像，选中项不变。在场时整串盒子先退场，再按最后一次指定的队形入场。
     * 减弱动态效果时不播放退场与入场，新队形的封面印好后直接显示
     */
    arrange(next: CoverflowStyle, mirror: boolean) {
      const formation = formationOf(next, mirror);
      if (formation === (rearranging ?? motion.formation)) return;
      if (motion.phase === 'on' || hasPendingChange()) {
        rearranging = formation;
        motion.leave();
      } else applyFormation(formation);
      wake();
    },
    /** 选中项当前能否翻面 */
    get canFlip() {
      return flipAllowed();
    },
    toggleFlip() {
      motion.setFlippable(flipAllowed());
      motion.toggleFlip(restMotion());
      wake();
    },
    /**
     * 按下指针，开始拖动时返回 true。按住选中的盒子拖动是转动查看，从盒子以外按下拖动是整串换盒子，
     * 按在其他盒子上不拖动
     */
    press(x: number, y: number, t: number) {
      const hit = pick(x, y);
      if (hit >= 0 && hit !== motion.rest) return false;
      const pressed = motion.press(x, y, t, hit < 0);
      wake();
      return pressed;
    },
    move(x: number, y: number, t: number) {
      const moved = motion.move(x, y, t, restMotion());
      if (motion.panning) options.onPan(motion.rest);
      wake();
      return moved;
    },
    release(t: number): boolean {
      const panned = motion.panning;
      const moved = motion.release(restMotion(), t);
      if (panned) options.onPan(motion.rest);
      wake();
      return moved;
    },
    /** 指针下的盒子序号，没有时为 -1。只查询，不改变状态 */
    boxAt: pick,
    /**
     * 处理点击。返回需要调用方处理的盒子序号，其余情况返回 -1
     *
     * - 点其他盒子：返回其序号，由调用方选中
     * - 点选中的 CD 盒：展开或合上，已翻到背面时翻回正面
     * - 点选中的平面封面：返回其序号，由调用方开始播放，已翻到背面时翻回正面
     * - 点空白处：合上已展开的盒子
     */
    tap(x: number, y: number): number {
      const hit = pick(x, y);
      if (hit < 0) {
        if (motion.open) motion.setOpen(false);
      } else if (hit !== motion.rest) {
        return hit;
      } else if (motion.flipped) motion.toggleFlip(restMotion());
      else if (motion.formation.flat) return hit;
      else motion.setOpen(!motion.open);
      wake();
      return -1;
    },
    setSway(next: boolean) {
      motion.setSway(next);
      wake();
    },
    /** 律动开关。关闭后没有自由摆动、随拍倾侧与鼓点顶起 */
    setGroove(next: boolean) {
      motion.setGroove(next);
      wake();
    },
    /** 碟片是否在播放时转动 */
    setSpin(next: boolean) {
      motion.setSpin(next);
      wake();
    },
    /** 当前曲目的节拍数据，无法跟踪节拍时传入 null */
    setBeats(feed: BeatFeed | null) {
      motion.setTempo(feed);
      wake();
    },
    /** 设置侧栏的开合、占用宽度（CSS 像素，含边距）与左右位置。盒子移到剩余区域的中央 */
    setSide(open: boolean, width: number, left: boolean) {
      motion.setSide(open, width, left);
      // 展开后在第一帧前又收起，进度始终为零，帧循环不会再通知侧栏
      if (!open && sideShown === 0) options.onSide?.(0);
      wake();
    },
    setAnimatedCover(cover: CaseMotion | null) {
      animated = cover;
      // 停画时帧循环不跑，暂停与否要当场交给短片
      for (const [index, slot] of slots) slot.art.setMotion(motionOf(table.entries[index]));
      wake();
    },
    /** 各盒子中显示的纸张 */
    setPapers(next: PaperShow) {
      papers = next;
      for (const slot of slots.values()) slot.box.setPapers(paperOf(slot));
      wake();
    },
    /** 选中项的内页在网页中的变换（见 `cssMatrix`），用于歌词本的取出与放回。盒子尚未创建时为 null */
    pageMatrix(): number[] | null {
      const slot = slots.get(motion.rest);
      return slot ? cssMatrix(slot) : null;
    },
    /** 歌词本离开选中项盒盖的程度。曲目表随之淡出，为 1 时隐藏盒盖内的封面与内页，为 0 表示已放回 */
    lend(amount: number) {
      const slot = amount > 0 ? (lent ?? slots.get(motion.rest) ?? null) : null;
      const before = lent;
      lent = slot;
      lending = amount;
      before?.box.setPapers(paperOf(before));
      if (slot && slot !== before) slot.box.setPapers(paperOf(slot));
      placePage();
      wake();
    },
    /** 暂停读图。为 true 时盒子不再开始读取新图，正在读取的继续完成 */
    yieldReads(next: boolean) {
      gate.yielded = next;
      wake();
    },
    setPage(element: HTMLElement | null) {
      page = element;
      wake();
    },
    /** 尺寸未变时不做处理：重设相同的宽高也会清空并重建 canvas 的绘图缓冲 */
    resize(size: StageSize) {
      const width = Math.max(1, size.width);
      const height = Math.max(1, size.height);
      const below = size.below ?? 0;
      if (width === stage.width && height === stage.height && below === (stage.below ?? 0)) return;
      stage = { width, height, below };
      if (!parked) renderer.setSize(stage.width, stage.height, false);
      camera.aspect = stage.width / stage.height;
      camera.fov = (2 * Math.atan(stage.height / 2 / DISTANCE) * 180) / Math.PI;
      camera.updateProjectionMatrix();
      wake();
    },
    /** 迷你播放器进场时只停帧，盖住舞台后才缩小缓冲。恢复时按原姿态绘制首帧，不重播飞入 */
    setVisible(next: boolean, miniOnly = false) {
      if (disposed) return;
      visible = next && !miniOnly;
      gate.suspended = !visible;
      if (!visible && scheduled) {
        cancelAnimationFrame(scheduled);
        scheduled = 0;
      }
      if (miniOnly !== parked) {
        parked = miniOnly;
        if (parked) {
          // 最低像素比为 0.5，保留至少一个物理像素
          renderer.setSize(2, 2, false);
          blur.suspend();
        } else {
          renderer.setSize(stage.width, stage.height, false);
          if (ready) drawBoxes(rack.placed(), motion.end());
        }
      }
      wake();
    },
    /** 减弱动态效果：滚动直接到达落点，不播放入场与退场，也不摆动 */
    setReduced(next: boolean) {
      gate.reduced = next;
      motion.setReduced(next);
    },
    dispose() {
      disposed = true;
      if (scheduled) cancelAnimationFrame(scheduled);
      // 晚到的书脊只释放印刷期间保留的封面，不再写入原图缓存
      gate.printingKeys.clear();
      rack.clear();
      warm.dispose();
      warmFlat.dispose();
      weathering.dispose();
      blur.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

export type JewelScene = ReturnType<typeof createJewelScene>;
