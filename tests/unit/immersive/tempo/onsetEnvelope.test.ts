import { expect, test } from 'vitest';
import {
  ONSET_HOP,
  accumulateEnergies,
  createEnergies,
  drumHits,
  onsetStrength,
} from '../../../../src/immersive/tempo/onsetEnvelope.ts';
import type { BandSignals } from '../../../../src/immersive/waveform/waveformBands.ts';

/** 起音曲线：帧按曲目时间对齐、各段只写自己的帧，能量跳升处出尖峰，按均方根归一。 */
const RATE = 1024;
const signalsOf = (low: Float32Array, mid = low, high = low): BandSignals => ({
  low,
  mid,
  high,
  weighted: low,
});

test('帧数按时长与帧长向上取整；时长不可用时不建', () => {
  expect(createEnergies(1, RATE)?.low.length).toBe(RATE / ONSET_HOP);
  expect(createEnergies(1.1, RATE)?.low.length).toBe(Math.ceil((1.1 * RATE) / ONSET_HOP));
  expect(createEnergies(0, RATE)).toBe(null);
});

test('按曲目时间落帧：这段只写起点在它范围里的帧，样本起点有偏移、采样率不同也对得上', () => {
  const energies = createEnergies(4, RATE);
  if (!energies) throw new Error('没建出能量表');
  energies.low.fill(-1);
  // 这段样本从 0.75 s 起、采样率是帧用的两倍，负责 1–2 s：只写第 4…7 帧（每帧 0.25 s）。
  const samples = new Float32Array(2 * RATE * 2).fill(0.5);
  accumulateEnergies(signalsOf(samples), 2 * RATE, 0.75, 1, 2, energies);
  expect(Array.from(energies.low.subarray(3, 9))).toStrictEqual([-1, 0.25, 0.25, 0.25, 0.25, -1]);
});

test('起音强度：能量跳升的那一帧出尖峰，平稳处为 0，按均方根归一', () => {
  const energies = createEnergies(8, RATE);
  if (!energies) throw new Error('没建出能量表');
  const frames = energies.low.length;
  for (const key of ['low', 'mid', 'high'] as const) {
    energies[key].fill(1e-6);
    for (let frame = 16; frame < frames; frame += 1) energies[key][frame] = 1e-2;
  }
  const onset = onsetStrength(energies);
  const peak = onset.indexOf(Math.max(...onset));
  expect(peak).toBe(16);
  expect(onset[2]).toBe(0);
  expect(onset[frames - 3]).toBe(0);
  const rms = Math.sqrt(onset.reduce((sum, value) => sum + value * value, 0) / frames);
  expect(Math.abs(rms - 1), String(rms)).toBeLessThan(1e-6);
});

const DRUM_RATE = 22050;
const HOP_SECONDS = ONSET_HOP / DRUM_RATE;
/** 低频段按每帧的电平（dB）给出的能量表，中高频为 0 */
function drumEnergies(seconds: number, levelAt: (frame: number) => number) {
  const energies = createEnergies(seconds, DRUM_RATE);
  if (!energies) throw new Error('没建出能量表');
  energies.low.forEach((_, frame) => (energies.low[frame] = 10 ** (levelAt(frame) / 10)));
  return energies;
}

test('鼓点：贝斯持续时慢慢抬起的底鼓也认得出，时刻落在变响最快处；持续不变的低频不算', () => {
  // 贝斯一直在 −12 dB；底鼓在第 100、200 帧起，四帧抬到 −5 dB，再十帧落回
  const kick = (frame: number, start: number) => {
    const into = frame - start;
    if (into < 0 || into >= 14) return -Infinity;
    return into < 4 ? -12 + (7 * (into + 1)) / 4 : -5 - (7 * (into - 3)) / 10;
  };
  const hits = drumHits(
    drumEnergies(4, (frame) => Math.max(-12, kick(frame, 100), kick(frame, 200))),
  );
  expect(hits.times).toHaveLength(2);
  for (const [index, start] of [100, 200].entries()) {
    const expected = (start + 1.5) * HOP_SECONDS;
    expect(Math.abs((hits.times[index] ?? 0) - expected)).toBeLessThan(3 * HOP_SECONDS);
  }
});

test('鼓点：力度随抬升的分贝数变大，在 0 到 1 之间', () => {
  // 底子在 −40 dB；十个底鼓每 30 帧一个，依次抬 6、8 … 24 dB，各停 6 帧
  const hits = drumHits(
    drumEnergies(4, (frame) => {
      const k = Math.floor((frame - 20) / 30);
      return k >= 0 && k < 10 && frame - 20 - 30 * k < 6 ? -34 + 2 * k : -40;
    }),
  );
  const strengths = Array.from(hits.strengths);
  expect(strengths).toHaveLength(10);
  for (let k = 1; k < 10; k++) expect(strengths[k]).toBeGreaterThanOrEqual(strengths[k - 1] ?? 0);
  expect(strengths[0]).toBeGreaterThan(0);
  expect(strengths[0]).toBeLessThan(0.5 * (strengths[9] ?? 0));
  expect(Math.max(...strengths)).toBeLessThanOrEqual(1);
});

test('鼓点：比整首较响处低 24 dB 以上的起伏不算', () => {
  // 底子在 −60 dB；响的底鼓从第 20 帧起每 20 帧一个、到 −10 dB 停 4 帧；第 300 帧另有一下只到 −40 dB
  const hits = drumHits(
    drumEnergies(4, (frame) => {
      if (frame >= 300 && frame < 304) return -40;
      return frame >= 20 && frame < 280 && frame % 20 < 4 ? -10 : -60;
    }),
  );
  expect(hits.times).toHaveLength(13);
  expect(Math.max(...hits.times)).toBeLessThan(280 * HOP_SECONDS);
});
