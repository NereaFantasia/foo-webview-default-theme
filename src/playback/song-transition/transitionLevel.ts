import type { Channels } from './transitionMix.ts';

/** 估整首响度时抽这么多小段，每段这么长，秒 */
const SPOTS = 8;
const SPOT_S = 4;
/** 比平均轻这么多的段落不计，dB */
const GATE_DB = 10;
/** 两首的响度差在这个范围内时不调，dB */
const CLOSE_DB = 1;
/** 下一首最多调低、调高这么多，上一首最多压低这么多，dB */
const MOST_CUT_DB = 10;
const MOST_LIFT_DB = 6;
/** 下一首每秒恢复这么多，慢到听不出音量在变，dB */
const SETTLE_DB_PER_S = 0.5;

const gainOf = (db: number) => 10 ** (db / 20);

/** 估整首响度要取的几段，在曲内均匀分布，秒 */
export const levelSpots = (duration: number): { start: number; end: number }[] =>
  Array.from({ length: SPOTS }, (_, at) => {
    const start = Math.max(0, (duration * (at + 1)) / (SPOTS + 1) - SPOT_S / 2);
    return { start, end: start + SPOT_S };
  });

/** 每秒一个的功率，各声道相加 */
export function secondsOf(channels: Channels, rate: number): number[] {
  const size = Math.round(rate);
  return Array.from({ length: Math.floor((channels[0]?.length ?? 0) / size) }, (_, at) => {
    let sum = 0;
    for (const samples of channels)
      for (let i = at * size; i < (at + 1) * size; i += 1) sum += (samples[i] ?? 0) ** 2;
    return sum / size;
  });
}

/** 由各秒的功率估出的响度，dB，只用来比较两首。没有声音时为 null */
export function levelOf(powers: readonly number[]): number | null {
  const mean = (list: readonly number[]) => list.reduce((sum, x) => sum + x, 0) / list.length;
  const gate = mean(powers) * 10 ** (-GATE_DB / 10);
  const heard = powers.filter((power) => power > gate);
  return heard.length > 0 ? 10 * Math.log10(mean(heard)) : null;
}

/** 过渡里两首各调多少，dB */
export interface Balance {
  /** 上一首从原来的音量起，到它那一段结束时变到这么多 */
  readonly leaving: number;
  /** 下一首以这个增益进来，过渡结束后再慢慢回到原来的音量 */
  readonly entering: number;
  /** 下一首用多久回到原来的音量，秒 */
  readonly settling: number;
}

/** 下一首要调多少才与上一首一样响，dB。相差很小或有一首量不出时为 0 */
export function gapOf(from: number | null, to: number | null): number {
  const gap = from === null || to === null ? 0 : from - to;
  return Math.abs(gap) < CLOSE_DB ? 0 : Math.min(MOST_LIFT_DB, Math.max(-MOST_CUT_DB, gap));
}

/** 响度差 `gap` 要用多久恢复，秒。`room` 是下一首在过渡之后还剩多久 */
export const settleTime = (gap: number, room: number): number =>
  Math.max(0, Math.min(Math.abs(gap) / SETTLE_DB_PER_S, room));

/** 下一首响就调低它；下一首轻就先调高，到它的峰值 `peak` 顶到满刻度为止，不够的由上一首渐渐压低 */
export function balanceOf(gap: number, peak: number, room: number): Balance {
  const headroom = Math.max(0, -20 * Math.log10(Math.max(peak, 1e-6)));
  const entering = Math.min(gap, headroom);
  return { leaving: entering - gap, entering, settling: settleTime(entering, room) };
}

/** 从第 `start` 帧起的 `frames` 帧里，增益由 `from` 变到 `to`，按 dB 匀速变化，改写原数组 */
export function glide(
  channels: Channels,
  from: number,
  to: number,
  start = 0,
  frames = (channels[0]?.length ?? 0) - start,
): void {
  if (from === 0 && to === 0) return;
  const step = gainOf((to - from) / Math.max(1, frames));
  for (const samples of channels) {
    let gain = gainOf(from);
    for (let i = start; i < Math.min(samples.length, start + frames); i += 1) {
      samples[i] = (samples[i] ?? 0) * gain;
      gain *= step;
    }
  }
}
