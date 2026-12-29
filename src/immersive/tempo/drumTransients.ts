import { ANALYSIS_SAMPLE_RATE } from '../waveform/waveformBands.ts';
import { DRUM_HOP, drumSpectrum } from './drumSpectrum.ts';
import { SAME_HIT_SECONDS, type DrumHits } from './onsetEnvelope.ts';

const FPS = ANALYSIS_SAMPLE_RATE / DRUM_HOP;
const HALF_WINDOW = Math.round(0.4 * FPS);
/** 低频衰减慢，同一次敲击更容易出现多个峰。各频段先独立选峰，再合并同时发生的起音 */
const MIN_GAPS = [0.055, 0.04, 0.03];
const SUPPORT_RADIUS = 3;

/** 局部均值和标准差随段落强弱变化。块内第 95 百分位给安静段的起伏设下限 */
function bandPeaks(curve: Float32Array, gap: number) {
  const count = curve.length;
  const sorted = curve.slice().sort();
  const guard = sorted[Math.floor(0.95 * (count - 1))];
  const score = new Float32Array(count);
  const candidates: number[] = [];
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < count + HALF_WINDOW; i += 1) {
    const next = curve[i] ?? 0;
    const old = curve[i - 2 * HALF_WINDOW] ?? 0;
    sum += next - old;
    squares += next * next - old * old;
    const frame = i - HALF_WINDOW;
    if (frame < 0) continue;
    const mean = sum / (2 * HALF_WINDOW);
    const deviation = Math.sqrt(Math.max(0, squares / (2 * HALF_WINDOW) - mean * mean));
    const value = curve[frame];
    score[frame] = (value - mean) / Math.max(1e-6, 1.7 * deviation, 0.35 * guard);
    if (score[frame] >= 1.5 && value > curve[frame - 1] && value >= curve[frame + 1]) {
      candidates.push(frame);
    }
  }

  // 只让两侧确实回落的峰排除邻近候选，持续变响时的小台阶不占用间隔
  const distance = Math.round(gap * FPS);
  const masked = new Uint8Array(count);
  const peaks: number[] = [];
  for (const i of candidates.sort((a, b) => curve[b] - curve[a])) {
    if (masked[i]) continue;
    const height = curve[i];
    const valley = height - Math.max(1e-5, guard * 0.15);
    const falls = (step: number) => {
      for (let j = i + step; j >= 0 && j < count && curve[j] <= height; j += step) {
        if (curve[j] <= valley) return true;
      }
      return false;
    };
    if (falls(-1) && falls(1)) {
      peaks.push(i);
      masked.fill(1, Math.max(0, i - distance + 1), i + distance);
    }
  }
  return { score, peaks };
}

/** 同一帧前后约 17 毫秒，各频段的峰值。第二强的频段用来排除单个音高的起伏 */
function nearby(score: Float32Array, frame: number): number {
  let best = 0;
  for (let i = frame - SUPPORT_RADIUS; i <= frame + SUPPORT_RADIUS; i += 1) {
    best = Math.max(best, score[i] ?? 0);
  }
  return best;
}

/** 一块单声道 PCM 中的短促敲击。时刻相对块首，含两侧上下文，交给分块方裁剪。力度是振幅，整首测完再用 `relativeHits` 换算 */
export async function detectDrumTransients(
  samples: Float32Array,
  pause?: () => Promise<void>,
): Promise<DrumHits> {
  if (samples.length < 16 * DRUM_HOP) {
    return { times: new Float64Array(), strengths: new Float32Array() };
  }
  const { curves, impact, punch } = await drumSpectrum(samples, pause);
  const bands = curves.map((curve, i) => bandPeaks(curve, MIN_GAPS[i]));
  const candidates = bands.flatMap((band) => band.peaks).sort((a, b) => a - b);
  const times: number[] = [];
  const strengths: number[] = [];
  let previous = -Infinity;
  for (let i = 0; i < candidates.length; i += 1) {
    if (pause && i > 0 && i % 64 === 0) await pause();
    const frame = candidates[i];
    if (frame - previous <= SAME_HIT_SECONDS * FPS) continue;
    const [first, second] = bands.map((band) => nearby(band.score, frame)).sort((a, b) => b - a);
    if (second < 0.8) continue;
    const attack = impact(frame);
    if (attack < 0.55) continue;
    // 静音附近极小的数值噪声也可能相对背景很响
    let power = 0;
    const start = frame * DRUM_HOP;
    for (let i = start; i < start + DRUM_HOP * 3; i += 1) power += (samples[i] ?? 0) ** 2;
    const rms = Math.sqrt(power / (DRUM_HOP * 3));
    if (rms <= 1e-4) continue;
    previous = frame;
    times.push(frame / FPS);
    const clarity = Math.sqrt(Math.min(1, (first + second) / 6) * attack);
    strengths.push(Math.min(1, punch(frame) * clarity));
  }
  return { times: Float64Array.from(times), strengths: Float32Array.from(strengths) };
}
