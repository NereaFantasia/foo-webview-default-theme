import { linkSettled } from '../../frame/shaderLink.ts';
import { FLIP, type GlitterFlip } from './glitterFlip.ts';
import type { GlitterPaints } from './glitterPalette.ts';
import type { GlitterPull, GlitterRegion, GlitterWake } from './glitterRegions.ts';
import type { Rgb } from './oklch.ts';
import {
  BLUR_FRAGMENT,
  CARRY_FRAGMENT,
  DRAG_FRAGMENT,
  DYE_FRAGMENT,
  FIELD_FRAGMENT,
  FILL_FRAGMENT,
  FINAL_FRAGMENT,
  FLAKE_FRAGMENT,
  MASK_FRAGMENT,
  REGIONS,
  SHEET_FRAGMENT,
  VERTEX,
  WAKE_FRAGMENT,
  VORTICES,
  ZOOM,
} from './glitterShaders.ts';

/** 各张固定尺寸纹理的边长，依次为漩涡速度、滚动带动、颜料、地面颜色与亮片位移 */
const FIELD = 128;
const DRAG = 256;
const DYE = 768;
const SHEET = 1024;
const CARRIED = 256;
/** 颜料图每次推进的流动时间，秒；不足一步的部分在绘制地面时补偿 */
const DYE_STEP = 0.1;
/**
 * 花纹展开所需的步数与每步时长（秒）。首次绘制时每帧推进 `batch` 步，约 0.2 秒铺完；
 * 全部放在第一帧时，集成显卡要停顿约 0.3 秒
 */
const WARMUP = { steps: 60, step: 0.25, batch: 5 };
const TAU = 2 * Math.PI;
/**
 * `speed` 是亮片移动速度相对颜料的倍数，亮片因此从色块上方流过。
 * `life` 是一张位移图从重置到替换的流动时间，过长时亮片会被拉伸成细条。
 * `twirl` 是液体每剪切一弧度，亮片随之翻转的弧度
 */
const CARRY = { speed: 6.5, life: 1.9, twirl: 0.7 };
/** 被带动的一栏的半宽，相对内容宽度的比例；半宽以外为反向的回流 */
const PULLED = 0.55;
/** 大漩涡的圆心移动半径与转速 */
const LARGE = { roam: 0.45, spin: 0.12 };
/** 小漩涡的存续流动时间、分布半径与转速 */
const SMALL = { life: 2.3, reach: 2.7, spin: 0.17 };

/** 地面弧线的幅度，与四道波每流动秒推进的弧度。四个速度方向不一且互不成倍数，避免各处同时静止 */
const SILK = 0.3;
const WAVES = [0.8, -0.7, -1.1, 0.98];
/** 颜料图与位移图映射到地面时的放大倍数，用于避免弧线形变造成的图案重复 */
const SPREAD = 1 + 0.7 * SILK;
/** 地面每流动秒旋转的弧度；地面同时沿半径 `radius` 的圆漂移 */
const TURN = 0.035;
const DRIFT = { radius: 1.9, turn: 0.085 };

/** 镜头俯角（度）、对焦位置（画面高度的比例）、光圈与虚化圆盘的最大半径（画面高度的比例） */
const LENS = { pitch: 30, focus: 0.55, aperture: 1.2, maxBlur: 0.021 };
/** 亮片的格子边长、反光亮片的比例与反光强度；`plain` 是反光亮片中使用闪光颜色的比例，`ember` 是其中暖金色的比例 */
const FLAKE = { cell: 0.0124, gloss: 0.5, power: 1.3, plain: 0.5, ember: 0.3 };
/** 光带的提亮倍数，光带以外相应压暗 */
const SHEEN = 1.6;
/** 清晰区域的面积比例，以及它与虚化区域之间的过渡宽度 */
const CLEAR = { share: 0.4, feather: 0.2 };
/**
 * 远处的跨帧平均，见 `FILL_FRAGMENT`。平均程度从画面高度的 `from` 处开始增加，到 `to` 处达到最大。
 * 镜头每绕行 `turn` 弧度，旧画面的权重降至约三分之一；按角度而非时间计算，可避免镜头加速时光斑拖尾
 */
const CALM = { from: 0.35, to: 0.75, turn: (0.225 * Math.PI) / 180 };
const RIM = 0.45;
const BLOOM = 0.35;
/** 全画面高光的压缩比例，保证左侧按键与文字在光斑上仍可辨认 */
const CAP = 0.45;
/** 文字与按键所在区域的压暗比例 */
const DIM = 0.275;
/** 让位与投影遮罩的尺寸。边缘均有羽化，低分辨率已足够 */
const MASK = [256, 144] as const;
/** 封面缩略图的边长，供亮片反射封面边缘的颜色，或在满幅封面的羽化处取用封面的颜色 */
export const COVER_EDGE = 16;
/** 封面映色的亮度，与影响范围（以画面高度为 1） */
const CAST = { power: 1, reach: 0.2 };

export interface GlitterFrame {
  /** 以下七项同 `GlitterMotion` */
  readonly flow: number;
  readonly stream: number;
  readonly spin: number;
  readonly turn: number;
  readonly orbit: number;
  readonly small: number;
  readonly wide: number;
  readonly paints: GlitterPaints;
  /** 全画面的最低虚化程度，占最大值的比例 */
  readonly soften: number;
  /** 压在背景上方的界面 */
  readonly regions: readonly GlitterRegion[];
  /** 内容滚动对液体的带动，没有时为 `null` */
  readonly pull: GlitterPull | null;
  /** 拖动的行带出的尾流，没有时为 `null` */
  readonly wake: GlitterWake | null;
  /** 正在进行的翻转，没有时为 `null` */
  readonly flip: GlitterFlip | null;
  /** 在这一帧内将花纹铺完，供只绘制一帧的静态模式使用 */
  readonly whole: boolean;
  /** 封面缩略图的线性颜色，边长 `COVER_EDGE`，RGBA，行序由下到上 */
  readonly edge: Float32Array;
}

export interface GlitterRenderer {
  /** 着色器编译链接完成后兑现，失败时拒绝。兑现前不能绘制 */
  readonly ready: Promise<void>;
  /** 按物理像素设置 canvas 尺寸 */
  resize(width: number, height: number): void;
  draw(frame: GlitterFrame): void;
  /** 返回最近一次测得的单帧显卡耗时（毫秒）；自上次读取后没有新结果、花纹尚未铺完，或环境不支持计时时为 `null` */
  takeCost(): number | null;
  dispose(): void;
}

interface Target {
  readonly texture: WebGLTexture;
  readonly buffer: WebGLFramebuffer;
}

interface Pass {
  readonly program: WebGLProgram;
  readonly places: Map<string, WebGLUniformLocation | null>;
}

type Uniforms = Readonly<Record<string, number | readonly number[] | Float32Array>>;

/** 只用到计时扩展的这两个常量，DOM 类型库没有声明 */
interface TimerExtension {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}
function isTimer(extension: unknown): extension is TimerExtension {
  return typeof extension === 'object' && extension !== null && 'TIME_ELAPSED_EXT' in extension;
}

/** 0 到 1 的伪随机数，相同的 `seed` 返回相同的值 */
const hash = (seed: number): number => {
  const x = Math.sin(seed * 12.9898 + 4.1) * 43758.5453;
  return x - Math.floor(x);
};
/**
 * 各漩涡的圆心、半径与转速，长度使用颜料图的坐标单位。大漩涡始终存在，圆心沿小圆移动，转向缓慢变化；
 * 小漩涡在 `center` 附近随机产生并消失
 */
function vortices(
  stream: number,
  { small, wide }: GlitterFrame,
  center: readonly [number, number],
): Float32Array {
  const large = Array.from({ length: VORTICES.large }, (_, index) => {
    const ring = index === 0 ? 0 : index < 5 ? 1 : 2;
    const inRing = index === 0 ? 0 : index < 5 ? (index - 1) / 4 : (index - 5) / 8;
    const around = inRing * TAU + ring * 0.4;
    const at = index * 2.4 + stream * (0.05 + 0.007 * index) * (index % 3 === 0 ? -1 : 1);
    const swing = Math.sin(stream * (0.045 + 0.004 * index) + index * 1.9);
    // 换向时平滑经过 0，其余时间不低于最大转速的 35%
    const turn = Math.min(1, Math.max(-1, swing * 4)) * (0.35 + 0.65 * Math.abs(swing));
    return [
      ring * 1.45 * Math.cos(around) + LARGE.roam * Math.cos(at),
      ring * 1.45 * Math.sin(around) + LARGE.roam * Math.sin(at),
      0.8 + 0.1 * ((index * 3) % 4),
      (index % 2 === 0 ? 1 : -1) * LARGE.spin * (0.4 + 0.6 * wide) * turn,
    ];
  });
  const little = Array.from({ length: VORTICES.small }, (_, index) => {
    const life = stream / SMALL.life + index / VORTICES.small;
    const born = Math.floor(life);
    const seed = index * 57 + born * 131;
    const way = hash(seed) * TAU;
    const far = Math.sqrt(hash(seed + 1)) * SMALL.reach;
    const turn = Math.sin(Math.PI * (life - born)) ** 2 * (hash(seed + 3) < 0.5 ? -1 : 1);
    return [
      center[0] + far * Math.cos(way),
      center[1] + far * Math.sin(way),
      0.32 + 0.22 * hash(seed + 2),
      SMALL.spin * (0.3 + 0.7 * small) * turn,
    ];
  });
  return Float32Array.from([...large, ...little].flat());
}

const mipLevels = (side: number): number => Math.floor(Math.log2(side)) + 1;

/** 分别提供可写入的浮点纹理，与全精度浮点纹理的线性插值 */
const EXTENSIONS = ['EXT_color_buffer_float', 'OES_texture_float_linear'];

/** 环境不支持或着色器对象创建失败时抛出异常 */
export function createGlitterRenderer(canvas: HTMLCanvasElement): GlitterRenderer {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  if (!context || !EXTENSIONS.every((name) => context.getExtension(name) !== null)) {
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    throw new Error('无法创建流动亮片背景的绘制上下文');
  }
  const gl = context;
  const extension: unknown = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const timer = isTimer(extension) ? extension : null;
  const queries: WebGLQuery[] = [];
  let disposed = false;

  function compile(type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('无法创建流动亮片背景的着色器');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  }
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  function build(source: string): Pass {
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, source));
    gl.linkProgram(program);
    return { program, places: new Map() };
  }
  const passes = {
    mask: build(MASK_FRAGMENT),
    drag: build(DRAG_FRAGMENT),
    wake: build(WAKE_FRAGMENT),
    field: build(FIELD_FRAGMENT),
    dye: build(DYE_FRAGMENT),
    carry: build(CARRY_FRAGMENT),
    sheet: build(SHEET_FRAGMENT),
    flake: build(FLAKE_FRAGMENT),
    blur: build(BLUR_FRAGMENT),
    fill: build(FILL_FRAGMENT),
    final: build(FINAL_FRAGMENT),
  };
  const programs = Object.values(passes).map((pass) => pass.program);

  function target(
    width: number,
    height: number,
    wrap: number,
    { levels = 1, exact = false } = {},
  ): Target {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // 位移与角度的逐帧增量很小，半精度不足以累加
    gl.texStorage2D(gl.TEXTURE_2D, levels, exact ? gl.RGBA32F : gl.RGBA16F, width, height);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer };
  }
  function drop(one: Target): void {
    gl.deleteTexture(one.texture);
    gl.deleteFramebuffer(one.buffer);
  }
  gl.bindVertexArray(gl.createVertexArray());
  const mask = target(...MASK, gl.CLAMP_TO_EDGE);
  const edgeMap = target(COVER_EDGE, COVER_EDGE, gl.CLAMP_TO_EDGE, { exact: true });
  const drag = target(DRAG, DRAG, gl.CLAMP_TO_EDGE);
  let trail = target(DRAG, DRAG, gl.CLAMP_TO_EDGE);
  let nextTrail = target(DRAG, DRAG, gl.CLAMP_TO_EDGE);
  const field = target(FIELD, FIELD, gl.MIRRORED_REPEAT);
  let dye = target(DYE, DYE, gl.MIRRORED_REPEAT);
  let nextDye = target(DYE, DYE, gl.MIRRORED_REPEAT);
  /** 两张位移图；`leg` 是各自的重置次数，尚未绘制时为 -1 */
  const carries = [0, 1].map((index) => ({
    map: target(CARRIED, CARRIED, gl.MIRRORED_REPEAT, { exact: true }),
    leg: -1,
    index,
  }));
  let spare = target(CARRIED, CARRIED, gl.MIRRORED_REPEAT, { exact: true });
  /** 位移图对应的 `stream` 与 `turn`，尚未绘制时为 `null` */
  let carriedTo: { readonly stream: number; readonly turn: number } | null = null;
  const sheet = target(SHEET, SHEET, gl.MIRRORED_REPEAT);
  /** 翻转期间背面的颜色与各处开始翻转的时刻 */
  let backside: Target | null = null;
  /** 随 canvas 尺寸重建的纹理：全分辨率的亮片，半分辨率的虚化、填补结果与上一帧的填补结果 */
  let sized: {
    scene: Target;
    rough: Target;
    soft: Target;
    kept: Target;
  } | null = null;
  /** 上一帧的镜头角度，`sized.kept` 尚无内容时为 `null` */
  let lastOrbit: number | null = null;
  /** 颜料图对应的 `stream`，尚未绘制时为 `null` */
  let dyed: number | null = null;
  /** 花纹尚需推进的步数 */
  let unrolled = WARMUP.steps;

  function mipmap(one: Target): void {
    gl.bindTexture(gl.TEXTURE_2D, one.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  function run(
    pass: Pass,
    to: Target | null,
    [width, height]: readonly [number, number],
    textures: Readonly<Record<string, Target>>,
    uniforms: Uniforms,
  ): void {
    const at = (name: string): WebGLUniformLocation | null => {
      let place = pass.places.get(name);
      if (place === undefined) {
        place = gl.getUniformLocation(pass.program, name);
        pass.places.set(name, place);
      }
      return place;
    };
    gl.useProgram(pass.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.buffer ?? null);
    gl.viewport(0, 0, width, height);
    Object.entries(textures).forEach(([name, one], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, one.texture);
      gl.uniform1i(at(name), unit);
    });
    for (const [name, value] of Object.entries(uniforms)) {
      if (typeof value === 'number') gl.uniform1f(at(name), value);
      else if (value.length === 2) gl.uniform2fv(at(name), value);
      else if (value.length === 3 || name.endsWith('[0]')) gl.uniform3fv(at(name), value);
      else gl.uniform4fv(at(name), value);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** 将位移图推进到这一帧，依次返回两张图的占比与两张图的重置编号 */
  function advanceCarries({ stream, turn, pull, wake }: GlitterFrame): number[] {
    const travel = carriedTo ? stream - carriedTo.stream : 0;
    const turned = carriedTo ? turn - carriedTo.turn : 0;
    carriedTo = { stream, turn };
    const shares = carries.map((carry) => {
      const life = stream / CARRY.life + carry.index / 2;
      const leg = Math.floor(life);
      const fresh = carry.leg !== leg;
      carry.leg = leg;
      if (fresh || travel > 0 || turned > 0 || pull || wake) {
        run(
          passes.carry,
          spare,
          [CARRIED, CARRIED],
          { uPast: carry.map, uField: field, uDrag: drag, uWake: trail },
          {
            uTravel: travel * CARRY.speed,
            uFresh: fresh ? 1 : 0,
            uTwirl: CARRY.twirl,
            uTurn: turned,
            uPull: pull?.distance ?? 0,
            uHold: pull?.hold ?? 0,
            uSpan: wake?.span ?? 0,
          },
        );
        [carry.map, spare] = [spare, carry.map];
      }
      return 1 - Math.abs(2 * (life - leg) - 1);
    });
    return [...shares, ...carries.map(({ leg, index }) => (leg * 2 + index) % 4096)];
  }
  /** 将颜料推进 `step` 秒；`fresh` 为 1 时忽略上一张图，重新生成花纹 */
  function drawDye(stream: number, step: number, fresh = 0): void {
    run(
      passes.dye,
      nextDye,
      [DYE, DYE],
      { uDye: dye, uField: field },
      { uStep: step, uTime: stream, uFresh: fresh },
    );
    [dye, nextDye] = [nextDye, dye];
  }
  /** 将颜料推进到 `stream`，返回不足一步的剩余时间；花纹未铺完时只推进一批，返回 0。返回后速度图对应 `stream` */
  function advanceDye(
    { stream, whole }: GlitterFrame,
    drawField: (stream: number) => void,
  ): number {
    if (dyed === null) {
      dyed = stream - WARMUP.steps * WARMUP.step;
      drawField(dyed);
      drawDye(dyed, 0, 1);
    }
    const rest = whole ? 0 : Math.max(0, unrolled - WARMUP.batch);
    for (; unrolled > rest; unrolled -= 1) {
      dyed += WARMUP.step;
      drawField(dyed);
      drawDye(dyed, WARMUP.step);
    }
    drawField(stream);
    if (unrolled > 0) return 0;
    while (stream - dyed >= DYE_STEP) {
      dyed += DYE_STEP;
      drawDye(dyed, DYE_STEP);
    }
    return stream - dyed;
  }

  function paint(
    { scene, rough, soft, kept }: NonNullable<typeof sized>,
    frame: GlitterFrame,
  ): void {
    const { flow, spin, orbit, paints, soften, regions, edge, pull, wake, flip } = frame;
    const { width, height } = canvas;
    const full = [width, height] as const;
    const half = [Math.max(1, width >> 1), Math.max(1, height >> 1)] as const;
    const drift = [
      DRIFT.radius * Math.cos(flow * DRIFT.turn),
      DRIFT.radius * Math.sin(flow * DRIFT.turn),
    ] as const;
    const cloth = {
      uWave: WAVES.map((rate, index) => (flow * rate + index * 1.7) % TAU),
      uTurn: (flow * TURN) % TAU,
      uSilk: SILK,
      uDrift: drift,
      uSpread: SPREAD,
    };
    // 镜头绕注视点旋转，光源随镜头移动，因此构图与受光不变，仅地面相对转动
    const pitch = (LENS.pitch * Math.PI) / 180;
    const [cos, sin] = [Math.cos(orbit), Math.sin(orbit)];
    /** 将镜头坐标系的方向（右、上、前）换算为世界坐标 */
    const world = (x: number, y: number, z: number): Rgb => [
      x * cos - z * sin,
      y,
      x * sin + z * cos,
    ];
    const unit = ([x, y, z]: Rgb): Rgb => {
      const length = Math.hypot(x, y, z);
      return [x / length, y / length, z / length];
    };
    const camera = {
      uRes: full,
      uEye: world(0, 1, -1 / Math.tan(pitch)),
      uRight: world(1, 0, 0),
      uUp: world(0, Math.cos(pitch), Math.sin(pitch)),
      uFwd: world(0, -Math.sin(pitch), Math.cos(pitch)),
    };
    // 数组长度固定，不足的部分浓度为 0，不产生影响
    const slots = Array.from({ length: REGIONS }, (_, index) => regions[index]);
    run(
      passes.mask,
      mask,
      MASK,
      {},
      {
        uAspect: width / height,
        uBox: Float32Array.from(slots.flatMap((one) => one?.box ?? [0, 0, 0, 0])),
        uLook: Float32Array.from(
          slots.flatMap((one) => (one ? [one.quiet, one.shadow, one.feather, 0] : [0, 0, 1, 0])),
        ),
      },
    );
    gl.bindTexture(gl.TEXTURE_2D, edgeMap.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, COVER_EDGE, COVER_EDGE, gl.RGBA, gl.FLOAT, edge);
    const cover = regions.find((one) => one.role === 'cover');
    const bleed = regions.find((one) => one.role === 'bleed');
    // 小漩涡分布在画面可见的区域
    const center = [drift[0] / SPREAD, drift[1] / SPREAD] as const;
    const lead = advanceDye(frame, (at) => {
      const uVortex = vortices(at, frame, center);
      run(passes.field, field, [FIELD, FIELD], {}, { uVortex });
    });
    if (pull) {
      const uColumn = [pull.center, pull.width * PULLED];
      run(passes.drag, drag, [DRAG, DRAG], {}, { ...cloth, ...camera, uColumn });
    }
    if (wake) {
      const { row, shove, keep } = wake;
      run(
        passes.wake,
        nextTrail,
        [DRAG, DRAG],
        { uPast: trail },
        { ...cloth, ...camera, uRow: row, uShove: shove, uKeep: keep },
      );
      [trail, nextTrail] = [nextTrail, trail];
    }
    const legs = advanceCarries(frame);
    const drawSheet = (to: Target, side: GlitterPaints, backed: number): void =>
      run(
        passes.sheet,
        to,
        [SHEET, SHEET],
        { uDye: dye, uField: field },
        {
          ...cloth,
          ...camera,
          uBacked: backed,
          uAspect: width / height,
          uWay: flip?.way ?? 0,
          uTiming: [FLIP.span, FLIP.bend, FLIP.lag],
          uFrontCuts: paints.cuts,
          uCuts: side.cuts,
          uLead: lead,
          uRim: RIM,
          uSharp: CLEAR.share,
          'uColor[0]': side.pigments.flat(),
          uBase: side.base,
          uRimColor: side.rim,
        },
      );
    drawSheet(sheet, paints, 0);
    if (flip) {
      backside ??= target(SHEET, SHEET, gl.MIRRORED_REPEAT);
      drawSheet(backside, flip.paints, 1);
    } else if (backside) {
      drop(backside);
      backside = null;
    }
    // 沿推进方向翻滚时的转轴，水平且与推进方向垂直；没有方向时按向右处理
    const roll = world(0, 0, flip?.way === -1 ? 1 : -1);

    const row = LENS.focus * 2 - 1;
    run(
      passes.flake,
      scene,
      full,
      {
        uSheet: sheet,
        uCarryA: carries[0]!.map,
        uCarryB: carries[1]!.map,
        uMask: mask,
        uEdge: edgeMap,
        // 不翻转时着色器跳过背面采样，但采样器仍须绑定有效纹理
        uBackside: backside ?? sheet,
      },
      {
        ...cloth,
        ...camera,
        uCover: cover?.box ?? [0, 0, 1, 1],
        uCast: [cover ? cover.shadow * CAST.power : 0, CAST.reach],
        uMelt: [bleed?.melt ?? 0, bleed?.light ?? 1, bleed?.both ?? 0],
        uBleed: bleed?.box ?? [0, 0, 1, 1],
        uImage: bleed?.image ?? [0, 0, 1, 1],
        uKey: unit(world(0.22, 0.72, -0.62)),
        uBack: unit(world(-0.2, 0.5, 0.82)),
        uLens: [ZOOM / (ZOOM * Math.sin(pitch) - row * Math.cos(pitch)), LENS.aperture, soften],
        uCell: FLAKE.cell,
        uSpin: spin,
        uGloss: FLAKE.gloss,
        uPower: FLAKE.power,
        uPlain: FLAKE.plain,
        uEmber: FLAKE.ember,
        uGlint: paints.glint,
        uEmberColor: paints.ember,
        uFeather: CLEAR.feather,
        uLegs: legs,
        uSheen: SHEEN,
        uAge: flip ? flip.age : -1,
        uFlip: [roll[0], roll[2], FLIP.stagger, FLIP.each],
        uGlintBack: (flip?.paints ?? paints).glint,
        uEmberBack: (flip?.paints ?? paints).ember,
      },
    );
    mipmap(scene);
    run(passes.blur, rough, half, { uScene: scene }, { uRes: full, uMaxBlur: LENS.maxBlur });
    // 镜头静止表示静态模式，只绘制一帧，不与旧画面平均
    const moved = lastOrbit === null ? 0 : Math.abs(orbit - lastOrbit);
    const fresh = moved === 0 ? 1 : 1 - Math.exp(-moved / CALM.turn);
    lastOrbit = orbit;
    run(
      passes.fill,
      soft,
      half,
      { uSoft: rough, uKept: kept },
      {
        uRes: full,
        uCalm: [CALM.from, CALM.to, fresh],
      },
    );
    mipmap(soft);
    run(
      passes.final,
      null,
      full,
      { uScene: scene, uSoft: soft, uMask: mask },
      {
        uRes: full,
        uBloom: BLOOM,
        uMaxBlur: LENS.maxBlur,
        uCap: CAP,
        uDim: DIM,
      },
    );
  }

  return {
    ready: linkSettled(gl, programs).then(() => {
      if (disposed) return;
      if (!programs.every((program) => gl.getProgramParameter(program, gl.LINK_STATUS) === true)) {
        throw new Error('流动亮片背景的着色器编译失败');
      }
    }),
    resize(width, height) {
      if (disposed || (sized && canvas.width === width && canvas.height === height)) return;
      canvas.width = width;
      canvas.height = height;
      if (sized) Object.values(sized).forEach(drop);
      const [w, h] = [Math.max(1, width >> 1), Math.max(1, height >> 1)];
      sized = {
        scene: target(width, height, gl.CLAMP_TO_EDGE, {
          levels: mipLevels(Math.max(width, height)),
        }),
        rough: target(w, h, gl.CLAMP_TO_EDGE),
        soft: target(w, h, gl.CLAMP_TO_EDGE, {
          levels: mipLevels(Math.max(w, h)),
        }),
        kept: target(w, h, gl.CLAMP_TO_EDGE, {
          levels: mipLevels(Math.max(w, h)),
        }),
      };
      lastOrbit = null;
    },
    draw(frame) {
      if (disposed || !sized) return;
      const query = timer && unrolled === 0 && queries.length < 4 ? gl.createQuery() : null;
      if (timer && query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      paint(sized, frame);
      sized = { ...sized, soft: sized.kept, kept: sized.soft };
      if (timer && query) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        queries.push(query);
      }
      // 高负载下多帧的命令可能一起提交，连续绘制时逐帧提交以减少长间隔
      if (!frame.whole) gl.flush();
    },
    takeCost() {
      if (!timer || disposed) return null;
      let cost: number | null = null;
      for (let query = queries[0]; query; query = queries[0]) {
        if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) !== true) break;
        const elapsed: unknown = gl.getQueryParameter(query, gl.QUERY_RESULT);
        // 计时期间显卡频率变化或被重置时，读数无效
        const disjoint: unknown = gl.getParameter(timer.GPU_DISJOINT_EXT);
        if (typeof elapsed === 'number' && disjoint !== true) cost = elapsed / 1e6;
        gl.deleteQuery(query);
        queries.shift();
      }
      return cost;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      // 上下文随 canvas 废弃，其中的纹理、程序与查询由浏览器回收
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
