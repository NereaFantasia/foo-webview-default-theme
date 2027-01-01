import { log } from '../../diagnostics/eventLog.ts';
import type { PcmTrack } from '../analysis/trackAnalysis.ts';
import { yieldToMain } from '../waveform/segmentedBands.ts';
import { DR_BLOCK_SECONDS } from './drMeter.ts';
import { createMeasure, type MeasureJob, type MeasurePart } from './pcmMeasure.ts';
import type { MeasureReply, MeasureRequest } from './pcmWorker.ts';

/** 一段 PCM，每个声道一个平面，平面可能是共享缓冲上的视图。读完后须调用 `release()` */
export interface PcmPlanes {
  sampleRate: number;
  frames: number;
  truncated?: boolean;
  /** 实际起点，秒 */
  start?: number;
  planes: Float32Array[];
  release(): void;
}

/** 读取曲目在 `range`（秒）内原采样率、全部声道的 PCM。单首无法取得时返回 `null` */
export type PlanesSource = (
  track: PcmTrack,
  range: { start: number; end: number },
  signal: AbortSignal,
) => Promise<PcmPlanes | null>;

/** 采样率与声道数只用于确定段长，缺失时按 48 kHz 立体声估算 */
export interface DynamicsTrack extends PcmTrack {
  sampleRate?: number;
  channels?: number;
}

export const MAX_SEGMENT_SECONDS = 30;
export const MAX_SEGMENT_BYTES = 16 * 1024 * 1024;
/** Worker 被运行时终止时可能没有错误事件，超过这么久没有应答按失败处理，毫秒 */
const REPLY_TIMEOUT_MS = 30_000;

/**
 * 段长（秒）：3 s 的整数倍，使段界落在 DR 的块界上。段长不超过 30 s，一段的 float32 样本不超过 16 MiB。
 * 采样率或声道数不大于 0（宿主报告未知）时按 1 计算，段长取上限 30 s
 */
export function segmentSeconds(sampleRate = 48000, channels = 2): number {
  const perSecond = Math.max(1, sampleRate) * Math.max(1, channels) * 4;
  const blocks = Math.floor(MAX_SEGMENT_BYTES / perSecond / DR_BLOCK_SECONDS);
  return Math.min(MAX_SEGMENT_SECONDS, Math.max(1, blocks) * DR_BLOCK_SECONDS);
}

/** Worker 无法启动、出错或没有应答 */
class WorkerFailure extends Error {}

/** 接收一段并返回是否继续。`release` 提前归还共享缓冲，之后不能再读 `piece` */
type TakeSegment = (piece: PcmPlanes, release: () => void) => Promise<boolean>;

interface MeasureRun {
  readonly take: TakeSegment;
  finish(): Promise<MeasurePart | null>;
  dispose(): void;
}

export interface MeasureOptions {
  readonly track: DynamicsTrack;
  readonly source: PlanesSource;
  readonly signal: AbortSignal;
  readonly isCurrent?: () => boolean;
  /** 让出主线程，缺省为 `setTimeout(0)` */
  readonly pause?: (() => Promise<void>) | undefined;
  readonly onPart: (part: MeasurePart) => void;
}

/** 按段读完一首，逐段交给 `take`。读完返回 true；中止、取不到或 `take` 返回 false 时停下，返回 false */
async function eachSegment(
  { track, source, signal }: MeasureOptions,
  live: () => boolean,
  take: TakeSegment,
): Promise<boolean> {
  const duration = track.duration ?? 0;
  if (duration <= 0) return false;
  const step = segmentSeconds(track.sampleRate, track.channels);
  for (let start = 0; start < duration; start += step) {
    if (!live()) return false;
    let piece = await source(track, { start, end: Math.min(duration, start + step) }, signal);
    const release = () => {
      const previous = piece;
      piece = null;
      previous?.release();
    };
    if (!piece || !live()) {
      release();
      return false;
    }
    // 中止时立即归还共享缓冲：让出主线程期间页面可能进入休眠，下一步不一定会很快执行
    signal.addEventListener('abort', release, { once: true });
    try {
      if (!(await take(piece, release)) || !live()) return false;
    } finally {
      signal.removeEventListener('abort', release);
      release();
    }
  }
  return true;
}

/** 在页面上算：每 `DR_BLOCK_SECONDS` 秒一片，片与片之间让出主线程 */
function localRun(job: MeasureJob, options: MeasureOptions, live: () => boolean): MeasureRun {
  const measure = createMeasure(job);
  const pause = options.pause ?? yieldToMain;
  return {
    async take({ frames, sampleRate, planes }) {
      const slice = Math.max(1, Math.round(sampleRate * DR_BLOCK_SECONDS));
      for (let at = 0; at < frames; at += slice) {
        if (!measure.push(planes, sampleRate, at, Math.min(frames, at + slice))) return false;
        const part = measure.take();
        if (part) options.onPart(part);
        await pause();
        if (!live()) return false;
      }
      return true;
    },
    finish: () => Promise.resolve(measure.finish()),
    dispose() {},
  };
}

/** 在 Worker 里算：页面只把样本复制过去。中止时终止 Worker */
function workerRun(job: MeasureJob, options: MeasureOptions, live: () => boolean): MeasureRun {
  const { signal } = options;
  const pause = options.pause ?? yieldToMain;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./pcmWorker.ts', import.meta.url), { type: 'module' });
    worker.postMessage({ job } satisfies MeasureRequest);
  } catch (error) {
    throw new WorkerFailure('无法启动 Worker', { cause: error });
  }

  /** 中止时返回 null */
  function send(request: MeasureRequest, transfer: Transferable[] = []) {
    return new Promise<MeasureReply | null>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      };
      const abort = () => {
        settle();
        resolve(null);
      };
      const fail = () => {
        settle();
        reject(new WorkerFailure('Worker 没有答复'));
      };
      const timer = setTimeout(fail, REPLY_TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<MeasureReply>) => {
        settle();
        resolve(data);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        fail();
      };
      worker.onmessageerror = fail;
      worker.postMessage(request, transfer);
    });
  }

  return {
    async take(piece, release) {
      const planes: Float32Array<ArrayBuffer>[] = [];
      for (const plane of piece.planes) {
        planes.push(new Float32Array(plane));
        await pause();
        if (!live()) return false;
      }
      release();
      const { sampleRate } = piece;
      const buffers = planes.map((plane) => plane.buffer);
      const reply = await send({ sampleRate, planes }, buffers);
      if (reply?.part) options.onPart(reply.part);
      return reply?.ok === true;
    },
    finish: async () => (await send({ finish: true }))?.part ?? null,
    dispose: () => worker.terminate(),
  };
}

/**
 * 解码整首并算出 `job`，结果经 `onPart` 交出。整首算完返回 true；`signal` 中止、`isCurrent` 为假或取不到时返回 false。
 * 计算在 Worker 里进行，Worker 不可用时改在页面上从头分片计算
 */
export async function measurePcm(job: MeasureJob, options: MeasureOptions): Promise<boolean> {
  const live = () => !options.signal.aborted && options.isCurrent?.() !== false;
  async function attempt(open: typeof localRun): Promise<boolean> {
    const run = open(job, options, live);
    try {
      if (!(await eachSegment(options, live, run.take))) return false;
      const part = await run.finish();
      if (!live()) return false;
      if (part) options.onPart(part);
      return true;
    } finally {
      run.dispose();
    }
  }
  if (typeof Worker === 'undefined') return attempt(localRun);
  try {
    return await attempt(workerRun);
  } catch (error) {
    if (!(error instanceof WorkerFailure)) throw error;
    log.warn('media', 'analysis.pcmWorker', { kind: job.kind });
    return attempt(localRun);
  }
}
