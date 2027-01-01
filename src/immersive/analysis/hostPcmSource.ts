import { PcmDecodeError, fb, type DecodePcmOptions } from 'foo-webview-sdk/bridge';
import {
  analysisPlan,
  DEFAULT_ONLINE_ANALYSIS,
  type AnalysisPlan,
  type OnlineAnalysis,
} from '../../host/onlineAnalysis.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { holdOnlineTrack, type HoldTrack } from '../../server/holdTrack.ts';
import { isSilentOpen } from '../../server/onlineAddress.ts';
import { PcmUnavailableError, type PcmSource, type PcmTrack } from './trackAnalysis.ts';
import type { PlanesSource } from '../gauges/pcmRun.ts';
import { ANALYSIS_SAMPLE_RATE } from '../waveform/waveformBands.ts';

/**
 * 宿主 `audio.decodePcm` 的两种用法，都经共享缓冲交过来。整轨分频优先取
 * `ANALYSIS_SAMPLE_RATE` 的单声道，拷进 `AudioBuffer` 后立刻释放共享缓冲，避免同时占用多段内存
 * 量表（`hostFullRatePcm`）要原采样率、全部声道。解码在宿主的后台线程里跑，不停 fb2k 的主线程
 *
 * 路径交 `track.handle`：分轨自带 `|subsong:N`，宿主按后缀取那一轨；不另传 `cueIndex`，曲目的 `subsong`
 * 是解码器给的标识，不一定是序号。电台流没有整轨，不取；在线曲目按用户的选择取（`analysisPlan`）：解码前先通知
 * 后端预取整首（`holdOnlineTrack`），或按段读取，或不取。`signal` 原样交给 SDK，中止时由它取消宿主那边的任务
 * 宿主接受任务后才有 `taskId`。在此之前的 `NOT_SUPPORTED` 表示页面无法接收共享缓冲，
 * 任务执行期间的同一错误码可能只表示重采样器无法完成这次转换
 */

/** 用到的 `PcmBuffer` 那几项；SDK 的 `PcmBuffer` 按结构满足它 */
export interface DecodedPcm {
  readonly sampleRate: number;
  readonly channels: number;
  readonly frames: number;
  readonly truncated?: boolean;
  /** 第一帧在曲目里的时刻（秒），宿主按实际生效的起点报 */
  readonly start: number;
  getChannelView(channel: number): Float32Array;
  toAudioBuffer(): AudioBuffer;
  release(): void;
}

export interface PcmHost {
  audio: { decodePcm(path: string, options?: DecodePcmOptions): Promise<DecodedPcm> };
}

/** 在线曲目怎么取：`mode` 每段解码前读一次当时的选择，缺省 `DEFAULT_ONLINE_ANALYSIS` */
export interface OnlineAccess {
  readonly mode?: () => OnlineAnalysis;
  readonly hold?: HoldTrack;
}

function planOf(track: PcmTrack, access: OnlineAccess): AnalysisPlan {
  return analysisPlan(track.path, (access.mode ?? (() => DEFAULT_ONLINE_ANALYSIS))());
}

async function decodeTrack(
  host: PcmHost,
  plan: AnalysisPlan,
  hold: HoldTrack,
  track: PcmTrack,
  range: { start: number; end: number },
  signal: AbortSignal,
  format: { sampleRate?: number; mono?: boolean },
): Promise<DecodedPcm> {
  if (plan === 'hold') await hold(track.handle, signal);
  signal.throwIfAborted();
  const pcm = await host.audio
    .decodePcm(track.handle, { start: range.start, end: range.end, ...format, signal })
    .catch((error: unknown) => {
      if (error instanceof PcmDecodeError && error.code === 'NOT_SUPPORTED' && !error.taskId) {
        throw new PcmUnavailableError(error.message);
      }
      throw error;
    });
  // 打不开的在线曲目解码得到的是代替它的静音，不能当成这首歌的分析结果存下
  if (
    trackOrigin(track.path) === 'online' &&
    isSilentOpen(pcm.start + pcm.frames / pcm.sampleRate)
  ) {
    pcm.release();
    throw new Error('在线曲目没有打开');
  }
  return pcm;
}

/** 整轨分频的来源：每段拷成 `AudioBuffer`，拷完就释放共享缓冲，拷贝出错也释放 */
export function createHostPcmSource(host: PcmHost = fb, access: OnlineAccess = {}): PcmSource {
  const hold = access.hold ?? holdOnlineTrack;
  // 一次整轨分析的各段共用同一曲目对象。转换失败后，余下各段直接取原采样率
  const nativeRate = new WeakSet<PcmTrack>();
  return async (track, range, signal) => {
    const plan = planOf(track, access);
    if (plan === 'skip') return null;
    signal.throwIfAborted();
    const native = nativeRate.has(track);
    let pcm: DecodedPcm;
    try {
      const format = native ? { mono: true } : { sampleRate: ANALYSIS_SAMPLE_RATE, mono: true };
      pcm = await decodeTrack(host, plan, hold, track, range, signal, format);
    } catch (error) {
      if (native || !(error instanceof PcmDecodeError) || error.code !== 'NOT_SUPPORTED')
        throw error;
      signal.throwIfAborted();
      nativeRate.add(track);
      // 预载通知已在首次解码前发出，重试同一区间时保留单声道和取消信号
      pcm = await decodeTrack(host, 'read', hold, track, range, signal, { mono: true });
    }
    try {
      signal.throwIfAborted();
      if (pcm.truncated || pcm.frames === 0) throw new Error('未取得完整的音频片段');
      return { audio: pcm.toAudioBuffer(), start: pcm.start };
    } finally {
      pcm.release();
    }
  };
}

/**
 * 量表的来源：原采样率、全部声道，按声道给共享缓冲上的视图，不拷贝；调用方读完调 `release()`，
 * 释放之后视图不能再读
 */
export function createHostFullRatePcm(host: PcmHost = fb, access: OnlineAccess = {}): PlanesSource {
  const hold = access.hold ?? holdOnlineTrack;
  return async (track, range, signal) => {
    const plan = planOf(track, access);
    if (plan === 'skip') return null;
    signal.throwIfAborted();
    const pcm = await decodeTrack(host, plan, hold, track, range, signal, {});
    try {
      signal.throwIfAborted();
      if (track.dynamicsKey && (pcm.truncated || pcm.frames === 0))
        throw new Error('响度分析没有获得完整的音频片段');
      return {
        sampleRate: pcm.sampleRate,
        frames: pcm.frames,
        truncated: pcm.truncated,
        start: pcm.start,
        planes: Array.from({ length: pcm.channels }, (_, channel) => pcm.getChannelView(channel)),
        release: () => pcm.release(),
      };
    } catch (error) {
      pcm.release();
      throw error;
    }
  };
}
