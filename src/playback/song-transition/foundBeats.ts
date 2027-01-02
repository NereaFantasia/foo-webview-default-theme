import type { AppleTrack } from 'am-automix';
import { log } from '../../diagnostics/eventLog.ts';
import { base64Of } from '../../kit/base64.ts';
import { isRecord } from '../../server/musicObjects.ts';
import { componentOf } from '../../server/ncmComponent.ts';
import type { MusicClient } from '../musicClient.ts';
import type { AnalysedTrack, Heard } from './autoMix.ts';
import { audibleEnd, LEVEL_RATE, type Excerpt } from './transitionMix.ts';

/** 找拍的来源包 */
export const BEATS_MODULE = 'beats';
/** 找拍要的采样率，Hz */
const FIND_RATE = 22_050;
/** 找这么长的一段，秒。模型每 30 秒算一次，两头各让出一点，这样正好算两次 */
const FIND_S = 59;
/** 超过这么久没有找完就不等，毫秒 */
const TIMEOUT_MS = 30_000;
/** 留最近几段找到的拍点：拖动进度后会再排一次 */
const KEPT = 4;

/** 拍间隔在这个范围内才算得出速度，秒 */
const SHORTEST_BEAT_S = 0.25;
const LONGEST_BEAT_S = 1.5;
/** 拍点与匀速网格相差不到这么多算对得上，取两者里较大的一个：秒，与一拍的几成 */
const CLOSE_S = 0.04;
const CLOSE_BEATS = 0.06;
/** 匀速的一段至少有这么多拍 */
const FEWEST_BEATS = 8;
/** 匀速的一段里，对得上网格的拍至少占这么多 */
const STEADY = 0.85;
const BAR_BEATS = 4;
const PHRASE_BARS = 8;
/** 小节起点至少有这么多个，并且这么大的一部分落在同一拍上，才认得出小节 */
const FEWEST_DOWNBEATS = 3;
const SAME_BEAT = 0.75;
const FEWEST_BARS = 6;
/** 算低音能量时的截止频率，Hz */
const LOW_HZ = 130;
/** 响度曲线每隔这么久一个值，每个值量一秒，秒 */
const LEVEL_STEP_S = 0.5;
const QUIETEST_DB = -70;
/** 低于这个响度的不计入平均，dB */
const HEARD_DB = -50;

/** 分析里没有曲风、可舞度等时用的取值。曲风取 J-Pop，规划器只给它选逐渐滤波的接法 */
const GENRE = { id: '27', parent: '34' };
const DANCEABILITY = 0.6;
const ACOUSTICNESS = 0.2;
const MIDDLING = 0.5;

const mean = (list: readonly number[]) => list.reduce((sum, x) => sum + x, 0) / list.length;
const decibels = (power: number) => 10 * Math.log10(power + 1e-9);

/**
 * 把拍点拟合成匀速的网格，答网格上各拍的时刻。只用速度稳定的一段：`last` 为真时取最靠后的一段，否则取最长的一段。
 * 没有稳定的一段时为 null
 */
function steadyGrid(beats: readonly number[], last: boolean): number[] | null {
  const gaps = beats.slice(1).map((at, i) => at - (beats[i] ?? 0));
  const middle = [...gaps].sort((a, b) => a - b)[gaps.length >> 1] ?? 0;
  if (middle < SHORTEST_BEAT_S || middle > LONGEST_BEAT_S) return null;
  const close = Math.max(CLOSE_S, middle * CLOSE_BEATS);
  let [from, until] = [0, 0];
  let start = 0;
  for (const [i, gap] of gaps.entries()) {
    if (Math.abs(gap - middle) > close) start = i + 1;
    const enough = i + 2 - start >= FEWEST_BEATS;
    if (enough && (last || i + 2 - start > until - from)) [from, until] = [start, i + 2];
  }
  const steady = beats.slice(from, until);
  if (steady.length < FEWEST_BEATS) return null;
  const [centre, at] = [(steady.length - 1) / 2, mean(steady)];
  let [both, own] = [0, 0];
  for (const [i, time] of steady.entries()) {
    both += (i - centre) * (time - at);
    own += (i - centre) ** 2;
  }
  const beat = both / own;
  const grid = steady.map((_, i) => at + (i - centre) * beat);
  const fits = grid.filter((time, i) => Math.abs(time - (steady[i] ?? 0)) <= close).length;
  return fits / grid.length >= STEADY ? grid : null;
}

/** 网格上第几拍是小节的开头，按听到的小节起点投票；票数太少或太分散时为 null */
function firstBar(grid: readonly number[], downbeats: readonly number[]): number | null {
  const votes = new Array<number>(BAR_BEATS).fill(0);
  for (const time of downbeats) {
    const at = grid.findIndex((beat) => Math.abs(beat - time) <= CLOSE_S * 1.5);
    if (at >= 0) votes[at % BAR_BEATS] = (votes[at % BAR_BEATS] ?? 0) + 1;
  }
  const most = Math.max(...votes);
  const cast = votes.reduce((sum, count) => sum + count, 0);
  return cast < FEWEST_DOWNBEATS || most / cast < SAME_BEAT ? null : votes.indexOf(most);
}

/** 从 `bars` 里的第几小节起是一个八小节乐句：乐句交界处低音、高音与总能量变化最大 */
function firstPhrase(bars: readonly number[], bar: number, sound: Excerpt): number {
  const { samples, start } = sound;
  const smooth = 1 - Math.exp((-2 * Math.PI * LOW_HZ) / LEVEL_RATE);
  const levels = bars.map((time) => {
    const from = Math.round((time - start) * LEVEL_RATE);
    const size = Math.round(bar * LEVEL_RATE);
    let [low, lows, highs, all] = [0, 0, 0, 0];
    for (let i = Math.max(0, from); i < from + size; i += 1) {
      const sample = samples[i] ?? 0;
      low += (sample - low) * smooth;
      lows += low * low;
      highs += (sample - (samples[i - 1] ?? 0)) ** 2;
      all += sample * sample;
    }
    return [lows, highs, all].map((power) => decibels(power / size));
  });
  const change = levels.map((here, at) => {
    const [before, earlier, after] = [levels[at - 1], levels[at - 2], levels[at + 1]];
    if (!before || !earlier || !after) return 0;
    const jumps = here.map((level, band) =>
      Math.abs(level + (after[band] ?? 0) - (before[band] ?? 0) - (earlier[band] ?? 0)),
    );
    return jumps.reduce((sum, jump) => sum + jump, 0);
  });
  const scores = Array.from({ length: Math.min(PHRASE_BARS, bars.length) }, (_, first) =>
    mean(change.filter((_, at) => at % PHRASE_BARS === first)),
  );
  return scores.indexOf(Math.max(...scores));
}

/** 整首的响度曲线，以单声道的功率近似响度。只量得到给出的那一段，别处用它的平均 */
function loudnessOf({ samples, start }: Excerpt, duration: number) {
  const size = LEVEL_RATE;
  const at = (time: number) => {
    const from = Math.round((time - start) * LEVEL_RATE);
    if (from < 0 || from + size > samples.length) return null;
    let power = 0;
    for (let i = from; i < from + size; i += 1) power += (samples[i] ?? 0) ** 2;
    return Math.max(QUIETEST_DB, decibels(power / size));
  };
  const levels = Array.from({ length: Math.floor((duration - 1) / LEVEL_STEP_S) + 1 }, (_, i) =>
    at(i * LEVEL_STEP_S),
  );
  const heard = levels.filter((level) => level !== null && level > HEARD_DB);
  if (heard.length === 0) return null;
  const average = decibels(mean(heard.map((level) => 10 ** ((level ?? 0) / 10))));
  return { average, curve: levels.map((level) => level ?? average) };
}

/**
 * 由听到的拍点写出一份与 Apple 的分析同样格式的资料，供规划器使用。`sound` 是要用来过渡的那一段，
 * `last` 为真时它在曲尾。速度不稳、认不出小节或没有声音时为 null
 */
export function analysisOf(
  heard: Heard,
  sound: Excerpt,
  duration: number,
  last: boolean,
): AppleTrack | null {
  const grid = steadyGrid(heard.beats, last);
  const first = grid && firstBar(grid, heard.downbeats);
  return grid && first !== null ? describe(grid, first, sound, duration) : null;
}

/** 把网格写成 Apple 的格式。`first` 是网格上第一个小节的开头；没有声音或网格太短时为 null */
function describe(
  grid: readonly number[],
  first: number,
  sound: Excerpt,
  duration: number,
): AppleTrack | null {
  const loudness = loudnessOf(sound, duration);
  if (!loudness) return null;
  const bars = grid.filter((_, at) => at >= first && (at - first) % BAR_BEATS === 0);
  // 最后一小节可能不完整
  const whole = Math.floor((grid.length - first) / BAR_BEATS);
  if (whole < FEWEST_BARS) return null;
  const beat = ((grid.at(-1) ?? 0) - (grid[0] ?? 0)) / (grid.length - 1);
  const phrase = firstPhrase(bars.slice(0, whole), beat * BAR_BEATS, sound);
  const scoreOf = (at: number): number => {
    if ((at - first) % BAR_BEATS !== 0) return 200;
    const bar = (at - first) / BAR_BEATS - phrase;
    if (bar % PHRASE_BARS === 0) return 800;
    return bar % (PHRASE_BARS / 2) === 0 ? 600 : 400;
  };
  const everywhere = <T>(value: T) => ({ main: value, beginning: value, ending: value });
  const milliseconds = (list: readonly number[]) => list.map((time) => Math.round(time * 1000));
  const attributes = {
    loudnessCurve: { value: loudness.curve },
    loudness: everywhere({ value: loudness.average, peak: 0.9, range: 8 }),
    danceability: everywhere(DANCEABILITY),
    acousticness: everywhere(ACOUSTICNESS),
    energy: everywhere(DANCEABILITY),
    melodicness: everywhere(MIDDLING),
    valence: everywhere(MIDDLING),
    beats: { beatsInMilliseconds: milliseconds(grid), barsInMilliseconds: milliseconds(bars) },
    bpm: { ...everywhere(Math.round(60 / beat)), percentDeviation: 0 },
  };
  const videoEvents = { timeInSeconds: grid, score: grid.map((_, at) => scoreOf(at)) };
  const genres = [
    { id: GENRE.id, type: 'genres', attributes: { parentId: GENRE.parent } },
    { id: GENRE.parent, type: 'genres', attributes: {} },
  ];
  return {
    audio: { data: [{ id: '1', type: 'audio-analysis', attributes }] },
    flex: { data: [{ type: 'flexml-analysis', attributes: { videoEvents } }] },
    song: {
      id: '1',
      type: 'songs',
      attributes: {},
      relationships: { 'raw-genres': { data: genres } },
    },
    durationMs: Math.round(duration * 1000),
  };
}

/**
 * 不听声音，假定它每拍长 `beat` 秒，乐句从 `earliest` 起。规划器只在乐句开头离开，所以曲尾的网格要从来得及的地方排起。
 * `last` 为真时网格止于听得见的部分的终点
 */
export function assumedAnalysis(
  beat: number,
  sound: Excerpt,
  duration: number,
  last: boolean,
  earliest: number,
): AnalysedTrack | null {
  const start = Math.max(earliest, last ? duration - FIND_S : 0);
  const end = last ? audibleEnd(sound, LEVEL_RATE) : Math.min(FIND_S, duration);
  const count = Math.max(0, Math.floor((end - start) / beat));
  const grid = Array.from({ length: count }, (_, at) => start + at * beat);
  const analysis = describe(grid, 0, sound, duration);
  return analysis && { ...analysis, offset: 0 };
}

function readHeard(value: unknown): Heard | null {
  if (!isRecord(value)) return null;
  const times = (list: unknown) =>
    Array.isArray(list) && list.every((at) => typeof at === 'number') ? list : null;
  const [beats, downbeats] = [times(value.beats), times(value.downbeats)];
  return beats && downbeats && { beats, downbeats };
}

/** 16 位的 PCM，小端 */
function pcmOf(samples: Float32Array): Uint8Array {
  const pcm = Int16Array.from(samples, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32_767));
  return new Uint8Array(pcm.buffer);
}

interface FindOptions {
  /** 要用来过渡的那一段在曲尾，否则在曲首 */
  readonly last: boolean;
  /** 来不及现找，只用已经找到的 */
  readonly late: boolean;
  /** 解码这首的一段单声道声音 */
  readonly decode: (range: { start: number; end: number }, rate: number) => Promise<Excerpt>;
  readonly signal: AbortSignal;
}

/** 在本机从声音里找拍。要装有找拍的来源包 */
export interface FoundBeats {
  /** 没装来源包、速度不稳或找不出时为 null。`excerpt` 是这一首里要用来过渡的那一段 */
  read(
    track: { readonly handle: string; readonly duration: number },
    excerpt: Excerpt,
    options: FindOptions,
  ): Promise<AnalysedTrack | null>;
}

export function createFoundBeats(client: Pick<MusicClient, 'beats' | 'components'>): FoundBeats {
  const known = new Map<string, Heard>();
  async function find(duration: number, { last, decode, signal }: FindOptions) {
    const components = await client.components({ signal });
    if (componentOf(components, BEATS_MODULE).phase !== 'installed') return null;
    const start = last ? Math.max(0, duration - FIND_S) : 0;
    const sound = await decode({ start, end: Math.min(duration, start + FIND_S) }, FIND_RATE);
    const pcm = base64Of(pcmOf(sound.samples));
    const found = await client.beats(pcm, readHeard, { timeoutMs: TIMEOUT_MS, signal });
    const within = (times: readonly number[]) => times.map((at) => at + sound.start);
    return { beats: within(found.beats), downbeats: within(found.downbeats) };
  }
  async function attempt(duration: number, options: FindOptions): Promise<Heard | null> {
    try {
      return await find(duration, options);
    } catch {
      if (!options.signal.aborted) log.warn('media', 'transition.beats');
      return null;
    }
  }
  return {
    async read({ handle, duration }, excerpt, options) {
      const key = `${options.last ? 'ending' : 'opening'} ${handle}`;
      const kept = known.get(key);
      const heard = kept ?? (options.late ? null : await attempt(duration, options));
      if (!heard) return null;
      known.delete(key);
      known.set(key, heard);
      for (const old of known.keys()) if (known.size > KEPT) known.delete(old);
      const analysis = analysisOf(heard, excerpt, duration, options.last);
      return analysis && { ...analysis, offset: 0, heard };
    },
  };
}
