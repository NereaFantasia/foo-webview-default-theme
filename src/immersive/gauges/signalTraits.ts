import { FFT_SIZE, FULL_POWER, createPowerSpectrum } from './powerSpectrum.ts';

/** 整首解码顺带得出的几项：开头与结尾的静音、有效位深、两路是否相同、频谱上限。各由一个累加器按时间顺序逐段喂 */

export interface PlaneMeter<T> {
  /** 喂一段逐声道样本：每路取 `[from, to)` */
  push(planes: readonly Float32Array[], from: number, to: number): void;
  finish(): T;
}

/** 低于它算静音，−60 dBFS */
const SILENCE_LEVEL = 0.001;

/** 开头与结尾各静音多久，秒；整首都是静音时为 null */
export function createSilenceMeter(
  sampleRate: number,
): PlaneMeter<{ readonly lead: number; readonly tail: number } | null> {
  let frames = 0;
  let first = -1;
  let last = -1;
  const loud = (planes: readonly Float32Array[], index: number) =>
    planes.some((plane) => Math.abs(plane[index] ?? 0) >= SILENCE_LEVEL);
  return {
    push(planes, from, to) {
      let end = to - 1;
      while (end >= from && !loud(planes, end)) end -= 1;
      if (end >= from) {
        last = frames + end - from;
        if (first < 0) {
          let start = from;
          while (!loud(planes, start)) start += 1;
          first = frames + start - from;
        }
      }
      frames += to - from;
    },
    finish: () =>
      first < 0 ? null : { lead: first / sampleRate, tail: (frames - 1 - last) / sampleRate },
  };
}

/** 单精度浮点能逐位还原的整数位数 */
const EXACT_BITS = 24;
const EXACT_SCALE = 2 ** (EXACT_BITS - 1);

/**
 * 实际用到的位数：各样本末尾共有的零位不算，由 16 位补零得来的 24 位文件答 16。样本不是整数（有损编码、
 * 浮点文件）或位深超过 24 位时为 null
 */
export function createBitMeter(): PlaneMeter<number | null> {
  let used = 0;
  let exact = true;
  return {
    push(planes, from, to) {
      for (const plane of planes)
        // 最低位已经用上时结果不会再变
        for (let index = from; exact && !(used & 1) && index < to; index += 1) {
          const value = (plane[index] ?? 0) * EXACT_SCALE;
          const whole = value | 0;
          if (whole === value) used |= whole;
          else exact = false;
        }
    },
    finish: () => (exact && used !== 0 ? EXACT_BITS - Math.log2(used & -used) : null),
  };
}

/** 两路相差不超过它算相同：16 位的一格，留一点余量 */
const SAME_LEVEL = 1.01 / 2 ** 15;

/** 存成立体声、两路却相同，即实际是单声道。不是两路或整首无声时为 false */
export function createTwinMeter(): PlaneMeter<boolean> {
  let same = true;
  let heard = false;
  return {
    push(planes, from, to) {
      const [left, right] = planes;
      if (!left || !right || planes.length !== 2) same = false;
      else
        for (let index = from; same && index < to; index += 1) {
          const value = left[index] ?? 0;
          if (value !== 0) heard = true;
          same = Math.abs(value - (right[index] ?? 0)) <= SAME_LEVEL;
        }
    },
    finish: () => same && heard,
  };
}

/** 每隔这么久取一窗，秒 */
const WINDOW_INTERVAL = 0.75;
/** 逐段看频谱的带宽，Hz */
const BAND_HZ = 200;
/** 满幅正弦为 0 dB。16 位抖动噪声分到每个频点约 −131，高出它才算有内容 */
const CONTENT_LEVEL_DB = -120;

/**
 * 频谱上限，Hz：整首平均频谱里还有内容的最高频率。每段频带取中位数，孤立的单音不算内容。整首都低于门槛时
 * 为 null
 */
export function createCeilingMeter(sampleRate: number): PlaneMeter<number | null> {
  const interval = Math.max(FFT_SIZE, Math.round(sampleRate * WINDOW_INTERVAL));
  const power = new Float64Array(FFT_SIZE / 2);
  const spectrum = createPowerSpectrum();
  let windows = 0;
  return {
    push(planes, from, to) {
      for (let at = from; at + FFT_SIZE <= to; at += interval) {
        spectrum.add(planes, at, power);
        windows += 1;
      }
    },
    finish() {
      if (windows === 0) return null;
      const width = Math.max(3, Math.round((BAND_HZ * FFT_SIZE) / sampleRate));
      const floor = FULL_POWER * 10 ** (CONTENT_LEVEL_DB / 10) * windows;
      for (let end = power.length; end - width > 0; end -= 1) {
        const band = power.slice(end - width, end).sort();
        if ((band[width >> 1] ?? 0) > floor)
          return Math.min(sampleRate / 2, ((end - width / 2) * sampleRate) / FFT_SIZE);
      }
      return null;
    },
  };
}
