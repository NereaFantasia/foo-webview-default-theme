import type { Track } from 'foo-webview-sdk';
import { atom, type Atom, type PrimitiveAtom } from 'jotai/vanilla';
import { log } from '../../diagnostics/eventLog.ts';
import { rejectionCode } from '../../diagnostics/hostFailures.ts';
import type { OnlineAnalysis } from '../../host/onlineAnalysis.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { onlineRefOf } from '../../playback/onlineTracks.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { analysisTrack, audioKeyOf } from '../../playback/audioMix.ts';
import type { AudioMix } from '../../server/musicMix.ts';
import { playbackConnectedAtom, playbackDurationAtom } from '../../playback/playerAtoms.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { Store } from '../../kit/store.ts';
import type { BeatTrack } from '../tempo/beatTracker.ts';
import { createDrumAnalysis } from './drumAnalysis.ts';
import { createProgressiveDrums } from './progressiveDrums.ts';
import { WAVEFORM_RESOLUTION } from '../waveform/fullWaveform.ts';
import {
  BANDS,
  accumulateEnergies,
  createEnergies,
  drumHits,
  framesPerSecond,
  onsetStrength,
  type DrumHits,
  type TrackDrums,
} from '../tempo/onsetEnvelope.ts';
import {
  analyseSegments,
  yieldToMain,
  type PcmPiece,
  type SegmentOptions,
} from '../waveform/segmentedBands.ts';
import { analyseTempo } from '../tempo/tempoSegments.ts';
import {
  ANALYSIS_SAMPLE_RATE,
  renderBands,
  type BandSignals,
  type WaveformBands,
} from '../waveform/waveformBands.ts';

export type WaveformBandsStatus = 'unavailable' | 'idle' | 'loading' | 'ready' | 'failed';

export interface PcmTrack {
  /** foobar2000 记录的路径（`file://`、`file-relative://` 或网址），用于区分本地媒体与网络流 */
  path: string;
  /** 传给宿主的曲目标识，分轨带 `|subsong:N` 后缀 */
  handle: string;
  /** 未能确认的混音为 null，普通文件省略 */
  actualMix?: AudioMix | null;
  /** 由实际编码版本决定的响度存档键，仅当前打开的 Apple 歌曲可用 */
  dynamicsKey?: string;
  /** 时长（秒），用于分段与分窗。缺失或不大于 0 时，该曲目视为无法分析 */
  duration?: number;
}

/** 整个页面都无法取得 PCM，如没有宿主或运行时不支持共享缓冲。仅单首无法取得时，来源返回 `null` */
export class PcmUnavailableError extends Error {
  constructor(message = 'PCM is not available in this page') {
    super(message);
    this.name = 'PcmUnavailableError';
  }
}

/** 读取曲目在 `range`（秒）内的 PCM，`signal` 中止时放弃。单首无法取得时（网络流、无法解码）返回 `null` */
export type PcmSource = (
  track: PcmTrack,
  range: { start: number; end: number },
  signal: AbortSignal,
) => Promise<PcmPiece | null>;

export type TrackAnalysisDeps = Pick<SegmentOptions, 'render' | 'segmentSeconds' | 'pause'> & {
  beats?: typeof analyseTempo;
};

export interface TrackAnalysisModel {
  readonly status: WaveformBandsStatus;
  /** 当前曲目的分频结果，尚未得到时为 `null` */
  readonly bands: WaveformBands | null;
  /** 当前曲目的逐拍结果。尚未得到或无法跟踪节拍时为 `null`，节拍显著度是否足够由调用方判断 */
  readonly beats: BeatTrack | null;
  /** 当前曲目的鼓点，尚未得到时为 `null` */
  readonly drums: TrackDrums | null;
}

/** 一首算成功的整轨分析结果 */
export interface AnalysisResult {
  readonly bands: WaveformBands;
  readonly beats: BeatTrack | null;
  readonly drums: TrackDrums | null;
}

/** 落盘的结果缓存：取数前先查，算成功后存 */
export interface ResultCache<T> {
  /** 这一首存着的结果（没存过为 `null`）与存的入口；这一首不能缓存或读不出时答 `null`。不拒绝 */
  open(
    track: PcmTrack,
    signal: AbortSignal,
  ): Promise<{ readonly value: T | null; save(value: T): void } | null>;
}

export interface TrackAnalysisOptions {
  /** 调用方是否需要结果：所选画法使用分频，或画面上有 BPM 格时为真 */
  wanted: Atom<boolean>;
  /** 为 `null` 时状态始终为 `unavailable` */
  source: PcmSource | null;
  /** 分析哪一首，缺省是正在播放的 */
  track?: Atom<Track | null>;
  /** 结果写到哪里，缺省是 `trackAnalysisAtom`。同时启动两份时各给各的 */
  state?: PrimitiveAtom<TrackAnalysisModel>;
  cache?: ResultCache<AnalysisResult>;
  /** 仅当前播放的共享分析需要跟随播放位置。其他曲目的读取不使用播放器进度 */
  playback?: { mode: Atom<OnlineAnalysis>; whole: Atom<boolean> };
  deps?: TrackAnalysisDeps;
}

export interface TrackAnalysisService {
  dispose(): void;
}

interface Result {
  key: string;
  bands: WaveformBands | null;
  beats: BeatTrack | null;
  drums: TrackDrums | null;
}

/**
 * 整轨分析与量表读数（`trackDynamics.ts`）的耗时达到该值（毫秒）时写入运行日志。
 * 计算期间格子显示 `—`，界面上无法区分仍在计算还是已经失败
 */
export const SLOW_ANALYSIS_MS = 30_000;

export const createAnalysisState = () =>
  atom<TrackAnalysisModel>({ status: 'unavailable', bands: null, beats: null, drums: null });
const sharedState = createAnalysisState();
// 按 store 记录进行中的离线渲染。离线渲染无法中断，退出视图后重新进入也须等它结束。渲染完成即删除记录，不缓存音频
const renderingByStore = new WeakMap<Store, Promise<BandSignals | void>>();

/** 平台的逐拍时间线只供当前播放使用，整轨缓存始终存本机分析结果 */
export const platformBeatTrackAtom = atom<BeatTrack | null>(null);

export const trackAnalysisAtom: Atom<TrackAnalysisModel> = atom((get) => {
  const state = get(sharedState);
  const beats = get(platformBeatTrackAtom);
  return beats ? { ...state, beats } : state;
});

/** 在线曲目的时长可能先由播放状态给出，随后才补进曲目信息。只给正在播放的曲目补时长 */
export const playingAnalysisTrackAtom = atom((get) => {
  const track = get(currentTrackAtom);
  if (!track || track.duration > 0) return track;
  const duration = get(playbackDurationAtom);
  return duration > 0 ? { ...track, duration } : track;
});

/** 预设场景的元素按此键经借还登记处借用整轨分析，借着时分析当前曲目。图纸场景由页面直接启动，不使用此键 */
export const trackAnalysisKey = serviceKey<TrackAnalysisService>('trackAnalysis');

const modelOf = (status: WaveformBandsStatus, result: Result | null): TrackAnalysisModel => ({
  status,
  bands: result?.bands ?? null,
  beats: result?.beats ?? null,
  drums: result?.drums ?? null,
});

/**
 * 启动整轨分析：按段读取一遍 PCM 并分频，同时得出整轨波形的分频结果、逐拍拍点（变速曲逐段计算，见 `tempoSegments.ts`）与鼓点
 *
 * 宿主已连接且 `wanted` 为真时，为 `track`（缺省是当前曲目）计算结果，编辑标签不触发重算。
 * 换曲、断开连接、`wanted` 变化或释放时，中止进行中的取数并丢弃未完成的结果。
 * 服务只保留最近算完的一首（包括解码失败），当前曲目与它相同时直接沿用。缺少时长的曲目在时长补齐后再分析。
 * 给了 `cache` 时取数前先查，命中就不取数；只存算成功的结果。
 *
 * 没有来源，或来源报告整个页面都无法取得 PCM（`PcmUnavailableError`）时，状态为 `unavailable`，整轨波形据此不打开画法菜单。
 * 出现 `PcmUnavailableError` 后，本实例不再请求 PCM。
 * 取数失败、页面无法取得 PCM 与分析过慢都写入运行日志，字段不含曲目路径与标题
 */
export function startTrackAnalysis(
  store: Store,
  options: TrackAnalysisOptions,
): TrackAnalysisService {
  const {
    source,
    wanted,
    cache,
    playback,
    track = playingAnalysisTrackAtom,
    state: stateAtom = sharedState,
  } = options;
  const trackAtom = analysisTrack(track);
  const {
    beats: findBeats = analyseTempo,
    render = renderBands,
    ...segmentDeps
  } = options.deps ?? {};
  const pause = segmentDeps.pause ?? yieldToMain;
  store.set(stateAtom, modelOf(source ? 'idle' : 'unavailable', null));
  let token = 0;
  let inflight: AbortController | null = null;
  let unavailable = source === null;
  let disposed = false;
  let last: Result | null = null;
  let awaitingDuration = false;
  // 上一次处理的输入，尚未处理时为 null
  let input: { key: string; want: boolean; mode?: OnlineAnalysis; handle?: string } | null = null;

  function stop(): void {
    token += 1;
    inflight?.abort();
    inflight = null;
  }

  // 分频与原采样率回退后的转换都可能有无法中断的离线渲染
  async function renderingStep<T extends BandSignals | void>(rendering: Promise<T>): Promise<T> {
    renderingByStore.set(store, rendering);
    try {
      return await rendering;
    } finally {
      if (renderingByStore.get(store) === rendering) renderingByStore.delete(store);
    }
  }

  async function load(target: PcmTrack, key: string, id: number, from: PcmSource): Promise<void> {
    const startedAt = performance.now();
    const controller = new AbortController();
    inflight = controller;
    // 没有缓存时第一段取数同步发出
    const entry = cache ? await cache.open(target, controller.signal) : null;
    if (id !== token) return;
    if (entry?.value) {
      inflight = null;
      last = { key, ...entry.value };
      store.set(stateAtom, modelOf('ready', last));
      return;
    }
    // 查缓存期间，同一首在线曲目可能补齐时长或换了地址。按最新的曲目信息分段和解码
    const current = store.get(trackAtom);
    if (!current || !(current.duration > 0)) {
      inflight = null;
      awaitingDuration = true;
      store.set(stateAtom, modelOf('failed', null));
      return;
    }
    const mode =
      playback && trackOrigin(current.path) === 'online' ? store.get(playback.mode) : null;
    if (mode === 'off') {
      inflight = null;
      store.set(stateAtom, modelOf('idle', null));
      return;
    }
    const { duration, sampleRate: rate } = current;
    const energies = createEnergies(duration, ANALYSIS_SAMPLE_RATE);
    const percussion = createDrumAnalysis(controller.signal);
    const renderPiece = (audio: AudioBuffer) => renderingStep(render(audio));
    const progress =
      playback && onlineRefOf(current.path)?.platform === 'am'
        ? createProgressiveDrums(
            {
              store,
              whole: mode === 'segments' ? playback.whole : atom(true),
              duration,
              windows: WAVEFORM_RESOLUTION,
              track: current,
              source: from,
              signal: controller.signal,
              render: renderPiece,
              publish(drums) {
                if (id === token)
                  store.set(stateAtom, { status: 'loading', bands: null, beats: null, drums });
              },
            },
            percussion,
          )
        : null;
    let details: DrumHits | undefined;
    let workerBeats: BeatTrack | null | undefined;
    let result: WaveformBands | null;
    try {
      result = await analyseSegments(
        progress?.read ?? ((range) => from(current, range, controller.signal)),
        duration,
        WAVEFORM_RESOLUTION,
        {
          ...segmentDeps,
          segments: progress?.segments,
          isCurrent: () => id === token,
          render: renderPiece,
          onSegment: async (signals, piece, start, end) => {
            if (!energies) return;
            const { sampleRate } = piece.audio;
            for (const band of BANDS) {
              accumulateEnergies(signals, sampleRate, piece.start, start, end, energies, [band]);
              await pause();
              if (id !== token) return;
            }
            await renderingStep(percussion.add(piece, start, end));
            if (progress && id === token) await progress.accept(piece, start, end, energies);
          },
        },
      );
      if (result && id === token) {
        details = await percussion.finish();
        if (energies && findBeats === analyseTempo && id === token) {
          workerBeats = await percussion.tempo(energies);
        }
      }
    } catch (error) {
      if (id !== token) return;
      if (error instanceof PcmUnavailableError) {
        log.warn('host', 'analysis.unavailable', { rate, reason: error.message });
        unavailable = true;
        inflight = null;
        store.set(stateAtom, modelOf('unavailable', null));
        return;
      }
      log.warn('host', 'analysis.failed', { code: rejectionCode(error), rate });
      result = null;
    } finally {
      progress?.dispose();
      percussion.dispose();
    }
    if (id !== token) return;
    inflight = null;
    // 线程不可用时在页面分批找拍。已经确定没有节拍的曲目不再重算
    let beatTrack = workerBeats ?? null;
    let complete = !percussion.failed;
    if (workerBeats === undefined && result && energies) {
      try {
        beatTrack = await findBeats(onsetStrength(energies), framesPerSecond(energies.sampleRate), {
          energies,
          isCurrent: () => id === token,
        });
      } catch (error) {
        if (id !== token) return;
        complete = false;
        log.warn('media', 'analysis.tempoFailed', { code: rejectionCode(error) });
      }
    }
    if (id !== token) return;
    const ms = Math.round(performance.now() - startedAt - (progress?.waitingMs ?? 0));
    if (ms >= SLOW_ANALYSIS_MS) log.warn('host', 'analysis.slow', { ms, rate });
    const drums = result && energies ? drumHits(energies, details) : null;
    const computed = { key, bands: result, beats: beatTrack, drums };
    // 不完整的结果仅供当次使用，重新进入同一首时仍可重试
    last = complete ? computed : null;
    if (result && complete) entry?.save({ bands: result, beats: beatTrack, drums });
    store.set(stateAtom, modelOf(result ? 'ready' : 'failed', computed));
  }

  function follow(): void {
    if (disposed) return;
    const track = store.get(trackAtom);
    const key = audioKeyOf(track);
    const want = store.get(playbackConnectedAtom) && store.get(wanted);
    const online = playback && track && trackOrigin(track.path) === 'online';
    const mode = online ? store.get(playback.mode) : undefined;
    const handle = online ? track.handle : undefined;
    const durationReady = awaitingDuration && (track?.duration ?? 0) > 0;
    if (
      input?.key === key &&
      input.want === want &&
      input.mode === mode &&
      input.handle === handle &&
      !durationReady
    )
      return;
    if ((input?.mode !== mode || input?.handle !== handle) && !last?.bands) last = null;
    input = { key, want, mode, handle };
    awaitingDuration = false;
    if (!source || unavailable) return;
    stop();
    if (last?.key === key) {
      store.set(stateAtom, modelOf(last.bands ? 'ready' : 'failed', last));
      return;
    }
    if (!want || !key || !track) {
      store.set(stateAtom, modelOf('idle', null));
      return;
    }
    store.set(stateAtom, modelOf('loading', null));
    const rendering = renderingByStore.get(store);
    if (rendering) {
      // 离线渲染无法中断。当前段渲染结束前不开始新的解码，结束后只为届时仍需要的曲目重新计算
      const id = token;
      const resume = () => {
        if (disposed || id !== token) return;
        input = null;
        follow();
      };
      void rendering.then(resume, resume);
      return;
    }
    void load(track, key, token, source);
  }

  // 先订阅，再读取初值
  const offs = [
    store.sub(trackAtom, follow),
    store.sub(playbackConnectedAtom, follow),
    store.sub(wanted, follow),
  ];
  if (playback) offs.push(store.sub(playback.mode, follow));
  follow();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      for (const off of offs.splice(0)) off();
      last = null;
      store.set(stateAtom, modelOf(unavailable ? 'unavailable' : 'idle', null));
    },
  };
}
