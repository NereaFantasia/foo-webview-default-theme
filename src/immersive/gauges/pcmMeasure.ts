import { AUDIBLE_HERTZ, SPECTROGRAM_COLUMNS } from '../../track/info/spectrogram.ts';
import { createDrMeter } from './drMeter.ts';
import { createBlockMeter, integratedLoudness, loudnessRange } from './loudnessMeter.ts';
import { createPeakMeter, type Peaks } from './peakMeter.ts';
import { FFT_SIZE, FULL_POWER, createPowerSpectrum } from './powerSpectrum.ts';
import {
  createBitMeter,
  createCeilingMeter,
  createSilenceMeter,
  createTwinMeter,
} from './signalTraits.ts';

/** 整首解码后逐段累加的两种计算。页面与 Worker 共用，不依赖页面环境 */

export interface TrackDynamics extends Peaks {
  dynamicRange: number | null;
  integrated: number | null;
  /** 响度范围（LRA），LU */
  loudnessRange: number | null;
  /** 开头与结尾的静音，秒；整首静音时为 null */
  silence: { readonly lead: number; readonly tail: number } | null;
  /** 实际用到的位数，见 `createBitMeter` */
  effectiveBits: number | null;
  /** 两路相同，见 `createTwinMeter` */
  twin: boolean;
  /** 频谱上限，Hz */
  ceiling: number | null;
}

/** 声谱图新算出的几列 */
export interface SpectrogramPart {
  readonly nyquist: number;
  /** 每列的行数，整首不变 */
  readonly rows: number;
  /** 第一列的序号 */
  readonly from: number;
  /** 逐列存放，每列从低频到高频，取值见 `Spectrogram.levels` */
  readonly levels: Uint8ClampedArray<ArrayBuffer>;
}

export type MeasureJob =
  | { readonly kind: 'dynamics' }
  /** `duration` 是整首的时长，秒；`floor` 是最低的电平，dBFS */
  | { readonly kind: 'spectrogram'; readonly duration: number; readonly floor: number };

/** 声谱图在每段之后给出新的几列，读数在整首结束时给出 */
export type MeasurePart =
  | { readonly kind: 'dynamics'; readonly value: TrackDynamics }
  | ({ readonly kind: 'spectrogram' } & SpectrogramPart);

export interface PcmMeasure {
  /**
   * 累加一段中的 `[from, to)`，同一段的各片共用 `planes`，按时间顺序调用。
   * 格式与前面的段不同时返回 false，整首作废
   */
  push(planes: readonly Float32Array[], sampleRate: number, from: number, to: number): boolean;
  /** 一段累加完后取走新的结果，没有时为 null */
  take(): MeasurePart | null;
  /** 整首累加完后的结果，没有时为 null */
  finish(): MeasurePart | null;
}

function createMeters(rate: number, channels: number) {
  const blocks: number[] = [];
  return {
    rate,
    channels,
    dr: createDrMeter(rate, channels),
    blocks,
    loudness: createBlockMeter(rate, channels, (energy) => blocks.push(energy)),
    silence: createSilenceMeter(rate),
    bits: createBitMeter(),
    twin: createTwinMeter(),
    peaks: createPeakMeter(rate, channels),
    ceiling: createCeilingMeter(rate),
  };
}

function dynamicsMeasure(): PcmMeasure {
  let meters: ReturnType<typeof createMeters> | null = null;
  return {
    push(planes, sampleRate, from, to) {
      meters ??= createMeters(sampleRate, planes.length);
      // 段与段之间的格式不同时（正常情况下不会发生）停下，以免两种采样率的块混在一起
      if (meters.rate !== sampleRate || meters.channels !== planes.length) return false;
      const { dr, loudness, silence, bits, twin, peaks, ceiling } = meters;
      for (const meter of [dr, loudness, silence, bits, twin, peaks, ceiling])
        meter.push(planes, from, to);
      return true;
    },
    take: () => null,
    finish() {
      if (!meters) return null;
      const value: TrackDynamics = {
        dynamicRange: meters.dr.finish(),
        integrated: integratedLoudness(meters.blocks),
        loudnessRange: loudnessRange(meters.blocks),
        silence: meters.silence.finish(),
        effectiveBits: meters.bits.finish(),
        twin: meters.twin.finish(),
        ...meters.peaks.finish(),
        ceiling: meters.ceiling.finish(),
      };
      return { kind: 'dynamics', value };
    },
  };
}

export { SPECTROGRAM_COLUMNS };
/** 听得见的范围里至少有这么多行，频点不够时除外 */
const AUDIBLE_ROWS = 512;

/** 采样率越高行数越多，只看 `AUDIBLE_HERTZ` 以内时才不会糊。取 2 的幂，每行的频点数相同 */
function rowsFor(rate: number): number {
  const spans = Math.max(1, rate / 2 / AUDIBLE_HERTZ);
  return Math.min(FFT_SIZE / 2, AUDIBLE_ROWS * 2 ** Math.ceil(Math.log2(spans)));
}

/** 一列最多取几窗，取平均 */
const MAX_WINDOWS = 2;

function spectrogramMeasure(duration: number, floor: number): PcmMeasure {
  let levels = new Uint8ClampedArray();
  let rows = 0;
  const spectrum = createPowerSpectrum();
  const power = new Float64Array(FFT_SIZE / 2);
  let rate = 0;
  let frames = 0;
  let filled = 0;
  let taken = 0;
  return {
    push(planes, sampleRate, from, to) {
      if (rate === 0) {
        rate = sampleRate;
        rows = rowsFor(rate);
        levels = new Uint8ClampedArray(SPECTROGRAM_COLUMNS * rows);
      }
      if (rate !== sampleRate) return false;
      const binsPerRow = FFT_SIZE / 2 / rows;
      const length = planes[0]?.length ?? 0;
      const width = (duration * sampleRate) / SPECTROGRAM_COLUMNS;
      const windows = Math.min(MAX_WINDOWS, Math.max(1, Math.floor(width / FFT_SIZE)));
      // 这一段的开头在整首里的位置
      const origin = frames - from;
      const end = frames + to - from;
      for (; filled < SPECTROGRAM_COLUMNS && (filled + 0.5) * width < end; filled += 1) {
        power.fill(0);
        for (let index = 0; index < windows; index += 1) {
          const centre = (filled + (index + 0.5) / windows) * width - origin;
          // 整窗落在这一段里：段与段的样本不在同一块缓冲上
          const at = Math.min(length - FFT_SIZE, Math.round(centre - FFT_SIZE / 2));
          spectrum.add(planes, Math.max(0, at), power);
        }
        for (let row = 0; row < rows; row += 1) {
          let top = 0;
          for (let bin = row * binsPerRow; bin < (row + 1) * binsPerRow; bin += 1)
            top = Math.max(top, power[bin] ?? 0);
          const decibels = 10 * Math.log10(top / windows / FULL_POWER);
          levels[filled * rows + row] = 255 * (1 - decibels / floor);
        }
      }
      frames += to - from;
      return true;
    },
    take() {
      if (rate === 0) return null;
      const from = taken;
      taken = filled;
      return {
        kind: 'spectrogram',
        nyquist: rate / 2,
        rows,
        from,
        levels: levels.slice(from * rows, filled * rows),
      };
    },
    finish: () => null,
  };
}

export function createMeasure(job: MeasureJob): PcmMeasure {
  return job.kind === 'dynamics' ? dynamicsMeasure() : spectrogramMeasure(job.duration, job.floor);
}
