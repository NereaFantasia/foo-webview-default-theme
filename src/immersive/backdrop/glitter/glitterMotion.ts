import type { BeatFeed } from '../../scene/beatFeed.ts';

/** 每秒的基准速度：布面起伏与漩涡流动按秒计，亮片自转按弧度计，镜头绕行按度计 */
const SPEED = { flow: 0.15, stream: 0.15, spin: 0.07, orbit: 0.9 };
/** 换曲后的加速：`rise` 秒升到最高，约 `life` 秒后结束；`flow`、`spin` 分别是液体流动与亮片自转在最高时相对基准速度的增量倍数 */
const STIR = { rise: 0.4, life: 2.6, flow: 3, spin: 5 };
/** `ease` 是段落响度的平滑时间常数（秒），`soft` 是最轻段落的能量相对最响段落的比例 */
const LEVEL = { ease: 1.2, soft: 0.12 };
/**
 * 鼓点转为流动能量的参数，时间单位为秒。鼓点强度按 `hold` 衰减，取平方后乘 `gain`，再经饱和曲线限制在 1 以内；
 * `even` 用于消除逐拍的波动，`gather`、`calm` 是能量上升与下降的时间常数
 */
const POWER = { hold: 0.35, gain: 5, even: 0.8, gather: 1.1, calm: 3 };
/** 缺少鼓点数据时的取值：`low` 是实时低频折算为鼓点强度的比例，`idle` 是能量下限，使液体保持缓慢流动 */
const PLAIN = { low: 0.6, idle: 0.15 };
/** 大漩涡的能量跟随小漩涡的时间常数，秒 */
const WIDEN = 1.8;
/** 流速倍率：`rest` 对应能量为 0，`full` 是能量为 1 时的增量。布面起伏的增量较小，画面运动以漩涡为主 */
const DRIVE = { rest: 0.5, full: 3.2, cloth: { rest: 0.7, full: 0.8 } };
/**
 * 逐拍翻转，时间单位为秒。翻转比拍点提前 `lead` 开始，角速度以时间常数 `attack` 上升。
 * 距拍点 `near` 以内的鼓点决定这一拍的强度，没有鼓点时强度为 `bare`；`soft` 是最轻段落的强度相对最响段落的比例。
 * 无法确定拍点的曲目改用鼓点，忽略强度低于 `least` 或距上一次不足 `gap` 的鼓点
 */
const BEAT = {
  lead: 0.045,
  attack: 0.02,
  near: 0.07,
  bare: 0.3,
  soft: 0.4,
  least: 0.35,
  gap: 0.35,
};
/** 播放位置后退超过 `back` 秒或前进超过 `ahead` 秒时视为跳转，忽略途经的鼓点 */
const JUMP = { back: 0.1, ahead: 0.5 };

export interface GlitterMotionInput {
  /** 当前曲目的拍点与鼓点；没有数据或关闭随音乐律动时为 `null` */
  readonly feed: BeatFeed | null;
  /** 实时低频强度，0 到 1；关闭随音乐律动或未播放时为 0 */
  readonly low: number;
  /** 流速倍率，1 为原速；暂停时由适配层降低 */
  readonly rate: number;
  /** 随音乐律动的强度倍率，1 为默认强度 */
  readonly strength: number;
  /** 强度为 1 的一拍使亮片翻转的角度，度 */
  readonly turnPerBeat: number;
  /** 翻转角速度衰减的时间常数，秒 */
  readonly turnDecay: number;
}

/**
 * 「流动亮片」的运动状态。各项累计值只增不减，音乐与换封面只改变它们的增长速度
 */
export interface GlitterMotion {
  /** 布面起伏的累计时间，秒 */
  readonly flow: number;
  /** 漩涡流动的累计时间，秒。颜料、亮片的移动与漩涡的生灭都以它为准 */
  readonly stream: number;
  /** 亮片自转的累计角度，弧度 */
  readonly spin: number;
  /** 亮片逐拍翻转的累计角度，弧度 */
  readonly turn: number;
  /** 镜头绕行的累计角度，弧度 */
  readonly orbit: number;
  /** 小漩涡与大漩涡当前的能量，0 到 1 */
  readonly small: number;
  readonly wide: number;
  /** 推进 `dt` 秒 */
  step(dt: number, input: GlitterMotionInput): void;
  /** 换曲后短时加速 */
  stir(): void;
}

const ease = (dt: number, time: number): number => 1 - Math.exp(-dt / time);

/** 起始位置随机，每次创建时花纹不同 */
export function createGlitterMotion(random: () => number = Math.random): GlitterMotion {
  let flow = random() * 3000;
  let stream = random() * 1000;
  let spin = random() * 100;
  let orbit = random() * 2 * Math.PI;
  let turn = 0;
  let clock = 0;
  let stirredAt = -Infinity;
  let level = 0.5;
  let kick = 0;
  let push = 0;
  let small = PLAIN.idle;
  let wide = PLAIN.idle;
  /** 尚未开始的翻转强度，与已开始但尚未完成的部分 */
  let pending = 0;
  let turning = 0;
  let struckAt = -Infinity;
  /** 上一次读取的数据、播放位置与拍数 */
  let heardFrom: BeatFeed | null = null;
  let heard = 0;
  let beats = 0;

  function stirring(): number {
    const since = clock - stirredAt;
    if (since < STIR.rise) return 0.5 - 0.5 * Math.cos((Math.PI * since) / STIR.rise);
    // 按临界阻尼回落，`life` 秒后约剩一成
    const x = (since - STIR.rise) / (STIR.life / 3.9);
    return x > 20 ? 0 : (1 + x) * Math.exp(-x);
  }

  /** `from`（不含）到 `to`（含）秒之间最强的鼓点，没有时为 0 */
  function strongest({ drums }: BeatFeed, from: number, to: number): number {
    let found = 0;
    if (!drums) return found;
    for (let index = 0; index < drums.times.length; index += 1) {
      const at = drums.times[index] ?? 0;
      if (at > to) break;
      if (at > from) found = Math.max(found, drums.strengths[index] ?? 0);
    }
    return found;
  }

  /** 这一帧开始的翻转强度，没有时为 0 */
  function struck(feed: BeatFeed, since: number, now: number, jumped: boolean): number {
    const position = feed.count();
    if (position === null || !(feed.bpm > 0)) {
      const drum = jumped ? 0 : strongest(feed, since + BEAT.lead, now + BEAT.lead);
      return drum < BEAT.least || clock - struckAt < BEAT.gap ? 0 : drum;
    }
    const beatsPerSecond = feed.bpm / 60;
    const beat = Math.floor(position + BEAT.lead * beatsPerSecond);
    const landed = !jumped && beat > beats;
    beats = jumped ? beat : Math.max(beats, beat);
    if (!landed) return 0;
    // 低帧率时一帧可能跨过整个提前量。以触发的拍点为中心找鼓点，避免把强拍当成弱拍
    const at = now + (beat - position) / beatsPerSecond;
    return BEAT.bare + (1 - BEAT.bare) * strongest(feed, at - BEAT.near, at + BEAT.near);
  }

  /** 读取上一帧至今的鼓点与拍点 */
  function listen(feed: BeatFeed): void {
    const now = feed.seconds();
    const since = heard;
    const jumped = feed !== heardFrom || now < since - JUMP.back || now > since + JUMP.ahead;
    heard = now;
    heardFrom = feed;
    if (!jumped) kick = Math.max(kick, strongest(feed, since, now));
    const force = struck(feed, since, now, jumped);
    if (force === 0) return;
    struckAt = clock;
    pending += force * (BEAT.soft + (1 - BEAT.soft) * level);
  }

  return {
    get flow() {
      return flow;
    },
    get stream() {
      return stream;
    },
    get spin() {
      return spin;
    },
    get turn() {
      return turn;
    },
    get orbit() {
      return orbit;
    },
    get small() {
      return small;
    },
    get wide() {
      return wide;
    },
    step(dt, { feed, low, rate, strength, turnPerBeat, turnDecay }) {
      clock += dt;
      level += ((feed ? feed.energy() : 0.5) - level) * ease(dt, LEVEL.ease);
      kick *= Math.exp(-dt / POWER.hold);
      if (feed) listen(feed);
      else heardFrom = null;

      // 实时低频按最近几秒归一化，安静段落中同样有起伏，因此有鼓点数据时不使用
      const known = Boolean(feed?.drums);
      const force = (known ? kick : low * PLAIN.low) * strength;
      const loud = LEVEL.soft + (1 - LEVEL.soft) * level ** 1.5;
      push += (force * force * loud - push) * ease(dt, POWER.even);
      const goal = Math.max(known ? 0 : PLAIN.idle, 1 - Math.exp(-POWER.gain * push));
      small += (goal - small) * ease(dt, goal > small ? POWER.gather : POWER.calm);
      wide += (small - wide) * ease(dt, WIDEN);

      const started = pending * ease(dt, BEAT.attack);
      pending -= started;
      turning += started;
      // 角度增量等于衰减量，一拍的总角度因此不受衰减时长与帧率影响
      const spent = turning * ease(dt, turnDecay);
      turning -= spent;
      turn += (spent * turnPerBeat * strength * Math.PI) / 180;

      // 换曲的加速与流速倍率相加，暂停时换曲仍有加速。流动的各项乘同一倍率，液体沿原有路线加快，方向不变
      const stir = stirring();
      const pace = rate + STIR.flow * stir;
      const { cloth } = DRIVE;
      flow += dt * SPEED.flow * pace * (cloth.rest + cloth.full * wide);
      stream += dt * SPEED.stream * pace * (DRIVE.rest + DRIVE.full * small);
      spin += dt * SPEED.spin * (rate + STIR.spin * stir);
      orbit += (dt * SPEED.orbit * Math.PI * pace) / 180;
    },
    stir() {
      // 上一次加速尚未结束时，从当前的程度继续上升，流速不会突然下降
      stirredAt = clock - (STIR.rise * Math.acos(1 - 2 * stirring())) / Math.PI;
    },
  };
}
