/** 量音量用的采样率，Hz，单声道 */
export const LEVEL_RATE = 8000;
/** 上一首量最后多少秒 */
export const ENDING_S = 60;
/** 下一首量开头多少秒 */
export const OPENING_S = 60;

/** 音量每隔这么久取一个值，秒 */
const STEP_S = 0.05;
/** 轻到这个音量一律算静音，dBFS */
const FLOOR_DB = -62;
/** 上一首最后一次高于这个音量之后，下一首进来，dBFS */
const LOUD_DB = -33;
/** 下一首从第一次高于这个音量的地方起播，dBFS */
const AUDIBLE_DB = -53;
/** 整首都轻的歌改按平常音量算：比平常轻这么多 dB，分别算已经收尾、还没开始 */
const FADED_DB = 12;
const UNHEARD_DB = 30;
/** 上一首听得见的结尾里，最多有这么长叠在下一首上，秒 */
const LONGEST_TAIL_S = 7.5;
/** 下一首的前奏比平常轻 `FADED_DB` 以上、并且长过这么久，才考虑藏到上一首下面，秒 */
const QUIET_INTRO_S = 3;
/** 前奏最多藏这么长，秒 */
const LONGEST_HIDE_S = 10;
/** 前奏至少要比上一首轻这么多 dB，叠着才听不出两首歌 */
const MASKED_DB = 12;
/** 混音两端各多留一小段原声，宿主据此核对接缝，秒 */
const MARGIN_S = 0.1;
/** 上一首到混音结束时的淡出，秒。多数时候早已没有声音 */
const LAST_FADE_S = 0.3;
/** 下一首开头的淡入，只用来避免爆音，秒 */
const FIRST_FADE_S = 0.01;

const decibels = (power: number) => 10 * Math.log10(power + 1e-12);

/** 每 `STEP_S` 一个的平均功率 */
function powersOf(samples: Float32Array, rate: number): number[] {
  const size = Math.round(rate * STEP_S);
  return Array.from({ length: Math.floor(samples.length / size) }, (_, at) => {
    let sum = 0;
    for (let i = at * size; i < (at + 1) * size; i += 1) sum += (samples[i] ?? 0) ** 2;
    return sum / size;
  });
}

/** 前后共 `seconds` 秒的平均音量，dB */
function smoothed(powers: readonly number[], seconds: number): number[] {
  const reach = Math.round(seconds / STEP_S / 2);
  return powers.map((_, at) => {
    const near = powers.slice(Math.max(0, at - reach), at + reach + 1);
    return decibels(near.reduce((sum, power) => sum + power, 0) / near.length);
  });
}

/** 平常音量：各时刻音量从低到高排在六成处的那个值，dB */
function usualOf(levels: readonly number[]): number {
  return [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.6)] ?? -Infinity;
}

/** 一段单声道样本与它在曲内的起点，秒 */
export interface Excerpt {
  readonly samples: Float32Array;
  readonly start: number;
}

/** 两首怎样接。曲内位置与时长都以秒计 */
export interface Join {
  /** 上一首从这里起由混音代替 */
  readonly leaveAt: number;
  /** 下一首从曲内哪里起播 */
  readonly enterFrom: number;
  /** 下一首在混音开始多久之后进来 */
  readonly delay: number;
  readonly length: number;
  /** 混音开始多久之后算换到下一首 */
  readonly switchAt: number;
}

/** 最后一个高于 `floor` 的值排在第几个，都不高于时为 -1 */
function lastAbove(levels: readonly number[], floor: number): number {
  let at = levels.length - 1;
  while (at >= 0 && (levels[at] ?? -Infinity) <= floor) at -= 1;
  return at;
}

/** 声音停下的时刻，从样本开头起算，秒；全是静音时为 0 */
function endOf(powers: readonly number[]): number {
  return (lastAbove(powers.map(decibels), FLOOR_DB) + 1) * STEP_S;
}

/** 上一首听得见的部分到哪里为止，曲内位置，秒 */
export const audibleEnd = ({ samples, start }: Excerpt, rate: number): number =>
  start + endOf(powersOf(samples, rate));

/**
 * 不对拍时怎样接：上一首原样放完，它轻下去之后下一首以原来的音量进来。任一首在这一段里没有声音时为 null
 *
 * 上一首收得响、下一首的前奏又很轻时照此接会像空了一段，这时让下一首提前进，把前奏藏在上一首的结尾下面，
 * 正式开始的地方接在上一首轻下去的时刻
 */
export function joinOf(ending: Excerpt, opening: Excerpt, rate: number): Join | null {
  const outPowers = powersOf(ending.samples, rate);
  const outLevels = smoothed(outPowers, 1);
  const end = endOf(outPowers);
  const inPowers = powersOf(opening.samples, rate);
  const inUsual = usualOf(smoothed(inPowers, 1));
  const audible = Math.max(FLOOR_DB, Math.min(AUDIBLE_DB, inUsual - UNHEARD_DB));
  const first = inPowers.findIndex((power) => decibels(power) > audible);
  if (end === 0 || first < 0) return null;

  const loud = Math.min(LOUD_DB, usualOf(outLevels) - FADED_DB);
  const earliest = Math.max(0, end - LONGEST_TAIL_S);
  // 每个值量的是前后各半秒，取这一秒的开头
  const last = lastAbove(outLevels, loud) * STEP_S - 0.5;
  const leave = Math.min(end, Math.max(earliest, last));

  const starts = Math.max(0, first - 1) * STEP_S;
  const started = smoothed(inPowers, 0.3).findIndex((level) => level > inUsual - FADED_DB) * STEP_S;
  const hidden = Math.min(started - starts, LONGEST_HIDE_S, leave);
  const middle = (levels: readonly number[], from: number, to: number) => {
    const part = levels.slice(Math.round(from / STEP_S), Math.round(to / STEP_S));
    return part.sort((a, b) => a - b)[part.length >> 1] ?? -Infinity;
  };
  const masked = () =>
    middle(outLevels, leave - hidden, leave) -
      middle(smoothed(inPowers, 1), starts, starts + hidden) >=
    MASKED_DB;
  const early = hidden >= QUIET_INTRO_S && masked() ? hidden : 0;
  const delay = Math.min(MARGIN_S, leave - early);
  return {
    leaveAt: ending.start + leave - early - delay,
    enterFrom: opening.start + starts,
    delay,
    length: delay + early + (end - leave) + MARGIN_S + LAST_FADE_S,
    switchAt: delay + early,
  };
}

export type Channels = readonly Float32Array[];

export function peakOf(channels: Channels): number {
  let peak = 0;
  for (const samples of channels)
    for (const value of samples) peak = Math.max(peak, Math.abs(value));
  return peak;
}

/** 压低超过 `ceiling` 的地方。每 5 毫秒一个增益，取前后三段里最小的，段与段之间按直线过渡 */
export function limit(channels: Channels, rate: number, ceiling: number): void {
  const size = Math.round(rate * 0.005);
  const frames = channels[0]?.length ?? 0;
  const needed = Array.from({ length: Math.ceil(frames / size) }, (_, at) =>
    Math.min(
      1,
      ceiling / peakOf(channels.map((samples) => samples.subarray(at * size, (at + 1) * size))),
    ),
  );
  const gains = needed.map((gain, at) => Math.min(gain, needed[at - 1] ?? 1, needed[at + 1] ?? 1));
  for (const samples of channels) {
    for (let i = 0; i < frames; i += 1) {
      const place = i / size - 0.5;
      const at = Math.floor(place);
      const before = gains[Math.max(0, at)] ?? 1;
      const after = gains[at + 1] ?? before;
      samples[i] = (samples[i] ?? 0) * (before + (after - before) * (place - at));
    }
  }
}

/**
 * 把下一首叠进上一首，结果写回 `tail`。两边等长、声道数相同，`head` 从 `delay` 秒处起有声音
 *
 * 两首都保持原来的音量。混出的峰值不超过两首原来的峰值与满刻度中较高的那个，两端因此与原声相接
 */
export function overlay(tail: Channels, head: Channels, rate: number, delay: number): void {
  const frames = tail[0]?.length ?? 0;
  const ceiling = Math.max(1, peakOf(tail), peakOf(head));
  const out = Math.round(LAST_FADE_S * rate);
  const silent = frames - Math.round(MARGIN_S * rate);
  const into = Math.round(FIRST_FADE_S * rate);
  const from = Math.round(delay * rate);
  for (const [channel, samples] of tail.entries()) {
    const next = head[channel];
    for (let i = 0; i < frames; i += 1) {
      const leaving = Math.min(1, Math.max(0, (silent - i) / out));
      const entering = Math.min(1, Math.max(0, (i - from) / into));
      samples[i] = (samples[i] ?? 0) * leaving + (next?.[i] ?? 0) * entering;
    }
  }
  limit(tail, rate, ceiling);
}
