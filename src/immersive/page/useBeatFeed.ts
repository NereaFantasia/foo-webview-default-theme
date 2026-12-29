import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useMemo, useState } from 'react';
import { playbackAtom } from '../../playback/playback.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { playbackDurationAtom } from '../../playback/playerAtoms.ts';
import { trackAnalysisAtom, trackAnalysisKey } from '../analysis/trackAnalysis.ts';
import { createPositionGlide } from '../frame/positionGlide.ts';
import { useLease } from '../lease/useLease.ts';
import {
  energyAt,
  pacedSegments,
  sceneBeatClock,
  sectionEnergy,
  type BeatFeed,
} from '../scene/beatFeed.ts';
import { beatCount, tempoOf } from '../tempo/bpmMotion.ts';
import { drumAccents } from '../tempo/drumAccents.ts';
import { drumsForMotion } from '../tempo/onsetEnvelope.ts';

/** 画面比声音晚到容易察觉，早到则宽容得多：数拍时把位置往前看这么多秒，抵掉画一帧到上屏的延迟 */
const BEAT_LEAD = 0.04;

/**
 * 当前曲目的拍、段落能量与鼓点，供随拍的画面用。借着整轨分析，算完才给，此前为 `null`。
 * 节拍不够显著时只给鼓点：`bpm` 为 0，`count()` 为 `null`；鼓点也没有时为 `null`。
 * 播放位置由宿主 100 ms 推一次，中间按墙钟往后推
 */
export function useBeatFeed({ accents = false } = {}): BeatFeed | null {
  const store = useStore();
  useLease(trackAnalysisKey);
  const { beats, bands, drums } = useAtomValueRawSync(trackAnalysisAtom);
  // 在线曲目可能先命中分析缓存，稍后才补齐用来定位分频窗的时长
  const duration = useAtomValueRawSync(playbackDurationAtom);
  const accentDuration = accents ? duration : 0;
  const [clock] = useState(() => createPositionGlide());
  // 位置、播放状态或曲目变了才喂：同一拍晚些再喂一次，锚点会被拨回那一拍
  useEffect(() => {
    let last: { seconds: number; state: string; track: string } | null = null;
    const sample = () => {
      const { position, state, track } = store.get(playbackAtom);
      const key = trackKeyOf(track);
      if (last && last.seconds === position && last.state === state && last.track === key) return;
      last = { seconds: position, state, track: key };
      clock.sample({ seconds: position, live: state === 'playing' }, key, performance.now());
    };
    sample();
    return store.sub(playbackAtom, sample);
  }, [store, clock]);
  return useMemo(() => {
    const tempo = beats && tempoOf(beats, undefined);
    if (!tempo && !drums) return null;
    const energy = bands && sectionEnergy(bands.weighted);
    const seconds = () => clock.at(performance.now()) + BEAT_LEAD;
    const hits = drums && drumsForMotion(drums);
    const motion =
      tempo &&
      beats &&
      sceneBeatClock(pacedSegments(tempo.segments, beats.beats, hits), (t) =>
        beatCount(tempo.timeline, t),
      );
    const minimum =
      accentDuration > 0 && drums && hits && bands
        ? drumAccents(drums, hits, bands, accentDuration)
        : undefined;
    return {
      get bpm() {
        return motion?.bpmAt(seconds()) ?? 0;
      },
      count: () => motion?.countAt(seconds()) ?? null,
      seconds,
      drums: hits && minimum ? { ...hits, accents: minimum } : hits,
      energy: () => {
        const length = store.get(playbackDurationAtom);
        if (!energy || !(length > 0)) return 0.5;
        return energyAt(energy, clock.at(performance.now()) / length);
      },
    };
  }, [beats, bands, drums, clock, store, accentDuration]);
}
