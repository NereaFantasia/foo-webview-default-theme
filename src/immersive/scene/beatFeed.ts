/** 当前曲目的节拍、段落能量与鼓点，由 `page/` 按播放位置提供 */
export interface BeatFeed {
  /** 当前段用于画面律动的 BPM，与 count 用同一拍速 */
  readonly bpm: number;
  /** 当前画面数到的拍数（含小数），跨段连续。无法确定时为 `null` */
  count(): number | null;
  /** 当前段落的响度在整首曲目中的相对位置，0 为最轻，1 为最响 */
  energy(): number;
  /** 当前的播放位置（秒） */
  seconds(): number;
  /** 当前曲目的鼓点，包括各鼓点的时刻（秒，递增）与力度（0 到 1）。没有时为 `null` */
  readonly drums: {
    readonly times: ArrayLike<number>;
    readonly strengths: ArrayLike<number>;
    /** 各次起音在连击衰减后保留的最低力度，未标记的为 0 */
    readonly accents?: Float32Array;
  } | null;
}

/** 拍速折算的目标范围（BPM）。高于此范围时每两拍视为一拍，低于此范围时每半拍视为一拍 */
const TEMPO = { low: 75, high: 150 };
export function foldOf(bpm: number): number {
  let fold = 1;
  if (!(bpm > 0)) return fold;
  while (bpm * fold > TEMPO.high) fold /= 2;
  while (bpm * fold < TEMPO.low) fold *= 2;
  return fold;
}

interface Segment {
  /** 从曲目的第几秒起 */
  readonly start: number;
  readonly bpm: number;
}

/** 画面在一段里怎样数拍 */
export interface PacedSegment extends Segment {
  /** 每个原拍折合的画面拍数 */
  readonly fold: number;
  /** 隔拍数时画面拍落在哪一组原拍上，按拍点下标的奇偶 */
  readonly parity: 0 | 1;
}

/**
 * 高于 `TEMPO.high` 的段落按鼓点决定隔拍还是逐拍，每 `block` 拍判断一次，前后各多看半块。
 * 相邻两组拍都有重音时逐拍，只有一组有重音时隔拍并落在这一组。
 *
 * - `enter`、`leave`：较轻一组的力度达到较重一组的 `enter` 倍时改为逐拍，低于 `leave` 倍时改回隔拍
 * - `quiet`：较重一组的平均力度低于此值时视为没有鼓，隔拍
 * - `limit`：拍速（BPM）高于此值时始终隔拍
 * - `near`：距拍点这么多秒以内的鼓点算落在这一拍上
 */
const PACE = { block: 32, enter: 0.5, leave: 0.2, quiet: 0.1, limit: 190, near: 0.055 };

/** 各拍点附近最强的鼓点力度，没有时为 0 */
function beatWeights(
  beats: ArrayLike<number>,
  { times, strengths }: NonNullable<BeatFeed['drums']>,
) {
  const weights = new Float32Array(beats.length);
  let first = 0;
  for (let i = 0; i < beats.length; i += 1) {
    while (times[first] < beats[i] - PACE.near) first += 1;
    for (let k = first; times[k] <= beats[i] + PACE.near; k += 1)
      weights[i] = Math.max(weights[i], strengths[k]);
  }
  return weights;
}

/** 为各段定下画面数拍的方式。同一段里鼓点由疏变密时分成几段，拍速不变 */
export function pacedSegments(
  segments: readonly Segment[],
  beats: ArrayLike<number>,
  drums: BeatFeed['drums'],
): PacedSegment[] {
  const weights = drums ? beatWeights(beats, drums) : null;
  const paced: PacedSegment[] = [];
  let first = 0;
  segments.forEach(({ start, bpm }, index) => {
    const until = segments[index + 1]?.start ?? Infinity;
    let end = first;
    while (end < beats.length && beats[end] < until) end += 1;
    const fold = foldOf(bpm);
    if (fold >= 1 || !weights) paced.push({ start, bpm, fold, parity: 0 });
    else {
      let last: PacedSegment | undefined;
      for (let from = first; from < end || !last; from += PACE.block) {
        const sums = [0, 0];
        const since = Math.max(first, from - PACE.block / 2);
        const to = Math.min(end, from + 1.5 * PACE.block);
        for (let i = since; i < to; i += 1) sums[i & 1] += weights[i];
        const heavy = Math.max(...sums);
        const light = Math.min(...sums);
        const full =
          bpm <= PACE.limit &&
          2 * heavy >= PACE.quiet * (to - since) &&
          light >= heavy * (last?.fold === 1 ? PACE.leave : PACE.enter);
        // 两组差别不大时沿用原来的一组，避免来回换拍
        const parity =
          last && light >= heavy * PACE.leave ? last.parity : sums[1] > sums[0] ? 1 : 0;
        const next = {
          start: last ? beats[from] : start,
          bpm,
          fold: full ? 1 : fold,
          parity,
        } as const;
        if (last?.fold === next.fold && (next.fold === 1 || last.parity === parity)) continue;
        paced.push(next);
        last = next;
      }
    }
    first = end;
  });
  return paced;
}

/** 每段只折算这一段新增的拍数。直接把累计拍数乘以当前倍率，换段时画面会跳拍甚至倒退 */
export function sceneBeatClock(
  segments: readonly PacedSegment[],
  countAt: (seconds: number) => number | null,
) {
  let beat = 0;
  let count = 0;
  let fold = 1;
  const anchors: { beat: number; count: number; fold: number; bpm: number }[] = [];
  segments.forEach(({ start, bpm, fold: next, parity }, index) => {
    if (index > 0) {
      // 在最近的整拍交接。上一段若隔拍计数，要等原拍和画面拍都落在整数上
      const stride = Math.max(1, 1 / fold);
      const distance = (countAt(start) ?? beat) - beat;
      const steps = Math.round(distance / stride) * stride;
      beat += steps;
      count += steps * fold;
    }
    // 要落到另一组拍上时，先逐拍走一拍
    if (next < 1 && Math.abs(beat % 2) !== parity) {
      if (index > 0) {
        anchors.push({ beat, count, fold: 1, bpm });
        count += 1;
      }
      beat += 1;
    }
    fold = next;
    anchors.push({ beat, count, fold, bpm: bpm * fold });
  });
  function at(raw: number) {
    let index = 0;
    while (index + 1 < anchors.length && anchors[index + 1].beat <= raw) index += 1;
    return anchors[index];
  }
  return {
    bpmAt(seconds: number) {
      return at(anchors.length > 1 ? (countAt(seconds) ?? 0) : 0)?.bpm ?? 0;
    },
    countAt(seconds: number) {
      const raw = countAt(seconds);
      if (raw === null || !anchors.length) return null;
      const anchor = at(raw);
      return anchor.count + (raw - anchor.beat) * anchor.fold;
    },
  };
}

/**
 * 计算各时间窗的响度在整首曲目中的相对位置（0 到 1）。先按分贝取前后各约百分之一曲长的平均，再按第 10 到第 90 百分位归一化。
 * 整首的响度差不足 6 dB 时按 6 dB 归一化，因此动态压缩较重的曲目整首都接近最响
 */
export function sectionEnergy(rms: ArrayLike<number>): Float32Array {
  const count = rms.length;
  const prefix = new Float64Array(count + 1);
  for (let index = 0; index < count; index += 1) {
    const db = 20 * Math.log10(Math.max(rms[index] ?? 0, 1e-4));
    prefix[index + 1] = (prefix[index] ?? 0) + db;
  }
  const span = Math.max(1, Math.round(count / 80));
  const level = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    const from = Math.max(0, index - span);
    const to = Math.min(count, index + span + 1);
    level[index] = ((prefix[to] ?? 0) - (prefix[from] ?? 0)) / (to - from);
  }
  const sorted = Float32Array.from(level).sort();
  const high = sorted[Math.floor(0.9 * (count - 1))] ?? 0;
  const range = Math.max(high - (sorted[Math.floor(0.1 * (count - 1))] ?? 0), 6);
  return level.map((db) => Math.min(1, Math.max(0, (db - (high - range)) / range)));
}

/** 整首曲目 `share` 处（0 到 1）的段落能量。相邻时间窗之间线性过渡，跨窗时不突变 */
export function energyAt(energy: Float32Array, share: number): number {
  const at = Math.min(energy.length - 1, Math.max(0, share * energy.length - 0.5));
  const from = Math.floor(at);
  const value = energy[from] ?? 0.5;
  return value + ((energy[from + 1] ?? value) - value) * (at - from);
}
