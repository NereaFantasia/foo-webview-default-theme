import type { LitBeat } from '../../playback/litBeats.ts';
import type { BeatTrack } from './beatTracker.ts';
import { tempoOf } from './bpmMotion.ts';
import type { DrumHits, TrackDrums } from './onsetEnvelope.ts';

/** 完整辉光的目标拍速上限。高于它就隔拍取，直到不高于它 */
const FASTEST_BPM = 105;
/** 鼓点离拍点不超过这么多秒，算落在这一拍上 */
const NEAR_SECONDS = 0.07;
/** 前后各留出这段时间供主光扩散。按毫秒取整，避免相同的拍距因浮点误差时亮时暗 */
const FILL_GAP_MS = 400;

/**
 * 挑出随拍亮起的拍点（秒，递增）。拍速快的隔拍取，几种取法里选鼓点最重的一组，免得落在弱拍上
 * 尚无分析结果或节拍不够显著时为 `null`
 */
export function strongBeats(track: BeatTrack | null, drums: DrumHits | null): Float64Array | null {
  if (!track || !tempoOf(track, undefined)) return null;
  const { beats, segments } = track;
  const selected: number[] = [];
  let from = 0;
  let hit = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const end = segments[i + 1]?.start ?? Infinity;
    let to = from;
    while (to < beats.length && beats[to] < end) to += 1;
    let step = 1;
    while (segments[i].bpm / step > FASTEST_BPM && step < to - from) step *= 2;
    const weights = new Float64Array(step);
    if (drums && step > 1) {
      for (let index = from; index < to; index += 1) {
        const beat = beats[index];
        while ((drums.times[hit] ?? Infinity) < beat - NEAR_SECONDS) hit += 1;
        if ((drums.times[hit] ?? Infinity) <= beat + NEAR_SECONDS) {
          weights[(index - from) % step] += drums.strengths[hit] ?? 0;
        }
      }
    }
    const strongest = weights.indexOf(Math.max(...weights));
    // 换段后重新选重拍，前一段末拍和新段首拍可能紧挨着
    const earliest = (selected.at(-1) ?? -Infinity) + 60 / FASTEST_BPM;
    for (let index = from + strongest; index < to; index += step) {
      if (beats[index] >= earliest) selected.push(beats[index]);
    }
    from = to;
  }
  return Float64Array.from(selected);
}

/** 拍点按时间递增，低频和细节各自向前找。窗口里有多次起音时取最强的一次 */
function strengthAt(hits: DrumHits | null | undefined) {
  let first = 0;
  return (time: number): number => {
    if (!hits) return 0;
    const { times, strengths } = hits;
    while (first < times.length && times[first] < time - NEAR_SECONDS) first += 1;
    let strength = 0;
    for (let i = first; i < times.length && times[i] <= time + NEAR_SECONDS; i += 1) {
      strength = Math.max(strength, strengths[i]);
    }
    return strength;
  };
}

/**
 * 保留完整辉光的时刻。只在两次主光之间补有起音支撑的原始拍点，不追逐拍外的碎鼓
 * 给了小节起点 `bars`（秒）时，隔拍取哪一组按它定，不看鼓点
 */
export function lightBeats(
  track: BeatTrack | null,
  drums: TrackDrums | null,
  bars: readonly number[] = [],
): readonly LitBeat[] | null {
  const downbeats = bars.length
    ? { times: Float64Array.from(bars), strengths: new Float32Array(bars.length).fill(1) }
    : null;
  const main = strongBeats(track, downbeats ?? drums);
  if (!track || !main) return null;
  const bass = strengthAt(drums);
  const detail = strengthAt(drums?.details);
  const lights: LitBeat[] = [];
  let next = 0;
  for (const time of track.beats) {
    if (next === main.length) break;
    if (time === main[next]) {
      lights.push({ time, kind: 'main' });
      next += 1;
      continue;
    }
    const previous = lights.at(-1);
    if (!previous) continue;
    const gap = Math.min(time - previous.time, main[next] - time);
    if (Math.round(gap * 1000) <= FILL_GAP_MS) continue;
    const strength = Math.max(bass(time), detail(time));
    if (strength > 0) lights.push({ time, kind: 'fill', strength });
  }
  return lights;
}
