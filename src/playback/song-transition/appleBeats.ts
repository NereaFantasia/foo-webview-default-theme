import { isRecord } from '../../server/musicObjects.ts';

/** 首尾的速度取这么多拍的中位数 */
const EDGE_BEATS = 32;

const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'number') : [];

/** 一段拍点的速度，每分钟拍数。取间隔的中位数，偶尔漏掉一拍不影响 */
function tempoOf(beats: readonly number[]): number {
  const gaps = beats.slice(1).map((at, i) => at - (beats[i] ?? 0));
  return Math.round(60_000 / (gaps.sort((a, b) => a - b)[gaps.length >> 1] ?? NaN));
}

/** 段落分析里的逐拍网格，毫秒。`score` 的百位是 2 的是拍，4 起是小节与更大的段落 */
export function gridOf(flex: unknown): { readonly beats: number[]; readonly bars: number[] } {
  const entry: unknown = isRecord(flex) && Array.isArray(flex.data) ? flex.data[0] : null;
  const attributes = isRecord(entry) ? entry.attributes : null;
  const events = isRecord(attributes) ? attributes.videoEvents : null;
  const times = numbers(isRecord(events) ? events.timeInSeconds : null);
  const scores = numbers(isRecord(events) ? events.score : null);
  const from = (least: number) =>
    times.flatMap((at, i) => ((scores[i] ?? 0) >= least ? [Math.round(at * 1000)] : []));
  return { beats: from(200), bars: from(400) };
}

/**
 * 有些发行版本的节拍分析里没有拍点或速度，规划器因此整首不用。段落分析总带着逐拍网格，缺的从那里补。
 * 本来就齐全、或补不出时原样交回
 */
export function withBeats(audio: unknown, flex: unknown): unknown {
  const [entry]: unknown[] = isRecord(audio) && Array.isArray(audio.data) ? audio.data : [];
  const attributes = isRecord(entry) ? entry.attributes : null;
  if (!isRecord(entry) || !isRecord(attributes)) return audio;
  const { beats: given, bpm } = attributes;
  const own = numbers(isRecord(given) ? given.beatsInMilliseconds : null);
  const tempo = isRecord(bpm) && Number(bpm.main) > 0;
  if (own.length > 0 && tempo) return audio;
  const grid = own.length > 0 ? null : gridOf(flex);
  const beats = grid?.beats ?? own;
  if (beats.length <= EDGE_BEATS) return audio;
  return {
    data: [
      {
        ...entry,
        attributes: {
          ...attributes,
          beats: grid ? { beatsInMilliseconds: beats, barsInMilliseconds: grid.bars } : given,
          bpm: tempo
            ? bpm
            : {
                main: tempoOf(beats),
                beginning: tempoOf(beats.slice(0, EDGE_BEATS)),
                ending: tempoOf(beats.slice(-EDGE_BEATS)),
              },
        },
      },
    ],
  };
}
