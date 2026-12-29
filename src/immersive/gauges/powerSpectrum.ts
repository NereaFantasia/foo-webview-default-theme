export const FFT_SIZE = 4096;
/** 满幅正弦经汉宁窗后在它的频点上的功率 */
export const FULL_POWER = (FFT_SIZE / 4) ** 2;

/** 原地做一次基 2 的 FFT，实部和虚部等长，长度为 2 的幂 */
export function transform(re: Float64Array, im: Float64Array): void {
  const size = re.length;
  for (let index = 1, mirror = 0; index < size; index += 1) {
    let bit = size >> 1;
    for (; mirror & bit; bit >>= 1) mirror ^= bit;
    mirror ^= bit;
    if (index < mirror) {
      [re[index], re[mirror]] = [re[mirror] ?? 0, re[index] ?? 0];
      [im[index], im[mirror]] = [im[mirror] ?? 0, im[index] ?? 0];
    }
  }
  for (let span = 2; span <= size; span *= 2) {
    const half = span / 2;
    const stepRe = Math.cos((-2 * Math.PI) / span);
    const stepIm = Math.sin((-2 * Math.PI) / span);
    for (let start = 0; start < size; start += span) {
      let turnRe = 1;
      let turnIm = 0;
      for (let low = start; low < start + half; low += 1) {
        const high = low + half;
        const a = re[high] ?? 0;
        const b = im[high] ?? 0;
        const partRe = a * turnRe - b * turnIm;
        const partIm = a * turnIm + b * turnRe;
        re[high] = (re[low] ?? 0) - partRe;
        im[high] = (im[low] ?? 0) - partIm;
        re[low] = (re[low] ?? 0) + partRe;
        im[low] = (im[low] ?? 0) + partIm;
        const next = turnRe * stepRe - turnIm * stepIm;
        turnIm = turnRe * stepIm + turnIm * stepRe;
        turnRe = next;
      }
    }
  }
}

const HANN = Float64Array.from(
  { length: FFT_SIZE },
  (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / FFT_SIZE),
);

/** 逐窗算功率谱，前两路取平均。各窗共用内部的缓冲 */
export function createPowerSpectrum() {
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  return {
    /** 从 `at` 起取一窗，各频点的功率累加进 `power`（长 `FFT_SIZE / 2`，直流除外）。超出样本的部分按 0 算 */
    add(planes: readonly Float32Array[], at: number, power: Float64Array): void {
      const [left, right = left] = planes;
      if (!left || !right) return;
      // 两路各占一个实部与虚部，一次变换得出两路功率之和
      for (let index = 0; index < FFT_SIZE; index += 1) {
        const weight = HANN[index] ?? 0;
        re[index] = (left[at + index] ?? 0) * weight;
        im[index] = (right[at + index] ?? 0) * weight;
      }
      transform(re, im);
      for (let bin = 1; bin < power.length; bin += 1) {
        const mirror = FFT_SIZE - bin;
        power[bin] =
          (power[bin] ?? 0) +
          ((re[bin] ?? 0) ** 2 +
            (im[bin] ?? 0) ** 2 +
            (re[mirror] ?? 0) ** 2 +
            (im[mirror] ?? 0) ** 2) /
            4;
      }
    },
  };
}
