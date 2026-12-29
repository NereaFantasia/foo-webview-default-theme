import type { PlaneMeter } from './signalTraits.ts';

export interface Peaks {
  /** 真峰值，dBTP；整首无声时为 null */
  readonly truePeak: number | null;
  /** 连续几个样本处于满幅的次数，各声道分别计 */
  readonly clips: number;
}

/** 不低于这个采样率时相邻样本之间只插中点（2 倍过采样），否则插 1/4、1/2、3/4 三处（4 倍） */
const HIGH_RATE = 80000;
/** 每个插值点用到的相邻样本数 */
const TAPS = 12;
/**
 * 相邻两个样本都不到当前峰值的这个比例时不插值。只有接近奈奎斯特频率的满幅单音，相邻两个样本才会都远低于
 * 它们之间的峰，而它在别处总有样本落在峰附近
 */
const NEAR_PEAK = 0.7;
/** 16 位文件的满幅是 32767 / 32768，留出一点余量 */
const FULL_SCALE = 0.9999;
/** 连续这么多个样本处于满幅算一次削波 */
const CLIP_RUN = 3;

/** 相邻样本之间 `offset`（0…1）处的插值系数：加汉宁窗的 sinc，和为 1 */
function interpolator(offset: number): Float64Array {
  const taps = Float64Array.from({ length: TAPS }, (_, tap) => {
    const distance = tap - (TAPS / 2 - 1) - offset;
    const window = 0.5 + 0.5 * Math.cos((2 * Math.PI * distance) / (TAPS + 1));
    return (Math.sin(Math.PI * distance) / (Math.PI * distance)) * window;
  });
  const sum = taps.reduce((total, tap) => total + tap, 0);
  return taps.map((tap) => tap / sum);
}

const MIDPOINT = interpolator(1 / 2);
const QUARTERS = [interpolator(1 / 4), MIDPOINT, interpolator(3 / 4)];

/** 真峰值与削波次数。同一段的各片共用 `planes`，`from` 为 0 时是新的一段 */
export function createPeakMeter(sampleRate: number, channels: number): PlaneMeter<Peaks> {
  const last = TAPS - 1;
  const phases = sampleRate >= HIGH_RATE ? [MIDPOINT] : QUARTERS;
  let peak = 0;
  let clips = 0;
  const runs = new Uint32Array(channels);
  // 每路上一段末尾的 `last` 个样本，跨段时接得上
  const tails = Array.from({ length: channels }, () => new Float32Array(last));
  // 样本不跨段时直接从 `plane` 取，否则先拼进 `joined`
  const joined = new Float32Array(TAPS);
  const between = (samples: Float32Array, first: number) => {
    for (const phase of phases) {
      let sum = 0;
      for (let tap = 0; tap < TAPS; tap += 1)
        sum += (samples[first + tap] ?? 0) * (phase[tap] ?? 0);
      if (sum > peak) peak = sum;
      else if (-sum > peak) peak = -sum;
    }
  };
  return {
    push(planes, from, to) {
      for (const [channel, plane] of planes.entries()) {
        const tail = tails[channel];
        if (!tail) continue;
        let run = runs[channel] ?? 0;
        // 插值点两侧的样本，比 `index` 晚 `TAPS / 2` 个
        const lag = TAPS / 2;
        let before = Math.abs((from < lag ? tail[last + from - lag] : plane[from - lag]) ?? 0);
        for (let index = from; index < to; index += 1) {
          const size = Math.abs(plane[index] ?? 0);
          if (size > peak) peak = size;
          run = size < FULL_SCALE ? 0 : run + 1;
          if (run === CLIP_RUN) clips += 1;
          const beside = index - lag + 1;
          const after = Math.abs((beside < 0 ? tail[last + beside] : plane[beside]) ?? 0);
          const near = peak * NEAR_PEAK;
          if (before > near || after > near) {
            if (index >= last) between(plane, index - last);
            else {
              joined.set(tail.subarray(index));
              joined.set(plane.subarray(0, index + 1), last - index);
              between(joined, 0);
            }
          }
          before = after;
        }
        runs[channel] = run;
        if (to === plane.length)
          for (let index = 0; index < last; index += 1) tail[index] = plane[to - last + index] ?? 0;
      }
    },
    finish: () => ({ truePeak: peak > 0 ? 20 * Math.log10(peak) : null, clips }),
  };
}
