import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { createAnalysisResults } from '../immersive/analysis/analysisResults.ts';
import {
  createHostFullRatePcm,
  createHostPcmSource,
  type PcmHost,
} from '../immersive/analysis/hostPcmSource.ts';
import {
  createAnalysisState,
  playingAnalysisTrackAtom,
  startTrackAnalysis,
  trackAnalysisAtom,
} from '../immersive/analysis/trackAnalysis.ts';
import {
  createDynamicsState,
  resolveDynamics,
  startTrackDynamics,
  trackDynamicsAtom,
} from '../immersive/gauges/trackDynamics.ts';
import type { TrackDynamics } from '../immersive/gauges/pcmMeasure.ts';
import { onlineAnalysisAtom } from '../immersive/page/immersivePrefs.ts';
import { MIN_CONFIDENCE } from '../immersive/tempo/beatTracker.ts';
import { columnLevels } from '../immersive/waveform/waveformColumns.ts';
import type { Store } from '../kit/store.ts';
import { currentTrackAtom, playbackAtom } from '../playback/playback.ts';
import { playingMixAtom } from '../playback/audioMix.ts';
import { replayGainEnabledAtom } from '../playback/audioSettings.ts';
import { APPLE_LOUDNESS } from '../playback/onlineQuality.ts';
import { isSilentOpen } from '../server/onlineAddress.ts';
import { trackKeyOf } from '../playback/playbackContract.ts';
import type { AnalysisCacheClient } from '../server/analysisCache.ts';
import { WAVE_COLUMNS, type TrackReadings, type TrackSound } from '../track/info/trackSound.ts';
import { initializeImmersivePrefs } from './immersivePrefs.ts';
import type { TrackSoundOptions } from './trackSound.ts';

/** 重采样成 `WAVE_COLUMNS` 列并按最大值归一 */
function envelope(points: ArrayLike<number>): Float32Array {
  const levels = columnLevels(points, WAVE_COLUMNS);
  const peak = levels.reduce((top, level) => Math.max(top, level), 0);
  return peak > 0 ? levels.map((level) => level / peak) : levels;
}

const readingsOf = (result: TrackDynamics | null): TrackReadings => ({
  dynamicRange: result?.dynamicRange ?? null,
  loudness: result?.integrated ?? null,
  loudnessRange: result?.loudnessRange ?? null,
  silence: result?.silence ?? null,
  effectiveBits: result?.effectiveBits ?? null,
  twin: result?.twin ?? false,
  truePeak: result?.truePeak ?? null,
  clips: result?.clips ?? null,
  ceiling: result?.ceiling ?? null,
});

/** 一首本地曲目的读数，取不到时为 null。存过的直接用，算出的与单曲页共用一份缓存 */
export async function readTrackSound(
  cache: AnalysisCacheClient,
  track: Track,
  signal: AbortSignal,
): Promise<TrackReadings | null> {
  const { dynamics } = createAnalysisResults(cache);
  const result = await resolveDynamics(track, createHostFullRatePcm(fb), dynamics, signal);
  return result && readingsOf(result);
}

/** 没有页面需要读数时，等待起播缓冲稳定再为下一次播放计算增益 */
export function runPlayingDynamics(
  store: Store,
  cache: AnalysisCacheClient,
  visible: Atom<boolean>,
  host: PcmHost = fb,
) {
  initializeImmersivePrefs(store);
  const active = atom((get) => {
    if (get(visible)) return true;
    const report = get(playingMixAtom);
    if (
      !report?.dynamicsKey ||
      !get(APPLE_LOUDNESS.atom) ||
      !get(replayGainEnabledAtom) ||
      get(onlineAnalysisAtom) === 'off'
    )
      return false;
    const { state, position, trackGeneration } = get(playbackAtom);
    const track = get(playingAnalysisTrackAtom);
    return (
      state === 'playing' &&
      track?.path === report.path &&
      report.generation === trackGeneration &&
      track.duration > 0 &&
      !isSilentOpen(track.duration) &&
      position >= Math.min(3, track.duration / 4)
    );
  });
  return startTrackDynamics(store, {
    source: createHostFullRatePcm(host, { mode: () => store.get(onlineAnalysisAtom) }),
    active,
    mode: onlineAnalysisAtom,
    cache: createAnalysisResults(cache).dynamics,
  });
}

/**
 * 正在播放的那一首用全窗共用的整轨分析；别的曲目另起一份。没在播放的在线曲目不为分析去下载整首，
 * 只用以前存下的结果
 */
export function runTrackSound(
  store: Store,
  { track, active, analysis, cache }: TrackSoundOptions,
): { readonly sound: Atom<TrackSound>; dispose(): void } {
  initializeImmersivePrefs(store);
  const results = createAnalysisResults(cache);
  const playing = atom((get) => {
    const target = get(track);
    return target !== null && trackKeyOf(target) === trackKeyOf(get(currentTrackAtom));
  });
  const playingWanted = atom((get) => get(active) && get(playing));
  const other = atom((get) => (get(playing) ? null : get(track)));
  const saved = { mode: () => 'off' as const };

  const otherAnalysis = createAnalysisState();
  const otherDynamics = createDynamicsState();
  const runs = [
    analysis.request(playingWanted, 'whole'),
    analysis.requestDynamics(playingWanted),
    startTrackAnalysis(store, {
      source: createHostPcmSource(fb, saved),
      wanted: active,
      cache: results.analysis,
      track: other,
      state: otherAnalysis,
    }),
    startTrackDynamics(store, {
      source: createHostFullRatePcm(fb, saved),
      active,
      cache: results.dynamics,
      track: other,
      state: otherDynamics,
    }),
  ];

  const waveAtom = atom((get) => {
    const { bands } = get(get(playing) ? trackAnalysisAtom : otherAnalysis);
    return (
      bands && { low: envelope(bands.low), mid: envelope(bands.mid), high: envelope(bands.high) }
    );
  });
  const sound = atom((get): TrackSound => {
    const { status, beats } = get(get(playing) ? trackAnalysisAtom : otherAnalysis);
    const dynamics = get(get(playing) ? trackDynamicsAtom : otherDynamics);
    return {
      pending: status === 'loading' || dynamics.status === 'loading',
      bpm: beats && beats.confidence >= MIN_CONFIDENCE ? Math.round(beats.bpm) : null,
      ...readingsOf(dynamics.result),
      wave: get(waveAtom),
    };
  });
  return {
    sound,
    dispose() {
      for (const run of runs) run.dispose();
    },
  };
}
