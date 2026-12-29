import type { Atom, PrimitiveAtom } from 'jotai/vanilla';
import { fb } from 'foo-webview-sdk/bridge';
import { createAnalysisResults } from '../immersive/analysis/analysisResults.ts';
import { createHostPcmSource } from '../immersive/analysis/hostPcmSource.ts';
import { startTrackAnalysis, trackAnalysisAtom } from '../immersive/analysis/trackAnalysis.ts';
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
  /** 结果里的拍点写到这里 */
  readonly beats: PrimitiveAtom<readonly LitBeat[] | null>;
  readonly cache: AnalysisCacheClient;
  readonly platform: Atom<PlatformBeats | null>;
}

export function runTrackAnalysis(
  store: Store,
  { wanted, beats, cache, platform }: TrackAnalysisRunOptions,
) {
  initializeImmersivePrefs(store);
  const start = () =>
    startTrackAnalysis(store, {
      wanted,
      source: createHostPcmSource(fb, { mode: () => store.get(onlineAnalysisAtom) }),
      cache: createAnalysisResults(cache).analysis,
    });
  let service = start();
  const publish = () => {
    const { beats: track, drums } = store.get(trackAnalysisAtom);
    const given = store.get(platform);
    // 平台给了拍点时主光照它走，不必等整首解码；本机分析算完后只用鼓点补光
    store.set(
      beats,
      given ? lightBeats(trackOf(given), drums, given.bars) : lightBeats(track, drums),
    );
  };
  const offs = [store.sub(trackAnalysisAtom, publish), store.sub(platform, publish)];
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
      service.dispose();
      store.set(beats, null);
    },
  };
}
