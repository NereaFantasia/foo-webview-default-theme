import { log } from '../../diagnostics/eventLog.ts';
import type { BeatTrack } from '../tempo/beatTracker.ts';
import { DRUM_HOP, HIGH_HZ } from '../tempo/drumSpectrum.ts';
import {
  SAME_HIT_SECONDS,
  relativeHits,
  type BandEnergies,
  type DrumHits,
} from '../tempo/onsetEnvelope.ts';
import type { PcmPiece } from '../waveform/segmentedBands.ts';
import { ANALYSIS_SAMPLE_RATE as RATE } from '../waveform/waveformBands.ts';
import type { AnalysisReply } from './drumWorker.ts';

/** 块边界按两帧对齐。两侧各留约 650 毫秒，覆盖局部响度、选峰和频谱窗的上下文 */
const BLOCK = 6144 * DRUM_HOP;
const MARGIN = 112 * DRUM_HOP;
/** 按较低采样率的 8 个周期取插值核半径 */
const RADIUS = 8;

async function pause(signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  signal.throwIfAborted();
}

/**
 * Web Audio 直接降采样可能只读隔点的样本，漏掉恰好落在两点之间的窄脉冲。
 * 先按目标带宽低通，用对称的加窗 sinc 插值，不引入滤波延迟。系数按小数采样位置复用
 */
async function resample(samples: Float32Array, rate: number, start: number, signal: AbortSignal) {
  const stride = rate / RATE;
  const radius = Math.ceil(RADIUS * Math.max(1, stride));
  const cutoff = 0.9 / Math.max(1, stride);
  const phases = 128;
  const kernels = Array.from({ length: phases + 1 }, (_, phase) => {
    const taps = new Float32Array(2 * radius);
    let sum = 0;
    for (let k = 0; k < taps.length; k += 1) {
      const offset = k - radius + 1 - phase / phases;
      const x = Math.PI * cutoff * offset;
      const window = 0.5 + 0.5 * Math.cos((Math.PI * offset) / radius);
      taps[k] = window * (x === 0 ? 1 : Math.sin(x) / x);
      sum += taps[k];
    }
    for (let k = 0; k < taps.length; k += 1) taps[k] /= sum;
    return taps;
  });
  // 原始帧与目标帧均从曲首计数，非整数秒的分界不重置插值相位
  const inputStart = Math.round(start * rate);
  const outputStart = Math.round(start * RATE);
  const count = Math.round((inputStart + samples.length) / stride) - outputStart;
  const output = new Float32Array(Math.max(0, count));
  let since = performance.now();
  for (let i = 0; i < output.length; i += 1) {
    if (i % 8192 === 0 && performance.now() - since > 6) {
      await pause(signal);
      since = performance.now();
    }
    const at = ((outputStart + i) * rate) / RATE - inputStart;
    const base = Math.floor(at);
    const taps = kernels[Math.round((at - base) * phases)];
    const first = base - radius + 1;
    const end = Math.min(taps.length, samples.length - first);
    let value = 0;
    for (let k = Math.max(0, -first); k < end; k += 1) value += samples[first + k] * taps[k];
    output[i] = value;
  }
  return output;
}

/** 宿主交回原采样率时，预滚也参与转换 */
async function mono({ audio, start }: PcmPiece, signal: AbortSignal): Promise<Float32Array> {
  if (audio.numberOfChannels !== 1) {
    const context = new OfflineAudioContext(1, audio.length, audio.sampleRate);
    const source = context.createBufferSource();
    source.buffer = audio;
    source.connect(context.destination);
    source.start();
    audio = await context.startRendering();
    signal.throwIfAborted();
  }
  const samples = audio.getChannelData(0);
  return audio.sampleRate === RATE ? samples : resample(samples, audio.sampleRate, start, signal);
}

const kernelMargin = (rate: number) => Math.ceil(RADIUS * Math.max(1, RATE / rate)) + 2;

/** 曲首和曲尾的补零也会在多个频段同时产生突变。半窗内的峰值要明显高于紧邻的半窗电平 */
const EDGE = 4 * DRUM_HOP;

function edgeStrike(samples: Float32Array, index: number, step: number): boolean {
  let peak = 0;
  let power = 0;
  for (let i = 0; i < EDGE; i += 1) {
    peak = Math.max(peak, Math.abs(samples[index + i * step]));
    power += samples[index + (i + EDGE) * step] ** 2;
  }
  return peak ** 2 > (6 * power) / EDGE;
}

/** 鼓点块和整曲找拍串行发送。挂起期间保留原缓冲，线程失败时仍能在页面上计算 */
function send(
  worker: Worker,
  input: Float32Array | BandEnergies,
  signal: AbortSignal,
): Promise<NonNullable<AnalysisReply>> {
  return new Promise((resolve, reject) => {
    const finish = (result: AnalysisReply) => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      if (result) resolve(result);
      else reject(new Error('无法取得节奏分析结果'));
    };
    const abort = () => finish(null);
    // 工作线程被运行时终止时可能没有错误事件，不能让波形和拍点一直等下去
    const timeout = setTimeout(abort, 30_000);
    worker.onmessage = (event: MessageEvent<AnalysisReply>) => {
      const data = event.data;
      if (data && typeof data === 'object' && 'track' in data) {
        finish(data.track === null || data.track?.beats instanceof Float64Array ? data : null);
        return;
      }
      if (
        data &&
        typeof data === 'object' &&
        'times' in data &&
        data.times instanceof Float64Array &&
        'strengths' in data &&
        data.strengths instanceof Float32Array &&
        data.times.length === data.strengths.length
      )
        finish({ times: data.times, strengths: data.strengths });
      else finish(null);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(null);
    };
    worker.onmessageerror = abort;
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (input instanceof Float32Array) {
        const copy = input.slice();
        worker.postMessage(copy, [copy.buffer]);
      } else {
        // 低频重音还要用到原始能量表，保留页面上的三列
        worker.postMessage(input);
      }
    } catch {
      finish(null);
    }
  });
}

/** 每首歌独立计算，解码段和频谱块可以错开。只保留当前块、相邻上下文和已经检出的稀疏起音 */
export function createDrumAnalysis(signal: AbortSignal) {
  let worker: Worker | undefined;
  let local = typeof Worker === 'undefined';
  let failed = false;
  let narrow = false;
  let buffer: Float32Array | undefined;
  let used = MARGIN;
  let start = 0;
  let tail = 0;
  const times: number[] = [];
  const strengths: number[] = [];

  function dispose(): void {
    signal.removeEventListener('abort', dispose);
    worker?.terminate();
    worker = undefined;
    buffer = undefined;
  }
  signal.addEventListener('abort', dispose, { once: true });

  async function detect(samples: Float32Array): Promise<DrumHits> {
    signal.throwIfAborted();
    if (!local) {
      try {
        worker ??= new Worker(new URL('./drumWorker.ts', import.meta.url), { type: 'module' });
        const result = await send(worker, samples, signal);
        if ('times' in result) return result;
        throw new Error('无法取得鼓点');
      } catch {
        signal.throwIfAborted();
        worker?.terminate();
        worker = undefined;
        local = true;
        log.warn('media', 'analysis.drumWorker');
      }
    }
    const { detectDrumTransients } = await import('../tempo/drumTransients.ts');
    signal.throwIfAborted();
    return detectDrumTransients(samples, () => pause(signal));
  }

  async function measure(block: Float32Array, count: number): Promise<void> {
    const hits = await detect(block);
    signal.throwIfAborted();
    for (let i = 0; i < hits.times.length; i += 1) {
      const at = Math.round(hits.times[i] * RATE) - MARGIN;
      // 居中的频谱窗会提前看到首击。只有曲首的左侧全是补零，后续块的左侧已在上一块记录
      if ((start > 0 && at < 0) || at >= count) continue;
      if (start === 0 && at < EDGE && count >= 2 * EDGE && !edgeStrike(block, MARGIN, 1)) continue;
      const remaining = block.length - MARGIN - at;
      if (
        remaining <= EDGE &&
        start + count >= 2 * EDGE &&
        !edgeStrike(block, block.length - 1, -1)
      )
        continue;
      const time = (start + Math.max(0, at)) / RATE;
      if (time - (times[times.length - 1] ?? -Infinity) <= SAME_HIT_SECONDS) continue;
      times.push(time);
      strengths.push(hits.strengths[i]);
    }
    start += count;
  }

  function fail(): void {
    failed = true;
    dispose();
    if (!signal.aborted) log.warn('media', 'analysis.drumDetails');
  }

  return {
    get failed() {
      return failed;
    },
    /** 已完成的区间终点、下一块所需的音频终点（秒）和鼓点快照。未满一块的样本留给后续分析 */
    progress() {
      return {
        through: start / RATE,
        next: (start + BLOCK + MARGIN) / RATE,
        blockSeconds: BLOCK / RATE,
        hits:
          narrow || failed || !start
            ? undefined
            : { times: Float64Array.from(times), strengths: Float32Array.from(strengths) },
      };
    },
    async add(piece: PcmPiece, from: number, to: number): Promise<void> {
      // 原采样率连高频段的下沿都覆盖不到时，整首只使用低频重音
      if (piece.audio.sampleRate <= 2 * HIGH_HZ) narrow = true;
      if (narrow || failed || signal.aborted) return;
      try {
        const samples = await mono(piece, signal);
        signal.throwIfAborted();
        const block = (buffer ??= new Float32Array(BLOCK + 2 * MARGIN));
        // 按曲目绝对帧号裁掉预滚。解码器晚起或提前结束时只在缺口补零，不移动后续鼓点
        const origin = Math.round(piece.start * RATE);
        const begin = Math.round(from * RATE);
        const end = Math.round(to * RATE);
        // 上段结尾的插值核缺少右侧样本。这几帧还在频谱块的上下文里，用本段预滚补齐
        const preroll = begin - origin;
        const margin = kernelMargin(piece.audio.sampleRate);
        if (tail && preroll >= tail + margin && preroll <= samples.length) {
          block.set(samples.subarray(preroll - tail, preroll), used - tail);
        }
        tail = piece.audio.sampleRate === RATE ? 0 : Math.min(margin, end - begin);
        for (let at = begin; at < end;) {
          const count = Math.min(end - at, block.length - used);
          const offset = at - origin;
          const first = Math.max(0, -offset);
          const last = Math.min(count, samples.length - offset);
          if (first > 0 || last < count) block.fill(0, used, used + count);
          if (last > first)
            block.set(samples.subarray(offset + first, offset + last), used + first);
          at += count;
          used += count;
          if (used === block.length) {
            await measure(block, BLOCK);
            block.copyWithin(0, BLOCK);
            used = 2 * MARGIN;
          }
        }
      } catch {
        fail();
      }
    },
    async finish(): Promise<DrumHits | undefined> {
      if (narrow || failed || !buffer) return undefined;
      try {
        if (used > MARGIN) await measure(buffer.subarray(0, used), used - MARGIN);
        return relativeHits({
          times: Float64Array.from(times),
          strengths: Float32Array.from(strengths),
        });
      } catch {
        fail();
        return undefined;
      }
    },
    /** 最后一块鼓点完成后才复用线程。undefined 交给页面续算，null 表示已算完但没有节拍 */
    async tempo(energies: BandEnergies): Promise<BeatTrack | null | undefined> {
      if (!worker || signal.aborted) return undefined;
      try {
        const result = await send(worker, energies, signal);
        if ('track' in result) return result.track;
      } catch {
        if (signal.aborted) return undefined;
      }
      log.warn('media', 'analysis.tempoWorker');
      return undefined;
    },
    dispose,
  };
}
