import { SPECTROGRAM_FLOOR_DB, type Spectrogram } from '../../track/info/spectrogram.ts';
import { SPECTROGRAM_COLUMNS as COLUMNS } from './pcmMeasure.ts';
import { measurePcm, type DynamicsTrack, type PlanesSource } from './pcmRun.ts';

/**
 * 整首的声谱图。每算出几列交给 `report` 一次，最后一次的 `complete` 为真。
 * 取不到或中止时返回 false；页面无法取得 PCM 时抛 `PcmUnavailableError`
 */
export async function measureSpectrogram(
  track: DynamicsTrack,
  source: PlanesSource,
  signal: AbortSignal,
  report: (data: Spectrogram) => void,
  pause?: () => Promise<void>,
): Promise<boolean> {
  const duration = track.duration ?? 0;
  // 行数随采样率而定，第一段算完才知道
  let levels = new Uint8ClampedArray();
  let rows = 0;
  let nyquist = 0;
  let filled = 0;
  const show = (complete: boolean) =>
    report({ columns: COLUMNS, rows, levels, nyquist, duration, filled, complete });
  const complete = await measurePcm(
    { kind: 'spectrogram', duration, floor: SPECTROGRAM_FLOOR_DB },
    {
      track,
      source: async (target, range, stop) => {
        const part = await source(target, range, stop);
        if (!part) return null;
        // 每一段的起止位置各允许一帧舍入误差，缺段不得作为静音保存
        const start = part.start ?? range.start;
        if (
          part.truncated ||
          Math.abs(start - range.start) * part.sampleRate > 2 ||
          part.frames < (range.end - start) * part.sampleRate - 2
        ) {
          part.release();
          return null;
        }
        return part;
      },
      signal,
      pause,
      onPart(part) {
        if (part.kind !== 'spectrogram') return;
        if (rows === 0) {
          ({ rows, nyquist } = part);
          levels = new Uint8ClampedArray(COLUMNS * rows);
        }
        levels.set(part.levels, part.from * rows);
        filled = part.from + part.levels.length / rows;
        show(false);
      },
    },
  );
  if (!complete || filled !== COLUMNS || signal.aborted) return false;
  show(true);
  return true;
}
