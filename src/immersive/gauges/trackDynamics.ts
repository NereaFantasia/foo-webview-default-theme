import type { Track } from 'foo-webview-sdk';
import { atom, type Atom, type PrimitiveAtom } from 'jotai/vanilla';
import { log } from '../../diagnostics/eventLog.ts';
import { rejectionCode } from '../../diagnostics/hostFailures.ts';
import type { OnlineAnalysis } from '../../host/onlineAnalysis.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { analysisTrack, audioKeyOf } from '../../playback/audioMix.ts';
import { playbackConnectedAtom } from '../../playback/playerAtoms.ts';
import type { Store } from '../../kit/store.ts';
import type { TrackDynamics } from './pcmMeasure.ts';
import { measurePcm, type DynamicsTrack, type PlanesSource } from './pcmRun.ts';
import {
  PcmUnavailableError,
  playingAnalysisTrackAtom,
  SLOW_ANALYSIS_MS,
  type ResultCache,
} from '../analysis/trackAnalysis.ts';

export type DynamicsStatus = 'unavailable' | 'idle' | 'loading' | 'ready' | 'failed';

export interface DynamicsModel {
  readonly status: DynamicsStatus;
  /** 这一首的读数，尚未算出或无法取得 PCM 时为 `null` */
  readonly result: TrackDynamics | null;
}

export interface TrackDynamicsService {
  dispose(): void;
}

/** 整首的各项读数。中途 `signal` 中止或 `isCurrent` 为假时停止，返回 `null` */
export async function measureTrack(
  track: DynamicsTrack,
  source: PlanesSource,
  signal: AbortSignal,
  isCurrent: () => boolean,
  pause?: () => Promise<void>,
): Promise<TrackDynamics | null> {
  let value: TrackDynamics | null = null;
  const complete = await measurePcm(
    { kind: 'dynamics' },
    {
      track,
      source,
      signal,
      isCurrent,
      pause,
      onPart(part) {
        if (part.kind === 'dynamics') value = part.value;
      },
    },
  );
  return complete ? value : null;
}

/** 一首的读数：存过的直接用，没有才解码整首再存下。取不到或中止时为 `null` */
export async function resolveDynamics(
  track: DynamicsTrack,
  source: PlanesSource,
  cache: ResultCache<TrackDynamics>,
  signal: AbortSignal,
): Promise<TrackDynamics | null> {
  const entry = await cache.open(track, signal);
  if (entry?.value) return entry.value;
  const value = await measureTrack(track, source, signal, () => true);
  if (value) entry?.save(value);
  return value;
}

export const createDynamicsState = () =>
  atom<DynamicsModel>({ status: 'unavailable', result: null });
const sharedState = createDynamicsState();

export const trackDynamicsAtom: Atom<DynamicsModel> = atom((get) => get(sharedState));

/**
 * 启动需要原采样率样本的整轨读数：DR（TT DR Meter）、Integrated（BS.1770），以及单曲页用的几项
 *
 * 宿主已连接且 `active` 为真（未传时视为真）时，为 `track`（缺省是当前曲目）计算读数，编辑标签不触发重算。
 * 计算时按段向宿主请求原采样率、全部声道的 PCM，在 Worker 里累加，见 `measurePcm`。
 *
 * 换曲、断开连接、`active` 变化或释放时，中止进行中的解码并丢弃未完成的结果。
 * 服务只保留最近算完的一首，当前曲目与它相同时直接沿用其读数。
 * 给了 `cache` 时解码前先查，命中就不解码；只存算出的读数。
 * 来源报告整个页面都无法取得 PCM（`PcmUnavailableError`）后，本实例不再请求。
 * 单首无法取得时（网络流、无法解码），状态为 `failed`。
 * 取数失败、页面无法取得 PCM 与读数过慢都写入运行日志，字段不含曲目路径与标题
 */
export function startTrackDynamics(
  store: Store,
  options: {
    source: PlanesSource | null;
    pause?: () => Promise<void>;
    active?: Atom<boolean>;
    /** 正在分析时关闭在线解码，也要立即中止已经发出的分段请求 */
    mode?: Atom<OnlineAnalysis>;
    cache?: ResultCache<TrackDynamics>;
    /** 算哪一首，缺省是正在播放的 */
    track?: Atom<Track | null>;
    /** 读数写到哪里，缺省是 `trackDynamicsAtom`。同时启动两份时各给各的 */
    state?: PrimitiveAtom<DynamicsModel>;
  },
): TrackDynamicsService {
  const {
    source,
    pause,
    cache,
    track = playingAnalysisTrackAtom,
    state: stateAtom = sharedState,
  } = options;
  const trackAtom = analysisTrack(track);
  store.set(stateAtom, { status: source ? 'idle' : 'unavailable', result: null });
  let token = 0;
  let inflight: AbortController | null = null;
  let unavailable = source === null;
  let disposed = false;
  let last: { key: string; value: TrackDynamics | null } | null = null;
  // 上一次处理的输入，尚未处理时为 null
  let input: {
    key: string;
    want: boolean;
    mode: OnlineAnalysis | undefined;
    timed: boolean;
  } | null = null;

  function stop(): void {
    token += 1;
    inflight?.abort();
    inflight = null;
  }

  async function load(
    target: DynamicsTrack,
    key: string,
    id: number,
    from: PlanesSource,
    mode: OnlineAnalysis | undefined,
  ) {
    const startedAt = performance.now();
    const rate = target.sampleRate ?? 0;
    const controller = new AbortController();
    inflight = controller;
    // 没有缓存时第一段取数同步发出
    const entry = cache ? await cache.open(target, controller.signal) : null;
    if (id !== token) return;
    if (entry?.value) {
      inflight = null;
      last = { key, value: entry.value };
      store.set(stateAtom, { status: 'ready', result: entry.value });
      return;
    }
    if (mode === 'off' || !target.duration || target.duration <= 0) {
      inflight = null;
      store.set(stateAtom, { status: 'idle', result: null });
      return;
    }
    let value: TrackDynamics | null;
    try {
      value = await measureTrack(target, from, controller.signal, () => id === token, pause);
    } catch (error) {
      if (id !== token) return;
      inflight = null;
      if (error instanceof PcmUnavailableError) {
        log.warn('host', 'dynamics.unavailable', { rate, reason: error.message });
        unavailable = true;
        store.set(stateAtom, { status: 'unavailable', result: null });
        return;
      }
      log.warn('host', 'dynamics.failed', { code: rejectionCode(error), rate });
      value = null;
    }
    if (id !== token) return;
    inflight = null;
    const ms = Math.round(performance.now() - startedAt);
    if (ms >= SLOW_ANALYSIS_MS) log.warn('host', 'dynamics.slow', { ms, rate });
    last = { key, value };
    if (value) entry?.save(value);
    store.set(stateAtom, { status: value ? 'ready' : 'failed', result: value });
  }

  function follow(): void {
    if (disposed) return;
    const track = store.get(trackAtom);
    const key = track?.dynamicsKey
      ? `${track.dynamicsKey}/${track.mixGeneration}`
      : audioKeyOf(track);
    const mode =
      options.mode && track && trackOrigin(track.path) === 'online'
        ? store.get(options.mode)
        : undefined;
    const want = store.get(playbackConnectedAtom) && (!options.active || store.get(options.active));
    const timed = (track?.duration ?? 0) > 0;
    if (
      input &&
      input.key === key &&
      input.want === want &&
      input.mode === mode &&
      input.timed === timed
    )
      return;
    if ((input?.mode !== mode || input?.timed !== timed) && !last?.value) last = null;
    input = { key, want, mode, timed };
    if (!source || unavailable) return;
    stop();
    if (last?.key === key) {
      store.set(stateAtom, { status: last.value ? 'ready' : 'failed', result: last.value });
      return;
    }
    if (!want || !key || !track) {
      store.set(stateAtom, { status: 'idle', result: null });
      return;
    }
    store.set(stateAtom, { status: 'loading', result: null });
    void load(track, key, token, source, mode);
  }

  // 先订阅，再读取初值
  const offs = [store.sub(trackAtom, follow), store.sub(playbackConnectedAtom, follow)];
  if (options.active) offs.push(store.sub(options.active, follow));
  if (options.mode) offs.push(store.sub(options.mode, follow));
  follow();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      for (const off of offs.splice(0)) off();
      last = null;
      store.set(stateAtom, { status: unavailable ? 'unavailable' : 'idle', result: null });
    },
  };
}
