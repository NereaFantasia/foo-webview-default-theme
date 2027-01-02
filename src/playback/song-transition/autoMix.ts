import { plan, render, type AppleTrack, type Stereo, type TransitionPlan } from 'am-automix';
import { gridOf } from './appleBeats.ts';
import { glide, type Balance } from './transitionLevel.ts';
import { limit, peakOf } from './transitionMix.ts';

/** 规划器在给它的位置之后另留这么久才肯离开，秒。来不来得及由调用方算过，所以给它的位置提前这么多 */
const PLANNER_LEAD_S = 10.5;
/** 过渡结束时，上一首听得见的部分最多舍去这么多，秒 */
const MOST_CUT_S = 20;
/** 两端与原声相接的渐变，秒 */
const SEAM_S = 0.05;
/** 变速之后与原声错开多少，在这么长的一段里量，秒 */
const PHASE_S = 0.1;
/** 错位最多找这么远，帧 */
const PHASE_REACH = 600;
/** 相关系数不到这个值时认不出错位，当作没有 */
const PHASE_ALIKE = 0.35;

/** 折算半速与倍速之后，两首的速度最多差这么多，自然对数。给到这个值就不受速度限制 */
const ANY_TEMPO = 0.35;
/** 规划器里逐渐滤波的几种接法，名称都这样开头 */
const FILTER_STYLES = 'BM - ';
/** 两首的拍点相差不到这么多算在一起，秒 */
const BEAT_MEETS_S = 0.06;
const BAR_MEETS_S = 0.08;
/** 过渡里的拍点与小节起点，至少这么大的一部分要在一起 */
const MOST_MEET = 0.75;

/** 一首歌里实际听到的拍点与小节起点，曲内位置，秒 */
export interface Heard {
  readonly beats: readonly number[];
  readonly downbeats: readonly number[];
}

/** 一首歌的分析，与本地文件比分析所用的版本晚多少秒 */
export interface AnalysedTrack extends AppleTrack {
  readonly offset: number;
  /** 拍点是在本机找出来的。Apple 的分析没有这一项 */
  readonly heard?: Heard;
}

/** 曲内的一段，秒 */
export interface Span {
  readonly start: number;
  readonly length: number;
}

/** 排好的一次过渡，用到两首各自的哪一段。`from` 的开头就是混音的开头 */
export interface Arrangement {
  readonly style: string;
  readonly from: Span;
  readonly to: Span;
  readonly plan: Pick<TransitionPlan, 'decision' | 'source'>;
}

/** 渲染好的混音 */
export interface Blend {
  readonly channels: Stereo;
  /** 混音结束时下一首播到曲内哪里，秒 */
  readonly enterAt: number;
  /** 混音开始多久之后算换到下一首，秒 */
  readonly switchAt: number;
  /** 最后这么久里只有下一首，音量在回到原来的大小，秒 */
  readonly settling: number;
}

function heardIn({ heard, flex, offset }: AnalysedTrack): Heard {
  if (heard) return heard;
  const { beats, bars } = gridOf(flex);
  const seconds = (list: readonly number[]) => list.map((at) => at / 1000 + offset);
  return { beats: seconds(beats), downbeats: seconds(bars) };
}

/**
 * 两首实际听到的拍点与小节起点在过渡里是否在一起。规划器按匀速的网格对齐，网格在某一段与实际的拍子错开时，
 * 排出来的过渡听着是乱的
 */
function meets(from: AnalysedTrack, to: AnalysedTrack, spans: Pick<Arrangement, 'from' | 'to'>) {
  const [ours, theirs] = [heardIn(from), heardIn(to)];
  /** 换算成过渡开始之后多久 */
  const within = (times: readonly number[], { start, length }: Span) =>
    times
      .map((at) => ((at - start) / length) * spans.from.length)
      .filter((at) => at > -BEAT_MEETS_S && at < spans.from.length + BEAT_MEETS_S);
  const together = (kind: keyof Heard, close: number) => {
    const lists = [within(ours[kind], spans.from), within(theirs[kind], spans.to)];
    // 一首的速度是另一首两倍时，以拍子少的那首为准
    const [fewer = [], more = []] = lists.sort((a, b) => a.length - b.length);
    const met = fewer.filter((at) => more.some((other) => Math.abs(other - at) < close));
    return fewer.length > 0 && met.length / fewer.length >= MOST_MEET;
  };
  return together('beats', BEAT_MEETS_S) && together('downbeats', BAR_MEETS_S);
}

/**
 * 按 Apple 的规则排一次对拍或补混响的过渡；这一对不适合时为 null，改按响度接。`position` 之前来不及准备，
 * `end` 是上一首听得见的部分的终点，都是曲内位置，秒。有一首的拍点是在本机找出来的时，只用逐渐滤波的接法，
 * 并且两首的拍子要真的对得上。`forced` 为真时不受这两条与速度的限制
 */
export function arrange(
  from: AnalysedTrack,
  to: AnalysedTrack,
  position: number,
  end: number,
  forced = false,
): Arrangement | null {
  const reach = forced ? ANY_TEMPO : undefined;
  const now = Math.max(0, position - from.offset - PLANNER_LEAD_S) * 1000;
  const found = plan(from, to, now, reach);
  if (!found || (found.source !== 'BeatMatched' && found.source !== 'Smart')) return null;
  const leaveAt = found.outgoingStartMs / 1000 + from.offset;
  const enterFrom = found.incomingStartMs / 1000 + to.offset;
  const gone = found.outgoingEndMs / 1000 + from.offset;
  if (leaveAt < position || enterFrom < 0 || end - gone > MOST_CUT_S) return null;
  const spans = {
    from: { start: leaveAt, length: found.outgoingSpanMs / 1000 },
    to: { start: enterFrom, length: found.incomingSpanMs / 1000 },
  };
  if (!forced && (from.heard || to.heard))
    if (!found.styleName.startsWith(FILTER_STYLES) || !meets(from, to, spans)) return null;
  return {
    style: found.styleName,
    ...spans,
    plan: { decision: found.decision, source: found.source },
  };
}

/** 渲染出的下一首比原声晚多少帧。`at` 是渲染结果里的终点，`until` 是它对应的原声位置 */
function phaseOf(mixed: Stereo, at: number, raw: Stereo, until: number, rate: number): number {
  const frames = Math.round(PHASE_S * rate);
  const mono = ([left, right]: Stereo, i: number) => (left[i] ?? 0) + (right[i] ?? 0);
  const ours = Float32Array.from({ length: frames }, (_, i) => mono(mixed, at - frames + i));
  const theirs = Float32Array.from({ length: frames + 2 * PHASE_REACH }, (_, i) =>
    mono(raw, until - frames - PHASE_REACH + i),
  );
  const power = (list: Float32Array) => list.reduce((sum, x) => sum + x * x, 0);
  const ourPower = power(ours);
  let [late, alike] = [0, PHASE_ALIKE];
  for (let lag = -PHASE_REACH; lag <= PHASE_REACH; lag += 1) {
    const window = theirs.subarray(PHASE_REACH - lag, PHASE_REACH - lag + frames);
    let both = 0;
    for (let i = 0; i < frames; i += 1) both += (ours[i] ?? 0) * (window[i] ?? 0);
    const score = both / Math.sqrt(ourPower * power(window) + 1e-12);
    if (score > alike) [late, alike] = [lag, score];
  }
  return late;
}

/**
 * 渲染排好的过渡，改写 `from` 与 `to`。它们分别从两段的开头起，`to` 在那一段之后还要多备一些，供上一首的混响叠在上面，
 * 也供下一首回到原来的音量。
 * 两端渐变到原声，宿主接回时听不出接缝。渲染不出时为 null
 */
export function blend(
  arrangement: Arrangement,
  rate: number,
  from: Stereo,
  to: Stereo,
  { leaving, entering, settling }: Balance,
): Blend | null {
  const framesOf = (seconds: number) => Math.round(seconds * rate);
  const cut = ([left, right]: Stereo, length: number): Stereo => [
    left.subarray(0, length),
    right.subarray(0, length),
  ];
  const inFrames = framesOf(arrangement.to.length);
  glide(from, 0, leaving, 0, framesOf(arrangement.from.length));
  glide(to, entering, entering);
  const mixed = render(
    arrangement.plan,
    rate,
    cut(from, framesOf(arrangement.from.length)),
    cut(to, inFrames),
  );
  if (!mixed) return null;
  // 下一首那一路到这里为止，再往后只有上一首的混响，由原声接着
  const handover = framesOf(mixed.meta.incomingDelaySec) + mixed.meta.bFrames;
  const stretched = arrangement.plan.source === 'BeatMatched';
  const late = stretched ? phaseOf([mixed.left, mixed.right], handover, to, inFrames, rate) : 0;
  const crossed = stretched ? handover : Math.max(handover, mixed.frames);
  const frames = crossed + framesOf(settling);
  const seam = framesOf(SEAM_S);
  const channels = ([mixed.left, mixed.right] as const).map((wet, channel) => {
    const out = new Float32Array(frames);
    out.set(wet.subarray(0, crossed));
    const [before, after] = [from[channel], to[channel]];
    for (let i = 0; i < seam; i += 1) {
      const into = i / seam;
      out[i] = (before?.[i] ?? 0) * (1 - into) + (out[i] ?? 0) * into;
      if (!stretched) continue;
      const at = handover - seam + i;
      const raw = after?.[inFrames - late - seam + i] ?? 0;
      out[at] = (out[at] ?? 0) * (1 - into) + raw * into;
    }
    for (let i = handover; i < frames; i += 1)
      out[i] = (out[i] ?? 0) + (after?.[inFrames - late + i - handover] ?? 0);
    return out;
  });
  const [left, right] = channels;
  if (!left || !right) return null;
  // 先限幅再恢复音量：此时上限按调过的音量算，恢复之后再限会削掉原声的高峰，接回处就对不上
  limit([left, right], rate, Math.max(1, peakOf(from), peakOf(to)));
  glide([left, right], 0, -entering, crossed);
  return {
    channels: [left, right],
    enterAt: arrangement.to.start + (inFrames - late + frames - handover) / rate,
    switchAt: handover / rate / 2,
    settling,
  };
}
