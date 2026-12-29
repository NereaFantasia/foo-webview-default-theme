import { transform } from '../gauges/powerSpectrum.ts';
import { ENERGY_FLOOR, type BandEnergies } from './onsetEnvelope.ts';
import { MAX_BPM, MIN_BPM } from './tempoCorrelation.ts';

/** 速度谱的峰值与细分证据，均在去掉直流、按各自能量归一的起音曲线上计算 */
export interface TempoPulse {
  bpm: number;
  strength: number;
  /** 与偏差超过 4% 的最强备选速度相比，当前峰高出多少倍 */
  separation: number;
  /** 每四拍一次的周期，可用于区分主拍和八分音符 */
  quarter: number;
  /** 每拍四次的细分，有助于辨别附点节奏和持续的快拍 */
  subdivision: number;
}

const SIZE = 16384;
const STEP = 0.25;
const STEPS = (MAX_BPM - MIN_BPM) / STEP + 1;

/**
 * 节拍在不同乐器上交替出现时，先把所有频段相加会抵消反拍上的起伏。
 * 各段取线性振幅的短、长两种正向差分，另保留对数起音。长差分也用来独立估计拍距
 */
function envelopes(onset: Float32Array, energies: BandEnergies) {
  const curves = [onset];
  const rise = new Float32Array(onset.length);
  for (const band of [energies.low, energies.mid, energies.high]) {
    const fast = new Float32Array(onset.length);
    const smooth = new Float32Array(onset.length);
    let last = 0;
    let previous = 0;
    let before = 0;
    let power = 0;
    for (let i = 1; i + 1 < band.length; i += 1) {
      // 与对数起音共用静音门槛，防止逐窗归一把底噪放大成节拍
      const amplitude = Math.sqrt(Math.max(ENERGY_FLOOR, band[i]));
      const level = Math.sqrt(Math.max(ENERGY_FLOOR, (band[i - 1] + band[i] + band[i + 1]) / 3));
      if (i > 1) fast[i] = Math.max(0, amplitude - last);
      if (i > 2) smooth[i] = Math.max(0, level - before);
      power += smooth[i] ** 2;
      last = amplitude;
      before = previous;
      previous = level;
    }
    if (power > 0) {
      const scale = Math.sqrt(onset.length / power);
      for (let i = 0; i < rise.length; i += 1) rise[i] += smooth[i] * scale;
    }
    curves.push(fast, smooth);
  }
  const rms = Math.sqrt(rise.reduce((sum, v) => sum + v * v, 0) / rise.length);
  if (rms > 0) for (let i = 0; i < rise.length; i += 1) rise[i] /= rms;
  return { curves, rise };
}

function center(target: Float64Array, curve: Float32Array | undefined, from: number, end: number) {
  target.fill(0);
  if (!curve) return;
  let sum = 0;
  let squares = 0;
  for (let i = from; i < end; i += 1) {
    sum += curve[i];
    squares += curve[i] ** 2;
  }
  const mean = sum / (end - from);
  const scale = 1 / Math.sqrt(Math.max(1e-12, squares - sum * mean));
  for (let i = from; i < end; i += 1) target[i - from] = (curve[i] - mean) * scale;
}

/** 以 BPM 为频率单位。补零只细化频率轴，不改变短窗覆盖的时间 */
export function createTempoSpectrum(onset: Float32Array, energies: BandEnergies, fps: number) {
  const { curves, rise } = envelopes(onset, energies);
  const unit = SIZE / (60 * fps);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const spectrum = new Float64Array(Math.ceil(4 * MAX_BPM * unit) + 2);
  const scores = new Float64Array(STEPS);

  function amplitude(bpm: number): number {
    const bin = bpm * unit;
    const left = Math.floor(bin);
    return spectrum[left] + (spectrum[left + 1] - spectrum[left]) * (bin - left);
  }

  function measure(from: number, end: number): TempoPulse {
    spectrum.fill(0);
    for (let band = 0; band < curves.length; band += 2) {
      center(re, curves[band], from, end);
      center(im, curves[band + 1], from, end);
      transform(re, im);
      // 两条实信号共用一次复数变换。镜像频点的功率取平均，保留各段对同一速度的贡献
      for (let k = 1; k < spectrum.length; k += 1) {
        const mirror = SIZE - k;
        spectrum[k] += (re[k] ** 2 + im[k] ** 2 + re[mirror] ** 2 + im[mirror] ** 2) / 2;
      }
    }
    for (let i = 0; i < spectrum.length; i += 1) {
      spectrum[i] = Math.sqrt(spectrum[i] / curves.length);
    }
    let best = 0;
    for (let i = 0; i < STEPS; i += 1) {
      const bpm = MIN_BPM + i * STEP;
      scores[i] = amplitude(bpm) + 0.5 * amplitude(2 * bpm) + 0.25 * amplitude(4 * bpm);
      if (scores[i] > scores[best]) best = i;
    }
    const bpm = MIN_BPM + best * STEP;
    let rival = 0;
    for (let i = 0; i < STEPS; i += 1) {
      if (Math.abs(i - best) * STEP > bpm * 0.04) rival = Math.max(rival, scores[i]);
    }
    return {
      bpm,
      strength: scores[best],
      separation: scores[best] / Math.max(rival, 1e-6),
      quarter: amplitude(bpm / 4),
      subdivision: amplitude(bpm * 4),
    };
  }

  return { rise, measure };
}
