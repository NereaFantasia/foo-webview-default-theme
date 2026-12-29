import { analyseBeats, MIN_CONFIDENCE, TIGHTNESS, type BeatTrack } from './beatTracker.ts';
import type { BandEnergies } from './onsetEnvelope.ts';
import { estimatePeriod, MAX_BPM, MIN_BPM } from './tempoCorrelation.ts';
import { createTempoSpectrum, type TempoPulse } from './tempoPulse.ts';

/** 相邻窗重叠一半。至少四窗的主峰相符才采用，避免短暂的切分改变整首的数拍方式 */
const WINDOW = 20;
const STEP = 10;
const MIN_WINDOWS = 4;
const STABLE_TIGHTNESS = 500;
/** 速度接近每秒三拍时，四拍周期很强往往说明把细分认成了主拍 */
const FAST_BPM = 180;
const BAR_STRENGTH = 1.8;

interface Region {
  from: number;
  to: number;
  bpm: number;
  strength: number;
  weight: number;
  support: number;
}

export interface PulsePart {
  start: number;
  bpm: number;
  beats: number[];
  confidence: number;
  weight: number;
}

const close = (a: number, b: number, tolerance = 0.04) => Math.abs(a / b - 1) <= tolerance;

const samePulse = (a: number, b: number) => close(a, b) || close(a, 2 * b) || close(a, b / 2);

function median(windows: TempoPulse[], field: keyof TempoPulse): number {
  const values = windows.map((w) => w[field]).sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

/** 先保留连续窗支持的速度。与整曲成三比二的段可能是附点节奏，细分不够清楚时留待段内复核 */
function candidatesOf(windows: TempoPulse[], original: number) {
  const candidates: (Region & { uncertain: boolean })[] = [];
  let first = 0;
  function finish(end: number): void {
    if (end - first < MIN_WINDOWS) return;
    const group = windows.slice(first, end);
    const bpm = median(group, 'bpm');
    const strength = median(group, 'strength');
    const subdivision = median(group, 'subdivision');
    if (strength < 5) return;
    if (close(bpm, original * 2)) {
      const bar = median(group, 'quarter') * Math.max(1, bpm / FAST_BPM) ** 2;
      if (bar >= BAR_STRENGTH || subdivision < strength * 0.5) return;
    }
    const dotted = close(bpm, original * 1.5) || close(bpm, original / 1.5);
    const uncertain =
      median(group, 'separation') < 1.1 ||
      (!close(bpm, original) && subdivision < 3.5) ||
      (dotted && subdivision < strength * 0.75);

    const from = first * STEP;
    const to = (end - 1) * STEP + WINDOW;
    const support = group.length * STEP;
    const weight = support * strength;
    candidates.push({ from, to, bpm, strength, weight, support, uncertain });
  }
  for (let i = 0; i < windows.length; i += 1) {
    const current = windows[i];
    if (current.strength < 4) {
      finish(i);
      first = i + 1;
    } else if (!close(current.bpm, windows[first].bpm, 0.015)) {
      finish(i);
      first = i;
    }
  }
  finish(windows.length);
  return candidates;
}

/** 按段分别检查对数起音和线性振幅的自相关。两者允许相差一倍，至少一个要直接支持速度谱的主峰 */
function locallySupported(region: Region, onset: Float32Array, rise: Float32Array, fps: number) {
  const from = Math.round(region.from * fps);
  const to = Math.round(region.to * fps);
  const speed = (curve: Float32Array) => {
    const period = estimatePeriod(curve.subarray(from, to), fps);
    return period ? (60 * fps) / period : 0;
  };
  const a = speed(onset);
  if (!samePulse(a, region.bpm)) return false;
  const b = speed(rise);
  return samePulse(b, region.bpm) && (close(a, region.bpm) || close(b, region.bpm));
}

function mergeLevels(parts: Region[]): Region[] {
  const regions: Region[] = [];
  let levels: { bpm: number; weight: number }[] = [];
  for (const { from, to, bpm, strength, weight, support } of parts) {
    const last = regions[regions.length - 1];
    if (last && samePulse(bpm, last.bpm)) {
      // 间奏可能只剩半速峰。两侧的全速证据要合计，不能把已合并的权重全算给暂时领先的层级
      const level = levels.find((item) => close(bpm, item.bpm));
      if (level) {
        // 只加差值，让相同的速度合并后仍严格相等，避免 150 BPM 刚好越过隔拍门槛
        level.bpm += ((bpm - level.bpm) * weight) / (level.weight + weight);
        level.weight += weight;
      } else {
        levels.push({ bpm, weight });
      }
      last.bpm = levels.reduce((best, item) => (item.weight > best.weight ? item : best)).bpm;
      last.to = to;
      last.weight += weight;
      last.support += support;
      last.strength = Math.max(last.strength, strength);
    } else {
      levels = [{ bpm, weight }];
      regions.push({ from, to, bpm, strength, weight, support });
    }
  }
  return regions;
}

function blend(onset: Float32Array, rise: Float32Array): Float32Array {
  const mixed = onset.map((value, i) => (value + 2 * rise[i]) / 3);
  const rms = Math.sqrt(mixed.reduce((sum, v) => sum + v * v, 0) / mixed.length);
  if (rms > 0) for (let i = 0; i < mixed.length; i += 1) mixed[i] /= rms;
  return mixed;
}

/** 短曲没有足够的连续窗。用振幅上升的自相关复核，快拍每四拍都有明显重音时也比较半速 */
function shortPart(
  onset: Float32Array,
  rise: Float32Array,
  fps: number,
  whole: BeatTrack,
  pulse: TempoPulse,
): PulsePart | null {
  if (pulse.strength < 3.5) return null;
  const period = estimatePeriod(rise, fps);
  if (!period) return null;
  let bpm = (60 * fps) / period;
  if (
    pulse.strength >= 4 &&
    pulse.bpm >= 150 &&
    (close(pulse.bpm, bpm) || close(pulse.bpm, 2 * bpm))
  ) {
    // 越快的细分越容易听成半速，需要更清楚的快拍证据才保留
    bpm = pulse.quarter * (pulse.bpm / FAST_BPM) < BAR_STRENGTH ? pulse.bpm : pulse.bpm / 2;
  }
  // 三种估计均不一致时，不凭一个短窗推翻整曲的附点节奏判断
  if (!samePulse(bpm, whole.bpm)) {
    if (close(pulse.bpm, whole.bpm)) bpm = whole.bpm;
    else if (!close(pulse.bpm, bpm)) return null;
  }
  if (bpm < MIN_BPM || bpm > MAX_BPM) return null;
  const track = analyseBeats(blend(onset, rise), fps, { bpm, tightness: TIGHTNESS });
  if (!track || !close(track.bpm, bpm)) return null;
  const agreed = close(pulse.bpm, track.bpm, 0.015);
  return {
    start: 0,
    bpm: agreed && pulse.strength >= 6 ? pulse.bpm : track.bpm,
    beats: Array.from(track.beats),
    confidence: Math.max(track.confidence, agreed ? pulse.strength / 3 : 0),
    weight: 1,
  };
}

/**
 * 先确认稳定段，再按目标拍距重铺拍点。无法确认时返回空表，交给起音曲线的逐窗判断。
 * 只有速度谱稳定而对数起音截掉了大段拍点时，才用振幅上升补充落点信息
 */
export async function pulseParts(
  onset: Float32Array,
  energies: BandEnergies,
  fps: number,
  whole: BeatTrack,
  keepGoing: () => Promise<boolean>,
): Promise<PulsePart[]> {
  if (!(await keepGoing())) return [];
  const reader = createTempoSpectrum(onset, energies, fps);
  const seconds = onset.length / fps;
  if (seconds < WINDOW + (MIN_WINDOWS - 1) * STEP) {
    const pulse = reader.measure(0, onset.length);
    const single = shortPart(onset, reader.rise, fps, whole, pulse);
    return single && single.confidence >= MIN_CONFIDENCE ? [single] : [];
  }
  const windows: TempoPulse[] = [];
  for (let t = 0; t + WINDOW <= seconds; t += STEP) {
    if (!(await keepGoing())) return [];
    windows.push(reader.measure(Math.round(t * fps), Math.round((t + WINDOW) * fps)));
  }
  const candidates = candidatesOf(windows, whole.bpm);
  const stable = candidates.filter((c) => !c.uncertain);
  const accepted: Region[] = [];
  for (const candidate of candidates) {
    if (candidate.uncertain) {
      // 只在别处确有不同的稳定速度时复核，防止一段密集的快拍盖过更长的疏拍段
      if (!stable.some((other) => !samePulse(candidate.bpm, other.bpm))) continue;
      if (!(await keepGoing())) return [];
      if (!locallySupported(candidate, onset, reader.rise, fps)) continue;
    }
    accepted.push(candidate);
  }
  const regions = mergeLevels(accepted);
  // 长曲中孤立的短循环不代表整首。按实际支持的窗数计算，不把中间的空档算进去
  if (regions.reduce((sum, region) => sum + region.support, 0) < 0.2 * seconds) return [];
  const parts: PulsePart[] = [];
  for (let i = 0; i < regions.length; i += 1) {
    if (!(await keepGoing())) return [];
    const region = regions[i];
    const start = i === 0 ? 0 : (regions[i - 1].to + region.from) / 2;
    const end = i + 1 === regions.length ? seconds : (region.to + regions[i + 1].from) / 2;
    const from = Math.round(start * fps);
    const to = Math.round(end * fps);
    const slice = onset.subarray(from, to);
    const guide = { bpm: region.bpm, tightness: STABLE_TIGHTNESS };
    let track = analyseBeats(slice, fps, guide);
    const covered = (part: BeatTrack | null) => {
      if (!part) return 0;
      const first = Math.max(region.from, part.beats[0] + from / fps);
      const last = Math.min(region.to, part.beats[part.beats.length - 1] + from / fps);
      return Math.max(0, last - first) / (region.to - region.from);
    };
    if (covered(track) < 0.75) {
      const other = analyseBeats(blend(slice, reader.rise.subarray(from, to)), fps, guide);
      if (covered(other) > covered(track)) track = other;
    }
    if (!track || covered(track) < 0.5 || !close(track.bpm, region.bpm)) return [];
    parts.push({
      start,
      bpm: region.bpm,
      beats: Array.from(track.beats, (time) => time + from / fps),
      confidence: Math.max(track.confidence, region.strength / 3),
      weight: region.weight,
    });
  }
  return parts;
}
