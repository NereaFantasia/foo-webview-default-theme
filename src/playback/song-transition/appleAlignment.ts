import { isRecord } from '../../server/musicObjects.ts';

/** 响度曲线每隔这么久一个值，每个值量 `CURVE_WINDOW_S`，秒 */
const CURVE_STEP_S = 0.5;
const CURVE_WINDOW_S = 1;
/** 轻到这个响度的时刻不比较，LUFS */
const CURVE_FLOOR = -50;
/** 响度起伏的相关系数达到这个值才算同一个版本。同一首多在 0.7 以上，不同的歌很少超过 0.6 */
const SAME_VERSION = 0.65;
/** 曲线找的是大致的错位，秒 */
const COARSE_REACH_S = 1.5;
const COARSE_STEP_S = 0.02;
/** 大致错位不到这么多，或相关系数只高出不到 `COARSE_GAIN` 的当作没有，秒 */
const COARSE_NOISE_S = 0.1;
const COARSE_GAIN = 0.05;
/** 鼓点细调的范围与精度，秒 */
const FINE_REACH_S = 0.03;
const FINE_STEP_S = 0.003;
/** 细调后鼓点要比原处强这么多倍才挪。鼓点少的段落里强弱差别不大，挪了反而不准 */
const FINE_GAIN = 1.2;

const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((item): item is number => Number.isFinite(item)) : [];

function curvesOf(audio: unknown): { readonly curve: number[]; readonly beats: number[] } | null {
  const first: unknown = isRecord(audio) && Array.isArray(audio.data) ? audio.data[0] : null;
  const attributes = isRecord(first) ? first.attributes : null;
  if (!isRecord(attributes)) return null;
  const { loudnessCurve, beats } = attributes;
  return {
    curve: numbers(isRecord(loudnessCurve) ? loudnessCurve.value : null),
    beats: numbers(isRecord(beats) ? beats.beatsInMilliseconds : null).map((at) => at / 1000),
  };
}

function correlation(a: readonly number[], b: readonly number[]): number {
  const mean = (list: readonly number[]) => list.reduce((sum, x) => sum + x, 0) / list.length;
  const [ma, mb] = [mean(a), mean(b)];
  let [both, aa, bb] = [0, 0, 0];
  for (const [i, x] of a.entries()) {
    const y = (b[i] ?? 0) - mb;
    both += (x - ma) * y;
    aa += (x - ma) ** 2;
    bb += y ** 2;
  }
  return both / Math.sqrt(aa * bb || 1);
}

/**
 * 本地文件比 Apple 的版本晚多少秒；不是同一个版本、或这一段认不出时为 null
 *
 * `samples` 是本地文件从 `start` 秒起的一段单声道样本。先比响度起伏认版本，再按鼓点对准到几毫秒
 */
export function appleOffset(
  audio: unknown,
  samples: Float32Array,
  rate: number,
  start: number,
): number | null {
  const analysis = curvesOf(audio);
  if (!analysis) return null;
  const length = samples.length / rate;
  const energy = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i += 1)
    energy[i + 1] = (energy[i] ?? 0) + (samples[i] ?? 0) ** 2;
  const level = (from: number, seconds: number) => {
    const at = Math.round(from * rate);
    const sum = (energy[at + Math.round(seconds * rate)] ?? 0) - (energy[at] ?? 0);
    return 10 * Math.log10(sum / (seconds * rate) + 1e-9);
  };

  // 两头留出错位的余地，各个错位比的是同一批时刻
  const times = analysis.curve.flatMap((loudness, i) => {
    const at = i * CURVE_STEP_S - start;
    const inside = at >= COARSE_REACH_S && at + CURVE_WINDOW_S + COARSE_REACH_S <= length;
    return inside && loudness > CURVE_FLOOR ? [{ at, loudness }] : [];
  });
  if (times.length < 20) return null;
  const steps = (values: readonly number[]) =>
    values.slice(1).map((value, i) => value - (values[i] ?? 0));
  const theirs = steps(times.map(({ loudness }) => loudness));
  const alike = (shift: number) =>
    correlation(theirs, steps(times.map(({ at }) => level(at + shift, CURVE_WINDOW_S))));
  const inPlace = alike(0);
  let [coarse, best] = [0, inPlace];
  for (let shift = -COARSE_REACH_S; shift <= COARSE_REACH_S; shift += COARSE_STEP_S) {
    const score = alike(shift);
    if (score > best) [coarse, best] = [shift, score];
  }
  if (best < SAME_VERSION) return null;
  if (Math.abs(coarse) <= COARSE_NOISE_S || best - inPlace < COARSE_GAIN) coarse = 0;

  const hops = Math.floor(length / FINE_STEP_S);
  const rises = new Float64Array(hops);
  const loud = (hop: number) => level(hop * FINE_STEP_S, FINE_STEP_S);
  for (let hop = 2; hop < hops; hop += 1) rises[hop] = Math.max(0, loud(hop) - loud(hop - 2));
  const beats = analysis.beats.map((at) => at - start + coarse);
  const strength = (shift: number) =>
    beats.reduce((sum, at) => {
      const hop = Math.round((at + shift) / FINE_STEP_S);
      return sum + (rises[hop - 1] ?? 0) + (rises[hop] ?? 0) + (rises[hop + 1] ?? 0);
    }, 0);
  let [fine, strongest] = [0, strength(0) * FINE_GAIN];
  for (let shift = -FINE_REACH_S; shift <= FINE_REACH_S; shift += FINE_STEP_S) {
    const score = strength(shift);
    if (score > strongest) [fine, strongest] = [shift, score];
  }
  return coarse + fine;
}
