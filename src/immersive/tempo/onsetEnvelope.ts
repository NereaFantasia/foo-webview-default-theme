import type { BandSignals } from '../waveform/waveformBands.ts';

/**
 * 节拍跟踪用的起音强度曲线：低 / 中 / 高三段各按帧求能量、换成分贝，逐帧的正向增量加权相加
 * 分频复用整轨分频的四条链（`renderBands`）里的前三条；A 计权那条是全频的另一种加权，与三段重复
 * 分三段再加，是为了让鼓的起音不被持续的低频淹掉：同一帧里贝斯持续、军鼓一响，全频能量几乎不变，
 * 中频那一段却跳得很明显
 *
 * 帧长 `ONSET_HOP` 个样本（按 `energies.sampleRate` 算），帧按曲目时间对齐：第 n 帧从曲目的
 * n · ONSET_HOP / sampleRate 秒起。整首分段送进来，各段只写自己负责的那几帧
 */
export const ONSET_HOP = 256;
/** 能量的下限，−80 dB：静音里的数值噪声不产生起音 */
export const ENERGY_FLOOR = 1e-8;
/** 高频段的起音多是镲片与齿音，节拍感弱，权重减半 */
const BAND_WEIGHTS = { low: 1, mid: 1, high: 0.5 } as const;
/** 减去的滑动均值取约半秒：去掉慢变的整体响度，只留起音的尖峰 */
const MEAN_WINDOW_SECONDS = 0.5;

export const BANDS = ['low', 'mid', 'high'] as const;

export interface BandEnergies {
  sampleRate: number;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
}

export function framesPerSecond(sampleRate: number): number {
  return sampleRate / ONSET_HOP;
}

export function createEnergies(duration: number, sampleRate: number): BandEnergies | null {
  const frames = Math.ceil((duration * sampleRate) / ONSET_HOP);
  if (!(frames > 0)) return null;
  return {
    sampleRate,
    low: new Float32Array(frames),
    mid: new Float32Array(frames),
    high: new Float32Array(frames),
  };
}

/**
 * 把一段分频输出里、起点落在 [`fromSeconds`, `toSeconds`) 的那些帧的均方写进 `energies`
 * `signals` 第一个样本在曲目的 `sampleStart` 秒、每秒 `signalRate` 个；帧尾超出这段样本的按有的算。
 * `bands` 是要算的频带，缺省全算
 */
export function accumulateEnergies(
  signals: BandSignals,
  signalRate: number,
  sampleStart: number,
  fromSeconds: number,
  toSeconds: number,
  energies: BandEnergies,
  bands: readonly (typeof BANDS)[number][] = BANDS,
): void {
  const rate = energies.sampleRate;
  const first = Math.max(0, Math.ceil((fromSeconds * rate) / ONSET_HOP));
  const end = Math.min(energies.low.length, Math.ceil((toSeconds * rate) / ONSET_HOP));
  const frameSamples = Math.max(1, Math.round((ONSET_HOP * signalRate) / rate));
  for (const key of bands) {
    const samples = signals[key];
    const out = energies[key];
    for (let frame = first; frame < end; frame += 1) {
      const from = Math.round(((frame * ONSET_HOP) / rate - sampleStart) * signalRate);
      const to = Math.min(samples.length, from + frameSamples);
      if (from < 0 || from >= to) continue;
      let sum = 0;
      for (let index = from; index < to; index += 1) {
        const sample = samples[index] ?? 0;
        sum += sample * sample;
      }
      out[frame] = sum / (to - from);
    }
  }
}

/** 鼓点独立于拍点，切分音保留实际的起音时刻 */
export interface DrumHits {
  /** 各鼓点在曲目里的时刻（秒），递增 */
  readonly times: Float64Array;
  /** 各鼓点的力度，0 到 1 */
  readonly strengths: Float32Array;
}

/** 播放栏按低频重音选拍，沉浸场景还使用跨频段的短促敲击 */
export interface TrackDrums extends DrumHits {
  readonly details?: DrumHits;
}

export const SAME_HIT_SECONDS = 0.03;

/**
 * 敲击的振幅换算成力度。标尺取前后 `span` 秒内的第 `loud` 百分位，副歌里的鼓因此不会被安静段的一记重音比下去。
 * 标尺不低于整首同一百分位的 `floor`，安静段的轻击仍然较轻。`curve` 大于 1，拉开重击与镲片的差距
 */
const RELATIVE = { span: 8, loud: 0.75, floor: 0.35, curve: 1.5 };

export function relativeHits({ times, strengths }: DrumHits): DrumHits {
  const least = RELATIVE.floor * percentile(strengths, RELATIVE.loud);
  let from = 0;
  let to = 0;
  return {
    times,
    strengths: strengths.map((strength, i) => {
      while (times[from] < times[i] - RELATIVE.span) from += 1;
      while (to < times.length && times[to] <= times[i] + RELATIVE.span) to += 1;
      const loud = Math.max(least, percentile(strengths.subarray(from, to), RELATIVE.loud));
      return loud > 0 ? Math.min(1, strength / loud) ** RELATIVE.curve : 0;
    }),
  };
}

/** 贝斯持续时低频抬升得慢，低频起音可能比敲击晚这么多秒，仍算同一次 */
export const LATE_BASS_SECONDS = 0.05;

/** 同一次敲击取细节的时刻，力度取较大值。两列都按秒递增，只在曲目分析完成时合并 */
export function drumsForMotion(drums: TrackDrums): DrumHits {
  const { details } = drums;
  if (!details?.times.length) return drums;
  const strengths = details.strengths.slice();
  const alone: number[] = [];
  let next = 0;
  drums.times.forEach((time, i) => {
    while (next < details.times.length && details.times[next] < time - LATE_BASS_SECONDS) next += 1;
    // 范围内有多次敲击时归到最重的一次
    let best = -1;
    for (let k = next; details.times[k] <= time + SAME_HIT_SECONDS; k += 1) {
      if (best < 0 || details.strengths[k] > details.strengths[best]) best = k;
    }
    if (best < 0) alone.push(i);
    else strengths[best] = Math.max(strengths[best], drums.strengths[i]);
  });
  const hits = [
    ...Array.from(details.times, (time, i) => ({ time, strength: strengths[i] })),
    ...alone.map((i) => ({ time: drums.times[i], strength: drums.strengths[i] })),
  ].sort((a, b) => a.time - b.time);
  return {
    times: Float64Array.from(hits, (hit) => hit.time),
    strengths: Float32Array.from(hits, (hit) => hit.strength),
  };
}

/**
 * 低频能量先取前后各一帧的平均，抹掉低频周期在单帧里造成的起伏，再换成分贝。
 * 鼓点的时刻取变响最快的一帧：比两帧前响 `slope` dB 以上，且是前后 `gap` 秒内变响最快的。
 * 这一帧前后各 `span` 帧里由最低升到最高的分贝数是鼓点的高度，不到 `step` dB 不算：
 * 贝斯持续时底鼓抬得慢，两帧之内只抬几 dB，总高度仍明显。
 * 力度是两个 0 到 1 的比例相乘：高度按整首鼓点的第 90 百分位归一；
 * 响度在整首较响处（第 90 百分位）为 1，往下到低 `floor` dB 处线性降到 0，更轻的不算鼓点
 */
const HIT = { slope: 2, span: 4, step: 4, gap: 0.09, floor: 24 };

const percentile = (values: Float32Array, at: number): number =>
  Float32Array.from(values).sort()[Math.floor(at * (values.length - 1))] ?? 0;

export function drumHits(energies: BandEnergies, details?: DrumHits): TrackDrums {
  const { low } = energies;
  const frames = low.length;
  const level = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    const here = low[frame] ?? 0;
    const mean = ((low[frame - 1] ?? here) + here + (low[frame + 1] ?? here)) / 3;
    level[frame] = 10 * Math.log10(Math.max(mean, ENERGY_FLOOR));
  }
  const loud = frames > 0 ? percentile(level, 0.9) : 0;
  const slope = (frame: number) => (level[frame] ?? 0) - (level[frame - 2] ?? Infinity);
  const reach = Math.round(HIT.gap * framesPerSecond(energies.sampleRate));
  const picked: number[] = [];
  const heights: number[] = [];
  for (let frame = 2; frame < frames; frame += 1) {
    const steep = slope(frame);
    if (steep < HIT.slope) continue;
    let top = true;
    for (let other = frame - reach; top && other <= frame + reach; other += 1)
      if (other !== frame && (slope(other) > steep || (slope(other) === steep && other < frame)))
        top = false;
    if (!top) continue;
    let low = Infinity;
    let high = -Infinity;
    for (let other = Math.max(0, frame - HIT.span); other <= frame; other += 1)
      low = Math.min(low, level[other] ?? low);
    for (let other = frame; other <= Math.min(frames - 1, frame + HIT.span); other += 1)
      high = Math.max(high, level[other] ?? high);
    if (high - low < HIT.step || high < loud - HIT.floor) continue;
    picked.push(frame);
    heights.push(high - low);
  }
  const reference = Math.max(
    heights.length > 0 ? percentile(Float32Array.from(heights), 0.9) : 0,
    HIT.step,
  );
  const seconds = ONSET_HOP / energies.sampleRate;
  return {
    ...(details && { details }),
    // 变响最快的那两帧，鼓点记在它们正中
    times: Float64Array.from(picked, (frame) => (frame - 0.5) * seconds),
    strengths: Float32Array.from(picked, (frame, index) => {
      let high = -Infinity;
      for (let other = frame; other <= Math.min(frames - 1, frame + HIT.span); other += 1)
        high = Math.max(high, level[other] ?? high);
      const quiet = Math.min(1, Math.max(0, (loud - high) / HIT.floor));
      return Math.min(1, (heights[index] ?? 0) / reference) * (1 - quiet);
    }),
  };
}

/** 起音强度：三段逐帧的分贝增量（只取正的）加权相加，减去滑动均值、负值截成 0，再按均方根归一 */
export function onsetStrength(energies: BandEnergies): Float32Array {
  const frames = energies.low.length;
  const raw = new Float64Array(frames);
  for (const key of BANDS) {
    const values = energies[key];
    const weight = BAND_WEIGHTS[key];
    let previous = 10 * Math.log10(Math.max(values[0] ?? 0, ENERGY_FLOOR));
    for (let frame = 1; frame < frames; frame += 1) {
      const current = 10 * Math.log10(Math.max(values[frame] ?? 0, ENERGY_FLOOR));
      if (current > previous) raw[frame] = (raw[frame] ?? 0) + weight * (current - previous);
      previous = current;
    }
  }
  const half = Math.max(
    1,
    Math.round((MEAN_WINDOW_SECONDS * framesPerSecond(energies.sampleRate)) / 2),
  );
  const prefix = new Float64Array(frames + 1);
  for (let frame = 0; frame < frames; frame += 1)
    prefix[frame + 1] = (prefix[frame] ?? 0) + (raw[frame] ?? 0);
  const out = new Float32Array(frames);
  let sumSquares = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    const from = Math.max(0, frame - half);
    const to = Math.min(frames, frame + half + 1);
    const mean = ((prefix[to] ?? 0) - (prefix[from] ?? 0)) / (to - from);
    const value = Math.max(0, (raw[frame] ?? 0) - mean);
    out[frame] = value;
    sumSquares += value * value;
  }
  const deviation = Math.sqrt(sumSquares / Math.max(1, frames));
  if (deviation > 0)
    for (let frame = 0; frame < frames; frame += 1) out[frame] = (out[frame] ?? 0) / deviation;
  return out;
}
