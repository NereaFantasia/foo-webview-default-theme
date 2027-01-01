import { describe, expect, test } from 'vitest';
import { createPeakMeter } from '../../../../src/immersive/gauges/peakMeter.ts';
import { measureSpectrogram } from '../../../../src/immersive/gauges/spectrogram.ts';
import type { PlanesSource } from '../../../../src/immersive/gauges/pcmRun.ts';
import { spectrogramAt, type Spectrogram } from '../../../../src/track/info/spectrogram.ts';

const RATE = 48000;
const TRACK = { path: 'x', handle: 'x', duration: 40, sampleRate: RATE, channels: 2 };
const now = () => Promise.resolve();

/** 前 20 秒是 1 kHz 满幅正弦，之后是 10 kHz、−40 dB。两段解码的分界在 30 秒 */
function tones() {
  let released = 0;
  const source: PlanesSource = async (_track, { start, end }) => {
    const frames = Math.round((end - start) * RATE);
    const first = start * RATE;
    const plane = Float32Array.from({ length: frames }, (_, index) => {
      const at = first + index;
      const [hertz, level] = at < 20 * RATE ? [1000, 1] : [10000, 0.01];
      return level * Math.sin((2 * Math.PI * hertz * at) / RATE);
    });
    return { sampleRate: RATE, frames, planes: [plane, plane], release: () => (released += 1) };
  };
  return { source, released: () => released };
}

describe('整首的声谱图', () => {
  test.each(['截断', '短读', '起点偏移'])('音频出现%s时不交付完整声谱图', async (problem) => {
    const data: Spectrogram[] = [];
    let released = false;
    const source: PlanesSource = async (_track, range) => {
      const frames = problem === '短读' ? RATE : Math.round((range.end - range.start) * RATE);
      return {
        sampleRate: RATE,
        frames,
        truncated: problem === '截断',
        start: range.start + (problem === '起点偏移' ? 1 : 0),
        planes: [new Float32Array(frames)],
        release() {
          released = true;
        },
      };
    };
    const ok = await measureSpectrogram(
      TRACK,
      source,
      new AbortController().signal,
      (part) => data.push(part),
      now,
    );
    expect(ok).toBe(false);
    expect(data.some((part) => part.complete)).toBe(false);
    expect(released).toBe(true);
  });

  test('时间、频率与电平都落在对的位置，过了两段的分界也接得上', async () => {
    const fake = tones();
    const reports: Spectrogram[] = [];
    const signal = new AbortController().signal;
    const complete = await measureSpectrogram(
      TRACK,
      fake.source,
      signal,
      (data) => reports.push(data),
      now,
    );
    expect(complete).toBe(true);
    expect(fake.released()).toBe(2);
    const data = reports.at(-1);
    if (!data) throw new Error('没有结果');
    expect(data.filled).toBe(data.columns);
    expect(data.complete).toBe(true);
    const level = (seconds: number, hertz: number) =>
      spectrogramAt(data, seconds / TRACK.duration, hertz / data.nyquist).decibels;
    expect(level(10, 1000)).toBeCloseTo(0, -0.5);
    expect(level(10, 10000)).toBeLessThan(-90);
    for (const seconds of [25, 29.99, 30.01, 39.9]) {
      expect(level(seconds, 10000)).toBeCloseTo(-40, -0.5);
      expect(level(seconds, 1000)).toBeLessThan(-90);
    }
  });

  test('采样率越高行数越多，24 kHz 以内的细节不变粗', async () => {
    const rowsAt = async (rate: number) => {
      const reports: Spectrogram[] = [];
      const source: PlanesSource = async () => {
        const plane = new Float32Array(rate);
        return { sampleRate: rate, frames: rate, planes: [plane], release() {} };
      };
      const track = { ...TRACK, duration: 1, sampleRate: rate, channels: 1 };
      const { signal } = new AbortController();
      await measureSpectrogram(track, source, signal, (data) => reports.push(data), now);
      const data = reports.at(-1);
      if (!data) throw new Error('没有结果');
      expect(data.levels).toHaveLength(data.columns * data.rows);
      return Math.round((data.rows * 24000) / data.nyquist);
    };
    expect(await rowsAt(44100)).toBe(557);
    expect(await rowsAt(48000)).toBe(512);
    expect(await rowsAt(96000)).toBe(512);
    expect(await rowsAt(192000)).toBe(512);
  });

  test('没算到的列没有电平；中止后答 false', async () => {
    const controller = new AbortController();
    const reports: Spectrogram[] = [];
    const complete = await measureSpectrogram(
      TRACK,
      tones().source,
      controller.signal,
      (data) => {
        reports.push(data);
        controller.abort();
      },
      now,
    );
    expect(complete).toBe(false);
    expect(reports).toHaveLength(1);
    const [first] = reports;
    expect(first?.complete).toBe(false);
    expect(first && spectrogramAt(first, 0.9, 0.5).decibels).toBeNull();
  });
});

describe('真峰值与削波', () => {
  const measure = (rate: number, plane: Float32Array, cut: number) => {
    const meter = createPeakMeter(rate, 1);
    // 前后两段是两块缓冲
    meter.push([plane.subarray(0, cut)], 0, cut);
    meter.push([plane.subarray(cut)], 0, plane.length - cut);
    return meter.finish();
  };

  test('样本都落在峰的两侧时量得出真正的峰，高采样率也一样', () => {
    // 采样率四分之一的满幅正弦，每个样本都是 ±0.707（−3 dBFS）
    const plane = Float32Array.from({ length: 400 }, (_, index) =>
      Math.sin((Math.PI / 2) * index + Math.PI / 4),
    );
    for (const rate of [44100, 96000])
      expect(Math.abs(measure(rate, plane, 200).truePeak ?? -99)).toBeLessThan(0.3);
    expect(measure(44100, new Float32Array(50), 20)).toEqual({ truePeak: null, clips: 0 });
  });

  test('连续三个样本满幅算一次削波，跨段的一次只计一次；两个不算', () => {
    const plane = new Float32Array(200);
    plane.fill(1, 10, 12);
    plane.fill(-1, 40, 45);
    plane.fill(1, 98, 103);
    expect(measure(44100, plane, 100).clips).toBe(2);
  });
});
