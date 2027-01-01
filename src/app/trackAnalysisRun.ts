import { atom, type Atom, type PrimitiveAtom } from 'jotai/vanilla';
import { fb } from 'foo-webview-sdk/bridge';
import { createAnalysisResults } from '../immersive/analysis/analysisResults.ts';
import { createHostPcmSource, type PcmHost } from '../immersive/analysis/hostPcmSource.ts';
import {
  platformBeatTrackAtom,
  startTrackAnalysis,
  trackAnalysisAtom,
} from '../immersive/analysis/trackAnalysis.ts';
import { MIN_CONFIDENCE, type BeatTrack } from '../immersive/tempo/beatTracker.ts';
import { onlineAnalysisAtom } from '../immersive/page/immersivePrefs.ts';
import { lightBeats } from '../immersive/tempo/strongBeats.ts';
import type { Store } from '../kit/store.ts';
import type { LitBeat } from '../playback/litBeats.ts';
import type { AnalysisCacheClient } from '../server/analysisCache.ts';
import { initializeImmersivePrefs } from './immersivePrefs.ts';

/** 平台给的当前曲目拍点与小节起点（秒），`bpm` 是平台标的速度 */
export interface PlatformBeats {
  readonly times: readonly number[];
  readonly bars: readonly number[];
  readonly bpm: number;
}

const trackOf = ({ times, bpm }: PlatformBeats): BeatTrack => ({
  beats: Float64Array.from(times),
  bpm,
  confidence: MIN_CONFIDENCE,
  segments: [{ start: 0, bpm }],
});

export interface TrackAnalysisRunOptions {
  readonly wanted: Atom<boolean>;
  readonly whole?: Atom<boolean>;
  readonly pcmHost?: PcmHost;
  /** 结果里的拍点写到这里 */
  readonly beats: PrimitiveAtom<readonly LitBeat[] | null>;
  readonly cache: AnalysisCacheClient;
  readonly platform: Atom<PlatformBeats | null>;
}

export function runTrackAnalysis(
  store: Store,
  { wanted, whole = atom(false), beats, cache, platform, pcmHost }: TrackAnalysisRunOptions,
) {
  initializeImmersivePrefs(store);
  const setTimeline = () => {
    const given = store.get(platform);
    store.set(platformBeatTrackAtom, given ? trackOf(given) : null);
  };
  const offTimeline = store.sub(platform, setTimeline);
  setTimeline();
  const start = () =>
    startTrackAnalysis(store, {
      wanted,
      playback: { mode: onlineAnalysisAtom, whole },
      source: createHostPcmSource(pcmHost ?? fb, { mode: () => store.get(onlineAnalysisAtom) }),
      cache: createAnalysisResults(cache).analysis,
    });
  let service = start();
  const publish = () => {
    const { beats: track, drums } = store.get(trackAnalysisAtom);
    store.set(beats, lightBeats(track, drums, store.get(platform)?.bars));
  };
  const offs = [offTimeline, store.sub(trackAnalysisAtom, publish)];
  publish();
  return {
    /** 上次没有取到结果时重来：在线曲目的取法可能已在设置里改过 */
    retry() {
      const { status } = store.get(trackAnalysisAtom);
      if (status !== 'failed' && status !== 'unavailable') return;
      service.dispose();
      service = start();
    },
    dispose() {
      for (const off of offs) off();
      store.set(platformBeatTrackAtom, null);
      service.dispose();
      store.set(beats, null);
    },
  };
}
