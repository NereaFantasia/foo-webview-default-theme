import { coverAnalysis } from '../../../covers/coverAnalysis.ts';
import { DURATION_MS } from '../../../motion/timing.ts';
import { samplePixels } from '../../../theme/coverColor.ts';
import type { CoverProfile } from '../../../theme/coverPalette.ts';
import {
  createFrameScheduler,
  type FrameClock,
  type FrameLimit,
} from '../../frame/frameScheduler.ts';
import type { BeatFeed } from '../../scene/beatFeed.ts';
import type { BackdropRenderer } from '../backdropRegistry.ts';
import { FLIP_LENGTH, type FlipWay, type GlitterFlip } from './glitterFlip.ts';
import { createGlitterMotion, type GlitterMotion } from './glitterMotion.ts';
import { glitterNight, glitterPaints, type GlitterPaints } from './glitterPalette.ts';
import type { Rgb } from './oklch.ts';
import { createGlitterRegions } from './glitterRegions.ts';
import { COVER_EDGE, createGlitterRenderer, type GlitterRenderer } from './glitterRenderer.ts';

/** 「流动亮片」专属的可调项 */
export interface GlitterOptions {
  /** 全画面的最低虚化程度，占最大值的比例 */
  soften: number;
  /** 随音乐律动的强度倍率，1 为默认强度 */
  beatStrength: number;
  /** 强度为 1 的一拍使亮片翻转的角度，度 */
  turnPerBeat: number;
  /** 翻转角速度衰减的时间常数，秒 */
  turnDecay: number;
}

export interface GlitterBackdropDeps {
  /** 延后创建时的整窗入场起点，毫秒，与动画帧的时间戳同源 */
  readonly entryStart?: number;
  createRenderer?(canvas: HTMLCanvasElement): GlitterRenderer;
  /** 读取封面的取色档案；没有图像时返回 `null`，读取失败时拒绝 */
  readProfile?(url: string, signal: AbortSignal): Promise<CoverProfile | null>;
  /** 将封面缩放到边长 `EDGE_READ`，返回 RGBA 像素；读取失败时返回 `null` 或拒绝 */
  readEdge?(url: string, signal: AbortSignal): Promise<Uint8ClampedArray | null>;
  motion?: GlitterMotion;
  clock?: FrameClock;
}

/** 单帧推进时长的上限，毫秒；长时间停顿后恢复时不补足停顿的时间 */
const MAX_STEP_MS = 100;
/** 封面取色失败后各次重试前的等待时间，毫秒。宿主取图排队已满时短时拒绝请求，在线封面也可能临时不可用 */
const RETRY_MS = [2000, 4000, 8000, 16_000, 30_000];
/** 换封面时颜色趋近目标值的时间常数，秒 */
const PAINT_EASE = 0.55;
/** canvas 尺寸停止变化后，重建纹理前的等待时间，毫秒；拖动窗口期间由浏览器拉伸已有画面 */
const RESIZE_SETTLE_MS = 120;

/** 渲染分辨率相对物理像素的各档比例 */
const SCALES = [1, 0.75, 0.55, 0.4] as const;
/** 显卡单帧耗时占一帧时长的上限比例，超过时降档，为页面其他内容保留时间 */
const BUDGET = 0.6;
/** 最低分辨率仍超预算时，只给亮片限帧。升回较快一档前预留两成，避免耗时在临界值附近反复换档 */
const CADENCE = { steps: [30, 15], minimum: 12, recover: 0.8 };
/** 开始绘制或改变分辨率后先跳过 `skip` 帧，再采集至少 `take` 帧且不少于 `ms` 毫秒，按中位数判断，避免短暂占用触发降档 */
const SAMPLES = { skip: 10, take: 9, ms: 1000 };
/** 首次定档时的采集数量，含义同 `SAMPLES`；连续 `blind` 帧没有读数时视为环境不支持计时，使用满分辨率 */
const TRIAL = { skip: 4, take: 3, ms: 0, blind: 40 };
/** 降档后尝试升档前的等待时间，毫秒；升档后再次降档时等待时间加倍，不超过 `max` */
const RAISE = { wait: 15_000, max: 240_000 };

const LOWEST = SCALES.length - 1;

const budgetAt = (fps: number): number => (BUDGET * 1000) / fps;

interface Quality {
  level: number;
  /** 升档前的等待时间，毫秒 */
  wait: number;
  raised: boolean;
  /** 首次定档尚未完成 */
  trying: boolean;
  /** 首次定档时最低档的耗时，毫秒，尚未测得时为 `null` */
  least: number | null;
}
/** 当前档位，从最低档开始。视图隐藏后渲染器会重建，状态保存在模块中，避免每次重建后重新定档 */
const quality: Quality = {
  level: LOWEST,
  wait: RAISE.wait,
  raised: false,
  trying: true,
  least: null,
};

/** 首次定档，取预计满足预算的最高分辨率，返回是否换档 */
function settle(cost: number, budget: number): boolean {
  const { level, least } = quality;
  const pixels = (at: number): number => (SCALES[at] ?? 1) ** 2;
  // 第一次读数按像素数折算，固定开销也算作随分辨率增长，结果偏低，因此至少再试一档；第二次由两次读数扣除固定开销
  const each =
    least === null
      ? cost / pixels(level)
      : Math.max(0, (cost - least) / (pixels(level) - pixels(LOWEST)));
  const fit = SCALES.findIndex((_, at) => cost + each * (pixels(at) - pixels(level)) <= budget);
  quality.level = fit === -1 ? LOWEST : least === null ? Math.min(fit, LOWEST - 1) : fit;
  quality.trying = least === null && fit !== -1;
  quality.least = cost;
  return quality.level !== level;
}

/** 切换到 `next` 档后的预计耗时，毫秒，按像素数折算 */
const costAt = (next: number, current: number, cost: number): number =>
  cost * ((SCALES[next] ?? 1) / (SCALES[current] ?? 1)) ** 2;

/** 按测得的耗时调整档位。超出预算时降至首个预计满足预算的档位，均不满足时取最低档；`rested` 为真且预计满足预算时升一档 */
function adjust(cost: number, budget: number, rested: boolean): boolean {
  const { level } = quality;
  if (cost > budget && level < LOWEST) {
    const fit = SCALES.findIndex((_, next) => next > level && costAt(next, level, cost) <= budget);
    quality.level = fit === -1 ? LOWEST : fit;
    if (quality.raised) quality.wait = Math.min(RAISE.max, quality.wait * 2);
    quality.raised = false;
    return true;
  }
  if (!rested || level === 0 || costAt(level - 1, level, cost) > budget) return false;
  quality.level = level - 1;
  quality.raised = true;
  return true;
}

/** 封面颜色晚于换曲超过此时长才取得时，翻转不带方向，毫秒 */
const LATE_MS = 1000;
/** 入场翻转相对换曲翻转的速度倍率 */
const ENTRY_PACE = 1.5;
/** 翻转未过半时换上新的目标颜色，背面颜色趋近它的时间常数，秒 */
const RETARGET_EASE = 0.12;

const same = (a: GlitterPaints, b: GlitterPaints): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
const mix = (from: Rgb, to: Rgb, ratio: number): Rgb => [
  from[0] + (to[0] - from[0]) * ratio,
  from[1] + (to[1] - from[1]) * ratio,
  from[2] + (to[2] - from[2]) * ratio,
];
const mixPaints = (from: GlitterPaints, to: GlitterPaints, ratio: number): GlitterPaints => ({
  pigments: [
    mix(from.pigments[0], to.pigments[0], ratio),
    mix(from.pigments[1], to.pigments[1], ratio),
    mix(from.pigments[2], to.pigments[2], ratio),
    mix(from.pigments[3], to.pigments[3], ratio),
    mix(from.pigments[4], to.pigments[4], ratio),
  ],
  cuts: mix(from.cuts, to.cuts, ratio),
  base: mix(from.base, to.base, ratio),
  rim: mix(from.rim, to.rim, ratio),
  glint: mix(from.glint, to.glint, ratio),
  ember: mix(from.ember, to.ember, ratio),
});

/** 缩略图的每个像素由边长 `EDGE_STEP` 个读取的像素平均得到。直接缩到最终尺寸只会抽取少数像素，布满噪点的封面会得到杂乱的颜色 */
const EDGE_STEP = 8;
const EDGE_READ = COVER_EDGE * EDGE_STEP;

/** 将边长 `EDGE_READ` 的 sRGB 像素平均为缩略图，换算为线性颜色，行序改为由下到上，与画面坐标一致 */
function linearEdge(pixels: Uint8ClampedArray): Float32Array {
  const edge = new Float32Array(COVER_EDGE * COVER_EDGE * 4);
  for (let y = 0; y < EDGE_READ; y += 1) {
    const row = COVER_EDGE - 1 - Math.floor(y / EDGE_STEP);
    for (let x = 0; x < EDGE_READ; x += 1) {
      const cell = (row * COVER_EDGE + Math.floor(x / EDGE_STEP)) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const value = (pixels[(y * EDGE_READ + x) * 4 + channel] ?? 0) / 255;
        edge[cell + channel] = (edge[cell + channel] ?? 0) + value ** 2.2 / EDGE_STEP ** 2;
      }
    }
  }
  return edge;
}

/**
 * 沉浸视图「流动亮片」背景：以封面颜色铺底，亮片随漩涡流动，转向光源时闪亮。
 * 随音乐律动时，持续的鼓点使流动加快、漩涡增大，每个拍点使亮片翻转一次
 *
 * 封面仅用于取色，没有封面时使用无彩色。换曲使液体沿原有方向短时加快；新封面的颜色到达后，亮片逐颗由旧色翻到新色，
 * 前沿按换曲方向推进：下一首由左向右，上一首由右向左。两者互不影响。读取失败时保留上一首的颜色，稍后重试。
 * 界面压在亮片上方：封面在亮片上投影，边缘的颜色映到附近的亮片；满幅封面的羽化处，亮片取封面同一位置的颜色；
 * 文字与按键所在的位置压暗，不绘制清晰的亮片。
 * 首次出现时由封面的暗调翻亮，其间花纹分几帧铺开，分辨率由最低档开始，按测得的耗时定档。
 * 静态模式仅在画面变化时绘制一帧。超出预算先降低分辨率，最低档仍超预算再限帧。负载下降后先恢复帧率。
 * 是否有歌词不影响绘制，`setHasLyric` 为空操作
 */
export function createGlitterBackdrop(deps: GlitterBackdropDeps = {}): BackdropRenderer {
  const readProfile = deps.readProfile ?? ((url, signal) => coverAnalysis.read(url, signal));
  const readEdge = deps.readEdge ?? ((url, signal) => samplePixels(url, EDGE_READ, signal));
  const canvas = document.createElement('canvas');
  const renderer = (deps.createRenderer ?? createGlitterRenderer)(canvas);
  const motion = deps.motion ?? createGlitterMotion();
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.objectFit = 'cover';
  // 首帧绘制完成前隐藏空白 canvas
  canvas.style.opacity = '0';

  let disposed = false;
  let linked = false;
  let still = false;
  let requestedFps = 60;
  /** 只在最低分辨率测得，重建渲染器时重新判断。未测时为 null，能按请求帧率画时为 Infinity */
  let gpuFps: number | null = null;
  const limit: FrameLimit = {
    get fixed() {
      return Math.min(requestedFps, gpuFps ?? Infinity);
    },
  };
  let rate = 1;
  let renderScale = 1;
  let options: GlitterOptions = {
    soften: 0.3,
    beatStrength: 1,
    turnPerBeat: 120,
    turnDecay: 0.2,
  };
  let feed: BeatFeed | null = null;
  let low = 0;
  let shown: GlitterPaints | null = null;
  let goal: GlitterPaints | null = null;
  /** 封面缩略图的线性颜色，没有封面时全为 0 */
  const edge = new Float32Array(COVER_EDGE * COVER_EDGE * 4);
  let edgeGoal: Float32Array = new Float32Array(edge.length);
  const regions = createGlitterRegions();
  let box: { readonly width: number; readonly height: number } | null = null;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let waiting = false;
  let last = 0;
  let request: AbortController | null = null;
  let skipped = 0;
  let blind = 0;
  let costs: number[] = [];
  /** 开始采集读数的时刻，与当前档位的启用时刻，毫秒 */
  let weighing = 0;
  let settledAt: number | null = null;

  /** 最近一次换曲的方向与时刻，`performance.now()` 口径 */
  let swap: { readonly way: FlipWay; readonly at: number } = { way: 0, at: -Infinity };
  let flip: GlitterFlip | null = null;
  /** 正在进行的翻转是否为入场 */
  let entering = false;
  /** 翻转过半后又换了颜色时，下一次翻转的方向 */
  let queued: FlipWay | null = null;

  const frames = createFrameScheduler(paint, deps.clock, limit);
  const schedule = (): void => {
    if (disposed || !linked || !box || !goal) return;
    waiting = true;
    frames.schedule();
  };
  const stop = (): void => {
    waiting = false;
    frames.cancel();
  };
  /** 恢复绘制；停止期间的时间不计入流动 */
  const wake = (): void => {
    if (!waiting) last = 0;
    schedule();
  };
  function fail(): void {
    linked = false;
    stop();
    canvas.style.opacity = '0';
  }
  function swapTo(way: FlipWay): void {
    swap = { way, at: performance.now() };
    if (still || !shown) return;
    motion.stir();
    regions.rest();
    wake();
  }
  /** 换上新的颜色：由旧色翻到新色，颜色相同时不翻 */
  function turnTo(next: GlitterPaints): void {
    const from = flip?.paints ?? shown;
    goal = next;
    if (still) return;
    if (!from) {
      // 首次出现：由暗调翻到封面的颜色，水流先快后慢
      shown = glitterNight(next);
      flip = { paints: next, age: 0, way: 0 };
      entering = true;
      motion.stir();
      return;
    }
    if (same(from, next)) return;
    const way = performance.now() - swap.at <= LATE_MS ? swap.way : 0;
    if (!flip) flip = { paints: next, age: 0, way };
    else if (flip.age > FLIP_LENGTH / 2) queued = way;
  }
  function forgetCosts(): void {
    skipped = 0;
    costs = [];
  }
  /** 采集显卡耗时，读数足够后调整档位 */
  function weigh(now: number): void {
    settledAt ??= now;
    const { trying, level } = quality;
    // 重建或刚降到最低档时也要尽快判定，否则页面的帧率保护可能先退到静帧
    const probe = trying || (level === LOWEST && gpuFps === null);
    const { skip, take, ms } = probe ? TRIAL : SAMPLES;
    const cost = renderer.takeCost();
    if (cost === null) {
      blind += 1;
      if (trying && blind >= TRIAL.blind) Object.assign(quality, { level: 0, trying: false });
      return;
    }
    blind = 0;
    if (skipped < skip) {
      skipped += 1;
      weighing = now;
      return;
    }
    costs.push(cost);
    if (costs.length < take || now - weighing < ms) return;
    const middle = costs.sort((a, b) => a - b)[costs.length >> 1] ?? 0;
    // 分辨率始终按请求的帧率选档，不能把限帧腾出的时间拿去升分辨率
    const budget = budgetAt(requestedFps);
    // 先在原画幅恢复请求的帧率，再用这一档的实测耗时决定能否提高分辨率
    const limited = gpuFps !== null && gpuFps < requestedFps;
    const changed = trying
      ? settle(middle, budget)
      : adjust(middle, budget, !limited && now - settledAt >= quality.wait);
    if (changed) settledAt = now;
    if (quality.level !== LOWEST) gpuFps = null;
    else if (level === LOWEST && !quality.trying) {
      const fits = (fps: number) =>
        middle <= budgetAt(fps) * (gpuFps !== null && gpuFps < fps ? CADENCE.recover : 1);
      gpuFps = fits(requestedFps) ? Infinity : (CADENCE.steps.find(fits) ?? CADENCE.minimum);
    }
    forgetCosts();
  }
  function paint(now: number): void {
    waiting = false;
    if (disposed || !linked || !box || !goal) return;
    const dt = last === 0 ? 0 : Math.min(MAX_STEP_MS, now - last) / 1000;
    last = now;
    if (still || !shown) {
      shown = goal;
      edge.set(edgeGoal);
      flip = null;
      entering = false;
      queued = null;
      regions.step(null, box.height);
    } else {
      const { beatStrength: strength, turnPerBeat, turnDecay } = options;
      motion.step(dt, { feed, low, rate, strength, turnPerBeat, turnDecay });
      const ratio = 1 - Math.exp(-dt / PAINT_EASE);
      if (flip) {
        const { way } = flip;
        // 首帧接续整窗入场时已经开始的翻转。编译或取色过慢时至少保留后半段
        const age =
          entering && flip.age === 0 && deps.entryStart !== undefined
            ? Math.min(FLIP_LENGTH / 2, (Math.max(0, now - deps.entryStart) * ENTRY_PACE) / 1000)
            : flip.age + dt * (entering ? ENTRY_PACE : 1);
        const back =
          queued === null
            ? mixPaints(flip.paints, goal, 1 - Math.exp(-dt / RETARGET_EASE))
            : flip.paints;
        flip = { way, age, paints: back };
        if (age >= FLIP_LENGTH) {
          shown = back;
          flip = queued === null ? null : { way: queued, age: 0, paints: goal };
          queued = null;
          entering = false;
          forgetCosts();
        }
      } else shown = mixPaints(shown, goal, ratio);
      for (let index = 0; index < edge.length; index += 1)
        edge[index] = (edge[index] ?? 0) + ((edgeGoal[index] ?? 0) - (edge[index] ?? 0)) * ratio;
      regions.step(dt, box.height);
    }
    // 静态模式只绘制一帧，未定档时使用满分辨率
    const level = still && quality.trying ? 0 : quality.level;
    const ratio = devicePixelRatio * renderScale * (SCALES[level] ?? 1);
    try {
      renderer.resize(
        Math.max(2, Math.round(box.width * ratio)),
        Math.max(2, Math.round(box.height * ratio)),
      );
      renderer.draw({
        flow: motion.flow,
        spin: motion.spin,
        turn: motion.turn,
        orbit: motion.orbit,
        stream: motion.stream,
        small: motion.small,
        wide: motion.wide,
        paints: shown,
        soften: options.soften,
        regions: regions.read(box.width, box.height),
        pull: regions.pull,
        wake: regions.wake,
        flip,
        whole: still,
        edge,
      });
    } catch {
      fail();
      return;
    }
    // 着色器首次编译可能晚于图层淡入，因此 canvas 单独淡入，避免突然出现
    const fade = deps.entryStart === undefined ? DURATION_MS.slow : DURATION_MS.fast;
    canvas.style.transition = still ? '' : `opacity ${fade}ms linear`;
    canvas.style.opacity = '1';
    if (still) return;
    // 换曲翻转期间开销较大且很快结束，不据此调整档位；入场与首次定档时需要尽早判断，照常调整
    if (!flip || entering || quality.trying) weigh(now);
    schedule();
  }

  /**
   * 读取封面并换上它的颜色，返回是否不必重试。已有颜色时，读取失败则保留；
   * 应答为没有图像时，首次保留并等待重试，`again` 为真时改用无彩色
   */
  async function takeCover(url: string, signal: AbortSignal, again: boolean): Promise<boolean> {
    let profile: CoverProfile | null = null;
    let failed = false;
    if (url) {
      try {
        profile = await readProfile(url, signal);
      } catch {
        failed = true;
      }
    }
    if (disposed || signal.aborted) return true;
    const missing = url !== '' && !profile;
    if (missing && goal && (failed || !again)) return false;
    turnTo(glitterPaints(profile));
    // 封面缩略图只用于映色与羽化处的颜色，读取失败时两者都不生效，不影响背景显示
    void (url ? readEdge(url, signal) : Promise.resolve(null))
      .catch(() => null)
      .then((pixels) => {
        if (disposed || signal.aborted) return;
        edgeGoal = pixels ? linearEdge(pixels) : new Float32Array(edge.length);
        schedule();
      });
    wake();
    return !missing;
  }
  /** 按 `RETRY_MS` 重试，读到封面、换封面或释放后停止 */
  async function retryCover(url: string, signal: AbortSignal): Promise<void> {
    for (const wait of RETRY_MS) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
      });
      if (signal.aborted || (await takeCover(url, signal, true))) return;
    }
  }

  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const { width, height } = entry.contentRect;
    if (width === 0 || height === 0) return;
    const apply = (): void => {
      box = { width, height };
      forgetCosts();
      schedule();
    };
    clearTimeout(settling);
    if (box) settling = setTimeout(apply, RESIZE_SETTLE_MS);
    else apply();
  });
  observer.observe(canvas);
  const lost = (event: Event): void => {
    event.preventDefault();
    fail();
  };
  canvas.addEventListener('webglcontextlost', lost);
  const ready = renderer.ready.then(
    () => {
      linked = !disposed;
      schedule();
    },
    () => fail(),
  );

  return {
    getElement: () => canvas,
    async setAlbum(url) {
      request?.abort();
      const { signal } = (request = new AbortController());
      if (!(await takeCover(url, signal, false))) void retryCover(url, signal);
      await ready;
    },
    setRenderScale(scale) {
      renderScale = scale;
      schedule();
    },
    restVolume: 0,
    setLowFreqVolume(volume) {
      low = volume;
    },
    setHasLyric() {},
    setOptions({ soften, beatStrength, turnPerBeat, turnDecay }) {
      options = {
        soften: soften ?? options.soften,
        beatStrength: beatStrength ?? options.beatStrength,
        turnPerBeat: turnPerBeat ?? options.turnPerBeat,
        turnDecay: turnDecay ?? options.turnDecay,
      };
      schedule();
    },
    setBeats(next) {
      feed = next;
    },
    setSwap(direction) {
      swapTo(direction === 'next' ? 1 : direction === 'previous' ? -1 : 0);
    },
    setRegions(next) {
      regions.set(next);
      schedule();
    },
    setFPS(next) {
      requestedFps = Number.isFinite(next) && next > 0 ? next : 60;
      forgetCosts();
    },
    setFlowSpeed(speed) {
      rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
    },
    setStaticMode(enable) {
      if (still === enable) return;
      still = enable;
      wake();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      clearTimeout(settling);
      request?.abort();
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      renderer.dispose();
    },
  };
}
