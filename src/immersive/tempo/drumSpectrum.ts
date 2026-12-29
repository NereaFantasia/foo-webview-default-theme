import { transform } from '../gauges/powerSpectrum.ts';
import { ANALYSIS_SAMPLE_RATE } from '../waveform/waveformBands.ts';

/** 每 5.8 毫秒看一窗。两帧的差分记在中间一帧，时刻取窗中心 */
export const DRUM_HOP = 128;
export const HIGH_HZ = 3500;
const SIZE = 1024;
const HANN = Float64Array.from(
  { length: SIZE },
  (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (SIZE - 1)),
);

/** 在 40 Hz 到 10.24 kHz 之间每倍频程取 18 个三角带。低频落在同一频点的边界只留一个 */
function filterBank() {
  const edges = [0];
  for (let step = 0; step <= 8 * 18; step += 1) {
    const bin = Math.round((40 * 2 ** (step / 18) * SIZE) / ANALYSIS_SAMPLE_RATE);
    if (bin > edges[edges.length - 1]) edges.push(bin);
  }
  return edges.slice(1, -1).map((center, i) => {
    const from = edges[i];
    const to = edges[i + 2];
    const hz = (center * ANALYSIS_SAMPLE_RATE) / SIZE;
    const band = hz < 180 ? 0 : hz < HIGH_HZ ? 1 : 2;
    const weights = Float32Array.from({ length: to - from }, (_, k) => {
      const bin = from + k;
      const slope = bin < center ? k / (center - from) : (to - bin) / (to - center);
      return (2 * slope) / (to - from);
    });
    return { from, weights, band };
  });
}

const FILTERS = filterBank();

/** 取当前帧与前两帧的正向谱差。SuperFlux 用旧谱的邻带最大值吸收颤音，低频保留一部分原始差分 */
function addFlux(
  frame: number,
  magnitude: Float64Array,
  previous: Float32Array,
  curves: Float32Array[],
): void {
  let left = previous[0];
  for (let i = 0; i < FILTERS.length; i += 1) {
    const { from, weights, band } = FILTERS[i];
    let sum = 0;
    for (let k = 1; k < weights.length; k += 1) sum += magnitude[from + k] * weights[k];
    const value = Math.log1p(2 * sum);
    const before = previous[i];
    if (frame >= 2) {
      const peak = Math.max(left, before, previous[i + 1] ?? before);
      const rise = Math.max(0, value - peak);
      curves[band][frame - 1] += band === 0 ? 0.7 * Math.max(0, value - before) + 0.3 * rise : rise;
    }
    left = before;
    previous[i] = value;
  }
}

/** 冲击判断每两帧取一次，每四个频点合并，略过直流附近和最高端 */
const GROUPS = 120;
const TIME_RADIUS = 8;
const BAND_RADIUS = 3;

/** 小窗中值。时间方向步长为一整行，频率方向为一格，边缘镜像延拓 */
function median(
  values: Float32Array,
  base: number,
  index: number,
  count: number,
  step: number,
  scratch: Float32Array,
): number {
  const radius = scratch.length >> 1;
  for (let k = 0; k < scratch.length; k += 1) {
    const pos = index + k - radius;
    const at = pos < 0 ? -1 - pos : pos >= count ? 2 * count - 1 - pos : pos;
    const value = values[base + at * step];
    let i = k;
    while (i > 0 && scratch[i - 1] > value) {
      scratch[i] = scratch[i - 1];
      i -= 1;
    }
    scratch[i] = value;
  }
  return scratch[radius];
}

/** 时间上持续的音高与同一时刻横跨多个频带的敲击分开估计。只在候选峰附近求中值 */
function impactReader(spectrum: Float32Array) {
  const rows = spectrum.length / GROUPS;
  const scores = new Float32Array(rows).fill(-1);
  const times = new Float32Array(2 * TIME_RADIUS + 1);
  const bands = new Float32Array(2 * BAND_RADIUS + 1);
  function score(row: number): number {
    if (row < 0 || row >= rows) return 0;
    if (scores[row] >= 0) return scores[row];
    const base = row * GROUPS;
    let sum = 0;
    let total = 0;
    let magnitude = 0;
    for (let i = 0; i < GROUPS; i += 1) {
      const level = spectrum[base + i];
      const sustained = median(spectrum, i, row, rows, GROUPS, times);
      const across = median(spectrum, base, i, GROUPS, 1, bands);
      const weight = Math.sqrt(level);
      sum += (weight * across ** 2) / (across ** 2 + sustained ** 2 + 1e-9);
      total += weight;
      magnitude += level;
    }
    // 静音后单个音高的短音也可能比周围时刻强。按权重折算有效频带数，窄带峰不算宽频冲击
    const spread = total ** 2 / Math.max(magnitude, 1e-9);
    scores[row] = (sum / Math.max(1e-5, total)) * Math.min(1, spread / 16);
    return scores[row];
  }
  return (frame: number) => {
    const row = Math.round(frame / 2);
    return Math.max(score(row - 1), score(row), score(row + 1));
  };
}

/**
 * 敲击轻重按三段振幅的跃升计算，`from`、`to` 为频点范围（不含 `to`）。
 * 以 130–260 Hz 为主，底鼓的冲击和军鼓的鼓身都在这一段，持续的贝斯多在它以下
 */
const PUNCH = [
  { from: 2, to: 6, weight: 0.2 },
  { from: 6, to: 12, weight: 1 },
  { from: 84, to: 186, weight: 0.5 },
];
/** 跃升取敲击前后这么多帧内的谷与峰，约 58 与 46 毫秒 */
const PUNCH_FRAMES = { before: 10, after: 8 };

function punchReader(levels: Float32Array[]) {
  return (frame: number) => {
    let sum = 0;
    levels.forEach((level, i) => {
      let floor = Infinity;
      let top = 0;
      for (let k = Math.max(0, frame - PUNCH_FRAMES.before); k <= frame; k += 1)
        floor = Math.min(floor, level[k]);
      const end = Math.min(level.length - 1, frame + PUNCH_FRAMES.after);
      for (let k = frame; k <= end; k += 1) top = Math.max(top, level[k]);
      sum += PUNCH[i].weight * (top - floor);
    });
    return sum;
  };
}

/** 频点范围内的振幅，换算成满幅正弦波约为 1 */
function levelOf(magnitude: Float64Array, { from, to }: (typeof PUNCH)[number]): number {
  let power = 0;
  for (let k = from; k < to; k += 1) power += magnitude[k] ** 2;
  return (4 * Math.sqrt(power / 1.5)) / SIZE;
}

/** 同一块 PCM 同时供频谱变化、冲击判断和敲击轻重使用。没有工作线程时分批让出主线程 */
export async function drumSpectrum(samples: Float32Array, pause?: () => Promise<void>) {
  const frames = Math.floor(samples.length / DRUM_HOP) + 1;
  const curves = [new Float32Array(frames), new Float32Array(frames), new Float32Array(frames)];
  const grouped = new Float32Array(Math.ceil(frames / 2) * GROUPS);
  const levels = PUNCH.map(() => new Float32Array(frames));
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const even = new Float64Array(SIZE / 2);
  const odd = new Float64Array(SIZE / 2);
  const prevEven = new Float32Array(FILTERS.length);
  const prevOdd = new Float32Array(FILTERS.length);
  for (let frame = 0; frame < frames; frame += 2) {
    if (pause && frame > 0 && frame % 128 === 0) await pause();
    const from = frame * DRUM_HOP - SIZE / 2;
    for (let k = 0; k < SIZE; k += 1) {
      re[k] = HANN[k] * (samples[from + k] ?? 0);
      im[k] = HANN[k] * (samples[from + DRUM_HOP + k] ?? 0);
    }
    // 相邻两窗都是实信号。用一次复数 FFT 算两窗，按共轭对称性分回各自的幅度谱
    transform(re, im);
    for (let k = 1; k < SIZE / 2; k += 1) {
      const mirror = SIZE - k;
      even[k] = 0.5 * Math.sqrt((re[k] + re[mirror]) ** 2 + (im[k] - im[mirror]) ** 2);
      odd[k] = 0.5 * Math.sqrt((re[k] - re[mirror]) ** 2 + (im[k] + im[mirror]) ** 2);
    }
    const base = (frame / 2) * GROUPS;
    for (let i = 0; i < GROUPS; i += 1) {
      const bin = 2 + 4 * i;
      grouped[base + i] = (even[bin] + even[bin + 1] + even[bin + 2] + even[bin + 3]) / 4;
    }
    addFlux(frame, even, prevEven, curves);
    if (frame + 1 < frames) addFlux(frame + 1, odd, prevOdd, curves);
    PUNCH.forEach((band, i) => {
      levels[i][frame] = levelOf(even, band);
      if (frame + 1 < frames) levels[i][frame + 1] = levelOf(odd, band);
    });
  }
  return { curves, impact: impactReader(grouped), punch: punchReader(levels) };
}
