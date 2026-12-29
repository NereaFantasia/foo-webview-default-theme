import { describe, expect, test } from 'vitest';
import {
  createBitMeter,
  createCeilingMeter,
  createSilenceMeter,
  createTwinMeter,
} from '../../../../src/immersive/gauges/signalTraits.ts';

const RATE = 44100;
const SECOND = RATE;

/** 固定种子的白噪声，-1…1 */
function noise(frames: number, level: number): Float32Array {
  let seed = 1;
  return Float32Array.from({ length: frames }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed / 2 ** 31) * level;
  });
}

/** 截在 `cutoff` 的低通，加布莱克曼窗 */
function lowPass(input: Float32Array, cutoff: number): Float32Array {
  const taps = Array.from({ length: 301 }, (_, index) => {
    const at = index - 150;
    const sinc =
      at === 0
        ? (2 * cutoff) / RATE
        : Math.sin((2 * Math.PI * cutoff * at) / RATE) / (Math.PI * at);
    const turn = (2 * Math.PI * index) / 300;
    return sinc * (0.42 - 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn));
  });
  return input.map((_, index) =>
    taps.reduce((sum, tap, at) => sum + tap * (input[index - at] ?? 0), 0),
  );
}

const quantized = (input: Float32Array, bits: number) =>
  input.map((value) => Math.round(value * 2 ** (bits - 1)) / 2 ** (bits - 1));

/** 分成两段喂，跨段的位置也要对 */
function run<T>(
  meter: { push(planes: Float32Array[], from: number, to: number): void; finish(): T },
  ...planes: Float32Array[]
): T {
  const frames = planes[0]?.length ?? 0;
  const half = Math.floor(frames / 2);
  meter.push(planes, 0, half);
  meter.push(planes, half, frames);
  return meter.finish();
}

describe('整首解码顺带得出的几项', () => {
  test('开头与结尾的静音：任一声道有声就不算；低于 −60 dBFS 的底噪算静音；整首静音不给值', () => {
    const left = noise(SECOND * 4, 0.0005);
    const right = left.slice();
    left.fill(0.2, SECOND * 1.5, SECOND * 2);
    right.fill(0.2, SECOND * 0.5, SECOND * 1);
    const edges = run(createSilenceMeter(RATE), left, right);
    expect(edges?.lead).toBeCloseTo(0.5, 3);
    expect(edges?.tail).toBeCloseTo(2, 3);
    expect(run(createSilenceMeter(RATE), noise(SECOND, 0.0005))).toBeNull();
  });

  test('有效位深：16 位补零的 24 位文件答 16，真 24 位答 24；有损与浮点样本不给值', () => {
    const signal = noise(SECOND, 0.5);
    expect(run(createBitMeter(), quantized(signal, 16))).toBe(16);
    expect(run(createBitMeter(), quantized(signal, 24))).toBe(24);
    expect(run(createBitMeter(), quantized(signal, 16), quantized(signal, 20))).toBe(20);
    expect(run(createBitMeter(), signal.map(Math.sin))).toBeNull();
    expect(run(createBitMeter(), new Float32Array(SECOND))).toBeNull();
  });

  test('频谱上限：截在 16 kHz 的曲目答 16 kHz 附近，满频带的答到奈奎斯特频率', () => {
    const signal = noise(SECOND * 2, 0.05);
    const cut = run(createCeilingMeter(RATE), lowPass(signal, 16000));
    expect(cut).toBeGreaterThan(15800);
    expect(cut).toBeLessThan(16500);
    expect(run(createCeilingMeter(RATE), signal, signal)).toBeGreaterThan(21800);
    expect(run(createCeilingMeter(RATE), new Float32Array(SECOND * 2))).toBeNull();
  });

  test('频谱上限不受−80 dBFS 的单音与 16 位抖动噪声影响', () => {
    const signal = lowPass(noise(SECOND * 2, 0.05), 12000).map(
      (value, index) => value + 0.0001 * Math.sin((2 * Math.PI * 19000 * index) / RATE),
    );
    const dither = noise(signal.length, 2 ** -16);
    const dithered = signal.map((value, index) => value + (dither[index] ?? 0));
    expect(run(createCeilingMeter(RATE), quantized(dithered, 16))).toBeLessThan(12600);
  });

  test('两路相同：差在 16 位一格之内也算；差得更多、单声道文件与整首无声都不算', () => {
    const left = noise(SECOND, 0.3);
    expect(run(createTwinMeter(), left, left.slice())).toBe(true);
    expect(
      run(
        createTwinMeter(),
        left,
        left.map((value) => value + 1 / 2 ** 15),
      ),
    ).toBe(true);
    const other = left.slice();
    other[SECOND - 1] = (other[SECOND - 1] ?? 0) + 0.01;
    expect(run(createTwinMeter(), left, other)).toBe(false);
    expect(run(createTwinMeter(), left)).toBe(false);
    expect(run(createTwinMeter(), new Float32Array(SECOND), new Float32Array(SECOND))).toBe(false);
  });
});
