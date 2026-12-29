import type { WaveformBands } from '../waveform/waveformBands.ts';
import { LATE_BASS_SECONDS, SAME_HIT_SECONDS, type DrumHits } from './onsetEnvelope.ts';

/** 第一处不早于 time 秒的起音。所有时刻都相对曲首，不能按合并前的下标查找 */
function lowerBound(times: Float64Array, time: number) {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (times[mid] < time) low = mid + 1;
    else high = mid;
  }
  return low;
}

function strongest(hits: DrumHits, from: number, to: number) {
  let best = -1;
  for (let i = lowerBound(hits.times, from); i < hits.times.length && hits.times[i] <= to; i += 1) {
    if (best < 0 || hits.strengths[i] > hits.strengths[best]) best = i;
  }
  return best;
}

/** 前后各约一秒内，过半数窗的低频功率要占总功率的一半，避免把旋律的反复起音当成鼓点 */
function bassSupport(bands: WaveformBands, duration: number) {
  const { low, mid, high } = bands;
  const count = low.length;
  const radius = Math.max(1, Math.floor(count / duration));
  const prefix = new Uint32Array(count + 1);
  for (let i = 0; i < count; i += 1) {
    const present = low[i] > 0 && low[i] ** 2 >= mid[i] ** 2 + high[i] ** 2;
    prefix[i + 1] = prefix[i] + Number(present);
  }
  return (time: number) => {
    const index = Math.min(count - 1, Math.floor((time / duration) * count));
    const from = Math.max(0, index - radius);
    const to = Math.min(count, index + radius + 1);
    return 2 * (prefix[to] - prefix[from]) > to - from;
  };
}

type Mark = (time: number, strength: number) => void;

/** 在整串起音上拟合间隔（秒），避免逐帧取整使分组在相邻两下之间跳动 */
function rollPeriod(times: Float64Array, first: number, end: number) {
  const n = end - first;
  const middle = (n - 1) / 2;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += (i - middle) * (times[first + i] - times[first]);
  return (12 * sum) / (n * (n * n - 1));
}

/** 持续的高速连击按实际起音分组，和整曲的 BPM 可以不同。每四下突出第一下，第三下稍轻 */
function rapidHits(bass: DrumHits, supported: (time: number) => boolean, mark: Mark) {
  const { times, strengths } = bass;
  let previous = -Infinity;
  for (let first = 0, end: number; first < times.length; first = end) {
    end = first + 1;
    while (end < times.length && times[end] - times[end - 1] <= 0.155) end += 1;
    const count = end - first;
    if (count < 8) continue;
    const period = rollPeriod(times, first, end);
    if (period <= 0.105 || period > 0.155) continue;
    let regular = 0;
    let backed = 0;
    for (let i = first; i < end; i += 1) {
      if (supported(times[i])) backed += 1;
      if (i > first && Math.abs(times[i] - times[i - 1] - period) <= 0.015) regular += 1;
    }
    if (regular < 0.8 * (count - 1) || backed < count / 2) continue;
    const sorted = strengths.slice(first, end).sort();
    const median = (sorted[(count - 1) >> 1] + sorted[count >> 1]) / 2;
    if (median < 0.2) continue;

    // 优先从突出的低频重音开始数。短暂断开的两串沿用同一组强弱次序
    const hit = strongest(bass, times[first] - 8 * period, times[end - 1] + 0.04);
    let anchor = times[first] - previous < 28 * period ? previous : times[first];
    if (hit >= 0 && strengths[hit] >= Math.max(0.65, 1.55 * median)) anchor = times[hit];
    for (let i = first; i < end; i += 1) {
      const phase = Math.round((times[i] - anchor) / period) & 3;
      if (phase === 0) {
        previous = times[i];
        mark(times[i], Math.min(0.55, 1.12 * strengths[i]));
      } else if (phase === 2) {
        mark(times[i], Math.min(0.3, 0.62 * strengths[i]));
      }
    }
  }
}

/**
 * 合并后的每个起音在连续衰减后应保留的最小力度。只标记已有起音，不改变原始时刻和力度。
 * 整曲只需计算一次，拖动播放位置后可直接按下标取值
 */
export function drumAccents(
  drums: DrumHits,
  merged: DrumHits,
  bands: WaveformBands,
  duration: number,
): Float32Array | undefined {
  if (!(duration > 0) || !bands.low.length || !drums.times.length) return undefined;
  const supported = bassSupport(bands, duration);
  let accents: Float32Array | undefined;
  const mark = (time: number, strength: number) => {
    // 合并表取细节的时刻，同一次敲击可能比低频起音早
    const index = strongest(merged, time - LATE_BASS_SECONDS, time + SAME_HIT_SECONDS);
    if (index < 0) return;
    accents ??= new Float32Array(merged.times.length);
    accents[index] = Math.max(accents[index], strength);
  };
  rapidHits(drums, supported, mark);
  return accents;
}
