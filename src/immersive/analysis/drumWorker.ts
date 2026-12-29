import type { BeatTrack } from '../tempo/beatTracker.ts';
import { detectDrumTransients } from '../tempo/drumTransients.ts';
import {
  framesPerSecond,
  onsetStrength,
  type BandEnergies,
  type DrumHits,
} from '../tempo/onsetEnvelope.ts';
import { analyseTempo } from '../tempo/tempoSegments.ts';

/** 空答复表示计算失败。找不到可靠节拍时仍返回带 track 字段的答复 */
export type AnalysisReply = DrumHits | { track: BeatTrack | null } | null;

function isBands(data: unknown): data is BandEnergies {
  if (!data || typeof data !== 'object') return false;
  const values: Partial<Record<keyof BandEnergies, unknown>> = data;
  return (
    typeof values.sampleRate === 'number' &&
    values.sampleRate > 0 &&
    values.low instanceof Float32Array &&
    values.mid instanceof Float32Array &&
    values.high instanceof Float32Array &&
    values.low.length === values.mid.length &&
    values.low.length === values.high.length
  );
}

addEventListener('message', (event: MessageEvent<unknown>) => {
  const data = event.data;
  if (isBands(data)) {
    // 找拍期间没有其他请求，换曲由页面直接终止线程
    void analyseTempo(onsetStrength(data), framesPerSecond(data.sampleRate), {
      energies: data,
      pause: async () => {},
    }).then(
      (track) => postMessage({ track } satisfies AnalysisReply),
      () => postMessage(null),
    );
    return;
  }
  if (!(event.data instanceof Float32Array)) {
    postMessage(null);
    return;
  }
  void detectDrumTransients(event.data).then(
    (hits) => postMessage(hits),
    () => postMessage(null),
  );
});
