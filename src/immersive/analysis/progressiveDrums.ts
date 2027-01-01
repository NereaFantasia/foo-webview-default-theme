import type { Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import { playbackAtom } from '../../playback/playback.ts';
import {
  ONSET_HOP,
  accumulateEnergies,
  createEnergies,
  drumHits,
  type BandEnergies,
  type DrumHits,
  type TrackDrums,
} from '../tempo/onsetEnvelope.ts';
import { PREROLL_SECONDS, type BandSegment, type PcmPiece } from '../waveform/segmentedBands.ts';
import { ANALYSIS_SAMPLE_RATE as RATE, type BandSignals } from '../waveform/waveformBands.ts';
import { createDrumAnalysis } from './drumAnalysis.ts';
import type { PcmSource, PcmTrack } from './trackAnalysis.ts';

const FIRST_SECONDS = 8;
// 段尾缺少选峰和频谱窗的右侧样本，留给下一段确认
const CONTEXT = 0.75;
const LEAD = 3;
const JUMP = 1;
type Detector = ReturnType<typeof createDrumAnalysis>;

interface Options {
  store: Store;
  whole: Atom<boolean>;
  duration: number;
  windows: number;
  track: PcmTrack;
  source: PcmSource;
  signal: AbortSignal;
  render(audio: AudioBuffer): Promise<BandSignals>;
  publish(drums: TrackDrums | null): void;
}

/** 首段只取几秒，后续按鼓点块和右侧上下文确定分段位置。整轨波形仍沿用原来的窗界 */
function plan(
  duration: number,
  windows: number,
  next: number,
  blockSeconds: number,
): BandSegment[] {
  const seconds = duration / windows;
  const pieces: BandSegment[] = [];
  let first = 0;
  while (first < windows) {
    const edge =
      first === 0
        ? Math.max(1, Math.floor(FIRST_SECONDS / seconds))
        : Math.ceil((next + (pieces.length - 1) * blockSeconds) / seconds);
    const last = Math.min(windows, Math.max(first + 1, edge));
    pieces.push({
      firstWindow: first,
      windowCount: last - first,
      start: Math.max(0, first * seconds - PREROLL_SECONDS),
      end: last === windows ? duration : last * seconds,
    });
    first = last;
  }
  return pieces;
}

interface Coverage {
  from: number;
  to: number;
  drums: TrackDrums;
}

/** 只核对该段负责的区间。起点和帧数分别取整，允许两帧误差 */
function checkSpan(piece: PcmPiece, from: number, to: number) {
  const { sampleRate, length } = piece.audio;
  const tolerance = 2 / sampleRate;
  if (piece.start > from + tolerance || piece.start + length / sampleRate + tolerance < to)
    throw new Error('解码样本未覆盖分析区间');
}

/** 截取可信区间，时刻换算到整首曲目的时间轴 */
function within(hits: DrumHits, offset: number, from: number, to: number): DrumHits {
  let first = 0;
  let end = hits.times.length;
  while (first < end && hits.times[first] + offset < from) first++;
  while (end > first && hits.times[end - 1] + offset >= to) end--;
  const times = hits.times.subarray(first, end);
  return {
    times: offset ? times.map((t) => t + offset) : times,
    strengths: hits.strengths.subarray(first, end),
  };
}

function coverage(
  low: BandEnergies,
  details: DrumHits | undefined,
  offset: number,
  from: number,
  to: number,
): Coverage {
  const drums: TrackDrums = {
    ...within(drumHits(low), offset, from, to),
    ...(details && { details: within(details, offset, from, to) }),
  };
  return { from, to, drums };
}

/** 首段与跳转落点不足一个频谱块。单独结算这一小段，保留整轨分析的块边界和未完成的样本 */
async function excerpt(piece: PcmPiece, span: number, signal: AbortSignal) {
  const detector = createDrumAnalysis(signal);
  try {
    await detector.add({ audio: piece.audio, start: 0 }, 0, span);
    return await detector.finish();
  } finally {
    detector.dispose();
  }
}

/**
 * 整轨分析只按顺序累加。跳到尚未覆盖的位置时，先用落点附近的短段提供鼓点，
 * 不把跨过的区间当作静音，也不把临时结果交给整轨缓存
 */
export function createProgressiveDrums(options: Options, detector: Detector) {
  const { store, whole, duration, track, source, signal, render, publish } = options;
  const single = duration <= FIRST_SECONDS + CONTEXT;
  const { next, blockSeconds } = detector.progress();
  const position = () => Math.max(0, Math.min(duration, store.get(playbackAtom).position));
  const contains = (part: Coverage | undefined, at: number) =>
    part !== undefined && part.from <= at && at < part.to;
  let prefix: Coverage | undefined;
  let local: Coverage | undefined;
  let lastPosition = position();
  let priority: number | undefined =
    !single && lastPosition > FIRST_SECONDS / 2 ? lastPosition : undefined;
  let pendingFrom: number | undefined;
  let reading: AbortController | undefined;
  let wake: (() => void) | undefined;
  let waitingMs = 0;
  let cost = 0;
  let disposed = false;

  function follow() {
    if (single) return;
    const at = position();
    const jumped = Math.abs(at - lastPosition) > JUMP;
    lastPosition = at;
    // 回拖可能仍在上一段内。此时保留上一段，放弃从更晚位置开始的续读
    const beforeRead = pendingFrom !== undefined && at < pendingFrom;
    if (
      !signal.aborted &&
      (jumped || beforeRead || (local && at < local.from)) &&
      !contains(local, at)
    ) {
      local = undefined;
      priority = contains(prefix, at) || at <= JUMP ? undefined : at;
      reading?.abort();
      publish(priority === undefined ? (prefix?.drums ?? null) : null);
    } else if (beforeRead) {
      reading?.abort();
    }
    wake?.();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    reading?.abort();
    wake?.();
    offClock();
    offWhole();
    signal.removeEventListener('abort', dispose);
  }

  const offClock = store.sub(playbackAtom, follow);
  const offWhole = store.sub(whole, () => wake?.());
  signal.addEventListener('abort', dispose, { once: true });

  async function waitForProgress() {
    const start = performance.now();
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
    wake = undefined;
    waitingMs += performance.now() - start;
  }

  async function near(at: number, extend: boolean, stop: AbortSignal) {
    // 按起音帧对齐，拖动后同一处敲击在新旧时间轴上仍落在同一帧
    const start = Math.max(0, (Math.floor(((at - CONTEXT) * RATE) / ONSET_HOP) * ONSET_HOP) / RATE);
    const end = Math.min(duration, start + (extend ? blockSeconds : FIRST_SECONDS));
    const issued = performance.now();
    const piece = await source(track, { start, end }, stop);
    if (!piece || stop.aborted) return null;
    checkSpan(piece, at, end);
    cost = (performance.now() - issued) / 1000 / (end - start);
    const span = end - piece.start;
    const energy = createEnergies(span, RATE);
    if (!energy) return null;
    const bands = await render(piece.audio);
    if (stop.aborted) return null;
    accumulateEnergies(bands, piece.audio.sampleRate, 0, 0, span, energy, ['low']);
    const details = await excerpt(piece, span, stop);
    if (stop.aborted) return null;
    return coverage(energy, details, piece.start, at, end === duration ? end : end - CONTEXT);
  }

  return {
    segments: single
      ? [{ firstWindow: 0, windowCount: options.windows, start: 0, end: duration }]
      : plan(duration, options.windows, next, blockSeconds),
    get waitingMs() {
      return waitingMs;
    },
    async read(range: { start: number; end: number }): Promise<PcmPiece | null> {
      while (!signal.aborted) {
        const at = position();
        const full = single || store.get(whole);
        const playing = store.get(playbackAtom).state === 'playing';
        const part = local ?? prefix;
        // 高采样率或慢连接多留一次取样的时间，最多提前十秒
        const span = local ? blockSeconds : range.end - range.start;
        const lead = Math.max(LEAD, Math.min(10, cost * span * 1.5));
        const due = !part || (part.to < duration && part.to - at <= lead);
        const extend = local && due && playing && priority === undefined;
        if (priority === undefined && !full && (!playing || !due)) {
          await waitForProgress();
          continue;
        }
        const request = new AbortController();
        reading = request;
        const stop = AbortSignal.any([signal, request.signal]);
        try {
          if (priority !== undefined || extend) {
            const focus = priority ?? at;
            pendingFrom = focus;
            priority = undefined;
            const result = await near(focus, !!extend, stop);
            if (stop.aborted) continue;
            if (!result) return null;
            local = result;
            publish(result.drums);
            continue;
          }
          const lastRead = performance.now();
          const piece = await source(track, range, stop);
          if (stop.aborted) continue;
          if (piece)
            checkSpan(piece, range.start === 0 ? 0 : range.start + PREROLL_SECONDS, range.end);
          cost = (performance.now() - lastRead) / 1000 / (range.end - range.start);
          return piece;
        } catch (error) {
          if (!stop.aborted) throw error;
        } finally {
          reading = undefined;
          pendingFrom = undefined;
        }
      }
      return null;
    },
    async accept(piece: PcmPiece, from: number, to: number, energy: BandEnergies) {
      if (signal.aborted || to >= duration) return;
      const snapshot = detector.progress();
      const details = from === 0 ? await excerpt(piece, to, signal) : snapshot.hits;
      if (signal.aborted) return;
      const frames = Math.floor((to * RATE) / ONSET_HOP);
      // 只用读过的能量估计响度，避免尚未解码的零值影响安静段的力度
      const known = {
        sampleRate: RATE,
        low: energy.low.subarray(0, frames),
        mid: energy.mid.subarray(0, frames),
        high: energy.high.subarray(0, frames),
      };
      const through = snapshot.through || to - CONTEXT;
      prefix = coverage(known, details, 0, 0, Math.min(to - CONTEXT, through));
      if (contains(prefix, position())) {
        priority = undefined;
        local = undefined;
        publish(prefix.drums);
      } else if (!local && priority === undefined) {
        publish(prefix.drums);
      }
    },
    dispose,
  };
}
