import { Quaternion, Vector3, type Object3D } from 'three';
import type { BeatFeed } from '../scene/beatFeed.ts';
import type { Arrangement } from './arrangement.ts';
import { DISTANCE } from './formation.ts';
import { clamp01, lerp, smooth } from './springs.ts';

const RAD = Math.PI / 180;

/**
 * 随拍倾侧的参数
 *
 * 选中项在左下与右下两端之间摆动，每两拍往返一次，双数拍到达左下端。
 * 转轴按盒子所在的视线确定，因此侧对镜头的盒子在画面上的倾侧方式相同
 *
 * - `rightward`、`leftward`：从左下到右下、从右下到左下所用的拍数。其余时间平均停留在两端，两者之和超过两拍时按比例压缩
 * - `strike`：到达端点时的冲击感，0 为减速到达，1 为加速到达
 * - `bounce`、`bounceHz`：到达端点后回弹的最大比例，以及回弹弹簧的固有频率。回弹按秒计算，不随拍速伸缩
 * - `yaw`、`roll`、`pitch`：倾侧最大时绕画面竖直方向的偏角、绕视线的转角，以及上沿朝镜头的倾角（度）
 *
 * 平面封面的两侧按拍数延迟。立体盒子按相邻位置传递实际倾角
 *
 * - `side`：相邻盒子的倾角相对选中项的比例
 * - `fade`：离选中项每远一级，倾角再乘以此值
 * - `lag`：离选中项每远一级，受牵引的时刻推迟的拍数
 * - `over`：选中项摆向另一侧时，盒子反向摆动的幅度相对受牵引时的比例
 * - `facing`：画面左侧的盒子的倾角再乘以此值。1 为两侧与选中项同向；
 *   -1 为两侧相向，选中项倾向左下时两侧都朝它倾，倾向右下时两侧都向外倾
 *
 * 幅度与过渡
 *
 * - `quiet`：最轻的段落的幅度相对最响的段落的比例
 * - `ease`：随拍倾侧与自由摆动之间过渡的时间常数（秒）
 * - `track`：平面封面跟随目标倾角的时间常数（秒），目标曲线提前相同的时间。CD 盒在起播和跳转时用它过渡
 * - `stop`：暂停后继续摆动并逐渐减速的拍数，之后回到正中
 * - `creep`：停在两端时缓慢移动的程度，0 为完全静止
 *
 * 开始播放或换曲后跟上节拍时从正中开始摆动，到下一个拍点达到完整幅度，距下一个拍点不足半拍时顺延一拍
 */
const TILT = {
  rightward: 0.5,
  leftward: 0.5,
  strike: 1,
  bounce: 0.22,
  bounceHz: 8,
  yaw: 10,
  roll: 2,
  pitch: 3,
  side: 0.35,
  fade: 0.7,
  lag: 0.12,
  over: 1,
  facing: -1,
  quiet: 0.25,
  ease: 0.6,
  track: 0.05,
  stop: 1.5,
  creep: 0,
};

/** CD 盒倾到端点后随重音减弱而回正 */
const CASE_TILT = {
  ...TILT,
  creep: 0.15,
  rightward: 0.62,
  leftward: 0.62,
  roll: 4.4,
  pitch: 3.6,
  strike: 0.8,
  bounce: 0,
};

/** 左倾时补偿中央盒的偏航和侧倾。只影响画面左侧下沉的半程，保留右倾和前俯幅度 */
const LEFT_GAIN = 0.1;

/**
 * 两侧的 CD 盒与选中的一只做同一套动作，幅度随距离减小
 *
 * - `near`、`far`：相邻一只与最远处的摆幅相对选中项的比例，中间每远一级按 `fade` 接近 `far`
 * - `lift`：相邻一只顶起的高度相对 `CASE_PUNCH.side` 的比例，更远的随摆幅减小
 * - `delay`：顶起的额外延迟（秒），各级相同
 * - `lag`、`lagStep`：相邻一只的摆动落后的拍数，以及每远一级再落后的拍数
 */
const NEIGHBORS = {
  stairs: { near: 0.5, far: 0.36, fade: 0.5, lift: 1, delay: 0, lag: 0.06, lagStep: 0.03 },
  shelf: { near: 0.44, far: 0.3, fade: 0.55, lift: 0.9, delay: 0.006, lag: 0.07, lagStep: 0.02 },
};

/** 选中项加上每侧最多五只盒子 */
const LEVELS = 6;

/** 普通拍保留的倾角比例。相隔不超过 `near` 秒的鼓点加重这一拍 */
const ACCENT = { lean: 0.68, near: 0.09 };

/**
 * CD 盒沿一段放倒的弧线摆动：两端低且靠近镜头，中间高且远离镜头，位移按 CSS 像素计
 *
 * - `drop`、`reach`：两端相对中间下沉与前移的距离
 * - `split`：向右时从弧线外侧经过、向左时从内侧经过，偏离弧线的比例。往返因此不走同一条路线
 * - `push`、`nod`：每拍前移的程度（相对力度为 1 的鼓点），以及前移到最远时上沿朝镜头的倾角（度）。
 *   有鼓点时取两者中较大的前移，鼓点的顶起不受影响
 * - `rise`、`fall`：每拍前移的起势与回落所用的拍数，在拍点上移到最远
 */
const SWEEP = { drop: 10, reach: 40, split: 0.16, push: 0.5, nod: 1.4, rise: 0.1, fall: 0.55 };

/**
 * 没有鼓点的段落收小摆幅，由自由摆动补上。时间按秒计，拍速切换时摆幅不突变
 *
 * - `rest`：没有鼓点时的摆幅相对有鼓点时的比例
 * - `ahead`：第一个鼓点之前多久开始恢复
 * - `hold`、`fade`：最后一个鼓点之后摆幅保持多久，再过多久收到最小
 * - `from`、`to`：顶起程度由 `from` 到 `to` 时，摆幅由最小升到完整
 */
const CALM = { rest: 0.3, ahead: 0.5, hold: 1.2, fade: 1, from: 0.08, to: 0.4 };

/**
 * 快歌收小 CD 盒的摆幅，仍然每拍一摆。摆动拍速由 `from` 升到 `to` 时，摆幅由完整降到 `share`。
 * 拍速切换时按时间常数 `ease`（秒）过渡
 */
const HASTE = { from: 135, to: 165, share: 0.8, ease: 0.5 };

/** 从一端摆到另一端的过程中，时间比例 `u` 对应的行程比例 */
const crossing = (u: number, strike: number): number =>
  lerp((1 - Math.cos(Math.PI * u)) / 2, 1 - Math.cos((Math.PI / 2) * u), strike);

/** 到达端点后回弹的阻尼比 */
const BOUNCE_DAMPING = 0.5;

/** 到达端点 `age` 秒后的回弹程度：1 为回弹最大处，负值表示越过端点 */
function bounceAt(age: number, hz: number): number {
  const omega = 2 * Math.PI * hz;
  const decay = omega * BOUNCE_DAMPING;
  const ring = omega * Math.sqrt(1 - BOUNCE_DAMPING ** 2);
  if (age < 0 || age * decay > 6) return 0;
  const peak = Math.atan2(ring, decay) / ring;
  return (
    (Math.exp(-decay * age) * Math.sin(ring * age)) /
    (Math.exp(-decay * peak) * Math.sin(ring * peak))
  );
}

/** 第 `x` 拍的倾角：1 为左下端，-1 为右下端。`beat` 是每拍的秒数，用于换算回弹时间 */
function leanAt(x: number, beat: number, tilt: typeof TILT): number {
  const total = tilt.rightward + tilt.leftward;
  const scale = total > 2 ? 2 / total : 1;
  const rightward = Math.max(tilt.rightward * scale, 1e-6);
  const leftward = Math.max(tilt.leftward * scale, 1e-6);
  const stay = (2 - rightward - leftward) / 2;
  const at = x - 2 * Math.floor(x / 2);
  let lean: number;
  if (at < stay) lean = 1;
  else if (at < stay + rightward) lean = 1 - 2 * crossing((at - stay) / rightward, tilt.strike);
  else if (at < 2 - leftward) lean = -1;
  else lean = 2 * crossing((at - 2 + leftward) / leftward, tilt.strike) - 1;
  lean = lerp(lean, Math.cos(Math.PI * at), tilt.creep);
  if (tilt.bounce <= 0) return lean;
  // 距最近一次到达两端的拍数。双数拍到达左下端，再过 `stay + rightward` 拍到达右下端
  const sinceLeft = at;
  const sinceRight = (((at - stay - rightward) % 2) + 2) % 2;
  const side = sinceLeft <= sinceRight ? 1 : -1;
  const age = Math.min(sinceLeft, sinceRight) * beat;
  return lean - side * tilt.bounce * bounceAt(age, tilt.bounceHz);
}

/**
 * 平面封面的弹簧受冲击约 33 毫秒后达到最高，回落时下沉最高处的一成多
 *
 * - `height`：力度为 1 的鼓点顶起的高度（CSS 像素）。相隔很近的鼓点相互叠加
 * - `side`：左右相邻的盒子顶起的高度相对选中项的比例，再向外一级之内降为 0
 * - `hz`、`damping`：弹簧的固有频率与阻尼比
 * - `span`：单个鼓点的作用时长（秒）
 */
const PUNCH = { height: 8, side: 1, hz: 5.7, damping: 0.55, span: 0.3 };

/**
 * CD 盒的位移按 CSS 像素计，时间按秒计。顶起略微提前，让最高点紧接倾侧的端点。
 * 相邻盒子的最高点在阶梯上晚约 31 毫秒，在书架上晚约 37 毫秒
 */
const CASE_PUNCH = {
  height: 15,
  lead: 0.024,
  peak: 0.041,
  side: 0.48,
  delay: 0.012,
  rate: 0.68,
  push: 18,
  slide: 10,
};
const DECAY = 2 * Math.PI * PUNCH.hz * PUNCH.damping;
const RING = 2 * Math.PI * PUNCH.hz * Math.sqrt(1 - PUNCH.damping ** 2);
const impulse = (age: number): number => Math.exp(-DECAY * age) * Math.sin(RING * age);
const PEAK = impulse(Math.atan2(RING, DECAY) / RING);

/** 鼓点经过 `age` 秒时的顶起程度：1 为最高，负值表示落回时的下沉 */
function punchAt(age: number): number {
  return age < 0 || age >= PUNCH.span ? 0 : impulse(age) / PEAK;
}

/** 临界阻尼的单次冲击。回落时不越过原位，末段平滑收至零 */
function caseLiftAt(age: number): number {
  if (age <= 0 || age >= PUNCH.span) return 0;
  const t = age / CASE_PUNCH.peak;
  return t * Math.exp(1 - t) * (1 - smooth(0.2, PUNCH.span, age));
}

/** 连续鼓点的削弱：间隔短于 `from` 秒时削去与前一下共有力度的 `share`，长于 `to` 秒时不削 */
const CROWD = { from: 0.12, to: 0.48, share: 0.8 };

/**
 * 各鼓点把 CD 盒顶起的程度，按次序递推。只削弱与前一下实际顶起程度共有的部分，
 * 保留弱鼓之后的重音，已被削弱的轻击也不再压低下一下
 */
function caseLifts({ times, strengths, accents }: NonNullable<BeatFeed['drums']>): Float32Array {
  const heights = new Float32Array(times.length);
  for (let i = 0; i < times.length; i += 1) {
    const force = strengths[i] ?? 0;
    const gap = (times[i] ?? 0) - (times[i - 1] ?? -Infinity);
    const shared = Math.min(force, heights[i - 1] ?? 0);
    const damped = force - shared * CROWD.share * (1 - smooth(CROWD.from, CROWD.to, gap));
    heights[i] = Math.max(damped, accents?.[i] ?? 0);
  }
  return heights;
}

/**
 * 鼓点时钟的校准参数。时钟随实际时间前进，以时间常数 `pull` 秒向播放位置靠拢，相差超过 `jump` 秒时（如调整进度、换曲）直接对齐。
 * 播放位置每次校准会前后相差几十毫秒，直接使用会使同一个鼓点重复顶起。跳转后用 `settle` 秒过渡到新的倾角
 */
const SYNC = { pull: 0.3, jump: 0.25, settle: 0.2 };

/** 不晚于 `end` 秒的最后一个鼓点下标，首个鼓点之前为 −1 */
function lastHit(times: ArrayLike<number>, end: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((times[middle] ?? 0) <= end) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** 按拍点 `at` 前后最强的鼓点计算重音。`phase` 是相对拍点的拍数，拍前为负 */
function accentOf(drums: NonNullable<BeatFeed['drums']>, at: number, phase: number): number {
  const weight = smooth(-0.22, 0, phase) * (1 - smooth(0, 0.4, phase));
  if (weight === 0) return 0;
  const { times, strengths } = drums;
  let best = 0;
  for (let i = lastHit(times, at + ACCENT.near); i >= 0; i -= 1) {
    const gap = at - (times[i] ?? 0);
    if (gap > ACCENT.near) break;
    const near = 1 - smooth(0.04, ACCENT.near, Math.abs(gap));
    best = Math.max(best, (strengths[i] ?? 0) * near);
  }
  return best * weight;
}

/** 鼓点时钟在 `at` 秒时各鼓点叠加的顶起程度，只计入 `until` 秒以前的鼓点 */
function punchOf(drums: NonNullable<BeatFeed['drums']>, at: number, until: number): number {
  const { times, strengths } = drums;
  let sum = 0;
  for (let index = lastHit(times, Math.min(at, until)); index >= 0; index -= 1) {
    const age = at - (times[index] ?? 0);
    if (age >= PUNCH.span) break;
    sum += (strengths[index] ?? 0) * punchAt(age);
  }
  return sum;
}

/** 第 `x` 拍的前移程度：拍点上为 1，两拍之间回到 0 */
function beatPush(x: number): number {
  const phase = x - Math.floor(x);
  if (phase > 1 - SWEEP.rise) return smooth(1 - SWEEP.rise, 1, phase);
  return phase < SWEEP.fall ? (1 - phase / SWEEP.fall) ** 2 : 0;
}

/** CD 盒在倾侧之外的位移与前俯。`bow` 为 0 时在弧线中间，为 1 时在两端 */
export interface Sweep {
  bow: number;
  /** 前移的程度，相对力度为 1 的鼓点。选中项只计每拍前移超出鼓点前移的部分 */
  push: number;
}

export interface Groove {
  /** 当前曲目的节拍数据。为 null 时各盒子自由摆动 */
  setTempo(next: BeatFeed | null): void;
  /** 一帧的开始。`playing` 表示是否正在播放，`clock` 是动作编排累计的秒数 */
  step(dt: number, playing: boolean, clock: number, flat: boolean, arrangement?: Arrangement): void;
  /** 随拍倾侧的程度：跟上节拍后从 0 过渡到 1，无法跟踪节拍时过渡回 0 */
  readonly linked: number;
  /** 随拍倾侧取代自由摆动的程度。CD 盒在没有鼓点的段落里降到 0 */
  readonly leading: number;
  /** 距选中项 `d` 级（含小数）的 CD 盒沿弧线的位移，平面封面恒为 0。返回的对象在下次调用时改写 */
  sweep(d: number): Readonly<Sweep>;
  /** 是否正在倾侧或逐渐停止，此时需要逐帧绘制 */
  readonly active: boolean;
  /** 距选中项 `d` 级（含小数）的顶起高度（CSS 像素）。平面封面回落时可短暂为负 */
  rise(d: number): number;
  /**
   * 距选中项 `d` 级的盒子在本帧的倾角：1 为向左下倾到最大，-1 为向右下。`d` 含小数，排在选中项之后的为正。
   * `lean` 是上一帧的倾角，`stand` 是盒子处于选中位置的程度，`mirrored` 表示排在后面的盒子位于画面左侧
   */
  follow(lean: number, d: number, stand: number, mirrored: boolean, dt: number): number;
}

export function createGroove(): Groove {
  let tempo: BeatFeed | null = null;
  let linked = 0;
  let tilt = TILT;
  let accent = 0;
  let settling = 0;
  let center = 0;
  // 本帧的拍数、由段落响度与重音决定的幅度，以及由起停决定的幅度
  let swingAt: number | null = null;
  let strength = 0;
  let envelope = 0;
  // 鼓点时钟（尚未对齐时为 null）、计入鼓点的截止时刻（播放中为 Infinity），以及选中项当前的顶起程度
  let heard: number | null = null;
  let until = Infinity;
  let punch = 0;
  let sidePunch = 0;
  let lifts: { drums: NonNullable<BeatFeed['drums']>; heights: Float32Array } | null = null;
  let drive = 1;
  let reach = 1;
  let neighbors = NEIGHBORS.stairs;
  // 各级 CD 盒的动作，第 0 级是选中项。滚动时在相邻两级之间插值，与队列编号无关
  const leans = new Float64Array(LEVELS);
  const bows = new Float64Array(LEVELS);
  const pushes = new Float64Array(LEVELS);
  const swept: Sweep = { bow: 0, push: 0 };
  // 每拍的秒数，用于将回弹的拍数换算为秒
  let beatSeconds = 0.5;
  // 开始摆动时的拍数（尚未开始时为 null），以及暂停时的拍数、时刻、每秒拍数与幅度
  let playing = false;
  let starting = true;
  let rampFrom: number | null = null;
  let stopAt: { beat: number; time: number; rate: number; from: number } | null = null;

  function heightsOf(drums: NonNullable<BeatFeed['drums']>): Float32Array {
    if (lifts?.drums !== drums) lifts = { drums, heights: caseLifts(drums) };
    return lifts.heights;
  }

  /** 前后一两秒内有没有像样的鼓点，0 为没有。鼓点数据缺失时按有鼓点处理 */
  function drumDrive(drums: BeatFeed['drums'], at: number): number {
    if (!drums) return 1;
    const heights = heightsOf(drums);
    let best = 0;
    for (let i = lastHit(drums.times, at + CALM.ahead); i >= 0; i -= 1) {
      const age = at - (drums.times[i] ?? 0);
      if (age >= CALM.hold + CALM.fade) break;
      const near =
        age < 0
          ? 1 - smooth(0, CALM.ahead, -age)
          : 1 - smooth(CALM.hold, CALM.hold + CALM.fade, age);
      best = Math.max(best, heights[i] * near);
    }
    return smooth(CALM.from, CALM.to, best);
  }

  /** 第 `level` 级（不小于 1）的摆幅相对选中项的比例 */
  const shareAt = (level: number): number =>
    lerp(neighbors.far, neighbors.near, neighbors.fade ** (level - 1));

  /** 更新各级 CD 盒的倾角、弧线位置与前移。`amount` 是不计重音与拍速的摆幅。弧线与前移在跳转后平滑过渡 */
  function poseCases(blend: number, amount: number) {
    for (let level = 0; level < LEVELS; level += 1) {
      let lean = 0;
      let bow = 0;
      let push = 0;
      if (swingAt !== null) {
        const share = level === 0 ? 1 : shareAt(level);
        const at = swingAt - (level === 0 ? 0 : neighbors.lag + neighbors.lagStep * (level - 1));
        const swing = leanAt(at, beatSeconds, tilt);
        const right = at - 2 * Math.floor(at / 2) < 1 ? 1 : -1;
        const size = strength * envelope * share;
        lean = swing * size;
        bow = (swing * swing - SWEEP.split * right * (1 - swing * swing)) * size;
        const beat = SWEEP.push * beatPush(at) * amount * envelope;
        // 选中项随鼓点的前移由 `bendBox` 计入
        push = level === 0 ? Math.max(0, beat - punch) : Math.max(beat, sidePunch) * share;
      }
      leans[level] = lean;
      bows[level] += (bow - bows[level]) * blend;
      pushes[level] += (push - pushes[level]) * blend;
    }
  }

  /** 按含小数的级数 `a` 在相邻两级之间插值 */
  function between(values: Float64Array, a: number): number {
    const i = Math.min(LEVELS - 1, Math.floor(a));
    const next = Math.min(LEVELS - 1, i + 1);
    return lerp(values[i] ?? 0, values[next] ?? 0, smooth(0, 1, a - i));
  }

  /** 连续鼓点只取当前最高的位移，避免回落途中反复叠加 */
  function liftCases(drums: NonNullable<BeatFeed['drums']>, at: number, end: number) {
    const { times } = drums;
    const heights = heightsOf(drums);
    for (let i = lastHit(times, Math.min(at, end)); i >= 0; i -= 1) {
      const age = at - (times[i] ?? 0);
      const sideAge = (age - CASE_PUNCH.delay - neighbors.delay) * CASE_PUNCH.rate;
      if (sideAge >= PUNCH.span) break;
      punch = Math.max(punch, heights[i] * caseLiftAt(age));
      sidePunch = Math.max(sidePunch, heights[i] * caseLiftAt(sideAge));
    }
  }

  return {
    setTempo(next) {
      tempo = next;
      starting = true;
      rampFrom = null;
      heard = null;
      accent = 0;
      settling = 1;
    },
    step(dt, nextPlaying, clock, flat, arrangement = 'stairs') {
      tilt = flat ? TILT : CASE_TILT;
      neighbors = NEIGHBORS[arrangement];
      settling = Math.max(0, settling - dt / SYNC.settle);
      // 双数拍倾向左下，单数拍倾向右下
      const beat = tempo?.count() ?? null;
      if (tempo && tempo.bpm > 0) beatSeconds = 60 / tempo.bpm;
      if (nextPlaying !== playing) {
        playing = nextPlaying;
        starting = true;
        rampFrom = null;
        stopAt =
          !playing && swingAt !== null && tempo
            ? { beat: swingAt, time: clock, rate: tempo.bpm / 60, from: envelope }
            : null;
        // 开始播放时与播放位置对齐。暂停后不再计入新的鼓点，已开始的顶起随实际时间完成
        if (playing) heard = null;
        else until = heard ?? Infinity;
      }
      swingAt = null;
      if (tempo && beat !== null) {
        strength = lerp(tilt.quiet, 1, tempo.energy());
        if (playing) {
          swingAt = flat ? beat + (TILT.track * tempo.bpm) / 60 : beat;
          envelope = 1;
          if (starting) {
            rampFrom ??= beat;
            const into = rampFrom - Math.floor(rampFrom);
            const first = Math.floor(rampFrom) + (into > 0.5 ? 2 : 1);
            envelope = smooth(rampFrom, first, beat);
            if (envelope >= 1 || beat < rampFrom) {
              starting = false;
              rampFrom = null;
              envelope = 1;
            }
          }
        } else if (stopAt) {
          // 逐渐减速：拍速从原速线性降低到一半
          const run = (clock - stopAt.time) * stopAt.rate;
          const done = clamp01(run / TILT.stop);
          swingAt = stopAt.beat + run - (run * done) / 4;
          envelope = stopAt.from * (1 - smooth(0, 1, done));
          if (done >= 1) stopAt = null;
        } else envelope = 0;
      }
      punch = 0;
      sidePunch = 0;
      const drums = tempo?.drums;
      if (!tempo || (flat && !drums)) heard = null;
      else {
        if (playing) {
          const at = tempo.seconds();
          until = Infinity;
          if (heard === null || Math.abs(at - heard) > SYNC.jump) {
            heard = at;
            settling = 1;
          } else heard += dt + (at - heard - dt) * (1 - Math.exp(-dt / SYNC.pull));
          if (!flat && swingAt !== null) {
            // 让倾侧和顶起共用校准后的时钟，避免播放位置修正时两者错开
            swingAt += (heard - at) / beatSeconds;
            const phase = swingAt - Math.round(swingAt);
            accent = drums ? accentOf(drums, heard - phase * beatSeconds, phase) : 0;
          }
        } else if (heard !== null) {
          heard += dt;
          accent *= Math.exp(-dt / 0.1);
        }
        if (heard !== null && drums) {
          if (flat) punch = punchOf(drums, heard, until);
          else liftCases(drums, heard + CASE_PUNCH.lead, until + CASE_PUNCH.lead);
        }
      }
      const driven = flat || heard === null ? 1 : drumDrive(tempo?.drums ?? null, heard);
      // 换曲与跳转后平滑过渡，其余时候直接取值，第一个鼓点落下时摆幅已经恢复
      const track = swingAt === null ? TILT.track : TILT.track * settling;
      const blend = track > 0 ? 1 - Math.exp(-dt / track) : 1;
      drive += (driven - drive) * blend;
      if (!flat) strength = Math.min(strength, lerp(CALM.rest, 1, drive));
      const amount = strength;
      const hurried = lerp(1, HASTE.share, smooth(HASTE.from, HASTE.to, tempo?.bpm ?? 0));
      reach += (hurried - reach) * (1 - Math.exp(-dt / HASTE.ease));
      if (!flat && swingAt !== null) strength *= lerp(ACCENT.lean, 1, accent) * reach;
      center = swingAt === null ? 0 : leanAt(swingAt, beatSeconds, tilt);
      if (flat) {
        bows.fill(0);
        pushes.fill(0);
      } else poseCases(blend, amount);
      linked += ((beat === null ? 0 : 1) - linked) * (1 - Math.exp(-dt / TILT.ease));
    },
    get linked() {
      return linked;
    },
    get leading() {
      return linked * drive;
    },
    sweep(d) {
      const a = Math.abs(d);
      swept.bow = between(bows, a);
      swept.push = between(pushes, a);
      return swept;
    },
    get active() {
      return linked > 1e-3 && envelope > 1e-3;
    },
    rise(d) {
      const a = Math.abs(d);
      if (tilt === CASE_TILT) {
        const fade = shareAt(Math.max(1, a)) / neighbors.near;
        const side = sidePunch * CASE_PUNCH.side * neighbors.lift * fade;
        return CASE_PUNCH.height * lerp(punch, side, smooth(0, 1, a));
      }
      const share = a <= 1 ? lerp(1, PUNCH.side, a) : Math.max(0, PUNCH.side * (2 - a));
      return PUNCH.height * punch * share;
    },
    follow(lean, d, stand, mirrored, dt) {
      let to = 0;
      if (swingAt !== null) {
        const a = Math.abs(d);
        const right = Math.sign(d) * (mirrored ? -1 : 1);
        const direction = right < 0 ? tilt.facing : 1;
        if (tilt === CASE_TILT) {
          to = lerp(leans[0] ?? 0, between(leans, Math.max(1, a)) * direction, 1 - stand);
        } else {
          const swing = leanAt(swingAt - tilt.lag * a, beatSeconds, tilt);
          const share = (swing * right > 0 ? 1 : tilt.over) * direction;
          const pulled = swing * Math.abs(swing) * share * tilt.fade ** Math.max(0, a - 1);
          to = (stand * center + (1 - stand) * tilt.side * pulled) * strength * envelope;
        }
      }
      const track = tilt === TILT || swingAt === null ? TILT.track : TILT.track * settling;
      return track > 0 ? lean + (to - lean) * (1 - Math.exp(-dt / track)) : to;
    },
  };
}

/** 沿放倒的弧线移动 CD 盒，并随每拍的前移前俯。`share` 是动作的程度，在倾侧之后调用 */
export function sweepBox(group: Object3D, { bow, push }: Readonly<Sweep>, share: number): void {
  if (share === 0 || (bow === 0 && push === 0)) return;
  sight.copy(LENS).sub(group.position).normalize();
  upright.copy(UP).addScaledVector(sight, -sight.y).normalize();
  across.crossVectors(upright, sight);
  const nod = (SWEEP.nod * push) / SWEEP.push;
  group.quaternion.premultiply(bend.setFromAxisAngle(across, nod * RAD * share));
  group.position.addScaledVector(sight, (SWEEP.reach * bow + CASE_PUNCH.push * push) * share);
  group.position.y -= SWEEP.drop * bow * share;
}

// 计算视线转轴用的临时变量。镜头位于画面正中前方 DISTANCE 处
const LENS = new Vector3(0, 0, DISTANCE);
const UP = new Vector3(0, 1, 0);
const sight = new Vector3();
const upright = new Vector3();
const across = new Vector3();
const bend = new Quaternion();

/**
 * 绕视线倾侧，向上移动 `rise` 像素。CD 盒随倾侧横移，选中项还沿视线前移，避免两侧的盒子随透视向外散开
 */
export function bendBox(
  group: Object3D,
  tilt: number,
  rise: number,
  flat: boolean,
  stand: number,
): void {
  if (tilt === 0 && rise === 0) return;
  const angles = flat ? TILT : CASE_TILT;
  const lean = flat ? tilt : tilt * (1 + LEFT_GAIN * stand * smooth(0, 0.5, tilt));
  sight.copy(LENS).sub(group.position).normalize();
  upright.copy(UP).addScaledVector(sight, -sight.y).normalize();
  across.crossVectors(upright, sight);
  group.quaternion
    .premultiply(bend.setFromAxisAngle(sight, angles.roll * RAD * lean))
    .premultiply(bend.setFromAxisAngle(across, angles.pitch * RAD * tilt * tilt))
    .premultiply(bend.setFromAxisAngle(upright, -angles.yaw * RAD * lean));
  if (!flat) {
    group.position.addScaledVector(across, -CASE_PUNCH.slide * lean);
    group.position.addScaledVector(sight, (CASE_PUNCH.push * rise * stand) / CASE_PUNCH.height);
  }
  group.position.y += rise;
}
