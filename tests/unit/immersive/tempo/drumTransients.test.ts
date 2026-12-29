import { expect, test } from 'vitest';
import { detectDrumTransients } from '../../../../src/immersive/tempo/drumTransients.ts';
import { drumsForMotion, relativeHits } from '../../../../src/immersive/tempo/onsetEnvelope.ts';
import { ANALYSIS_SAMPLE_RATE as RATE } from '../../../../src/immersive/waveform/waveformBands.ts';

/** 只用短促的差分噪声模拟高频敲击，固定种子使每次的频谱一致 */
function strikes(times: number[], duration = 2) {
  const samples = new Float32Array(duration * RATE);
  let seed = 97;
  for (const time of times) {
    const first = Math.round(time * RATE);
    let previous = 0;
    for (let i = 0; i < 0.04 * RATE; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const value = seed / 2 ** 32 - 0.5;
      samples[first + i] += (value - previous) * Math.exp(-i / (0.008 * RATE));
      previous = value;
    }
  }
  return samples;
}

test('密集的高频连击按实际起音逐个保留，切分音不吸附到拍点', async () => {
  const times = [0.283, 0.7, 0.7 + 15 / 175, 0.7 + 30 / 175, 1.231];
  const hits = await detectDrumTransients(strikes(times));
  expect(hits.times).toHaveLength(times.length);
  times.forEach((at, i) => {
    expect(Math.abs(hits.times[i] - at)).toBeLessThan(0.025);
    expect(hits.strengths[i]).toBeGreaterThan(0);
    expect(hits.strengths[i]).toBeLessThanOrEqual(1);
  });
});

test('同一次敲击在各频段只记一次，安静段的弱击也可独立检出', async () => {
  const samples = strikes([0.31, 1.45]);
  for (let i = RATE; i < samples.length; i += 1) samples[i] *= 0.012;
  const hits = await detectDrumTransients(samples);
  expect(hits.times).toHaveLength(2);
  expect(hits.times[0]).toBeCloseTo(0.31, 1);
  expect(hits.times[1]).toBeCloseTo(1.45, 1);
  expect(hits.strengths[1]).toBeLessThan(hits.strengths[0]);
});

test('不成鼓点的窄带起音不遮住 28 毫秒后的宽频敲击', async () => {
  const samples = Float32Array.from({ length: RATE }, (_, i) => {
    const t = i / RATE - 0.4;
    return 0.2 * Math.exp(-0.5 * (t / 0.003) ** 2) * Math.sin(2 * Math.PI * 110 * t);
  });
  expect((await detectDrumTransients(samples)).times).toHaveLength(0);
  samples[Math.round(0.428 * RATE)] += 0.9;
  const hits = await detectDrumTransients(samples);
  expect(hits.times).toHaveLength(1);
  expect(Math.abs(hits.times[0] - 0.428)).toBeLessThan(0.022);
});

test('静音、极弱的底噪和持续的单音不连续触发鼓点', async () => {
  const silence = new Float32Array(RATE);
  const noise = strikes([0.25, 0.4, 0.7]).map((sample) => sample * 1e-5);
  const tone = Float32Array.from({ length: 2 * RATE }, (_, i) => {
    const time = i / RATE;
    const phase = 2 * Math.PI * 440 * time + 0.8 * Math.sin(2 * Math.PI * 5 * time);
    return 0.25 * Math.sin(phase);
  });
  expect((await detectDrumTransients(silence)).times).toHaveLength(0);
  expect((await detectDrumTransients(noise)).times).toHaveLength(0);
  const hits = await detectDrumTransients(tone);
  expect([...hits.times].filter((t) => t > 0.05 && t < 1.95)).toEqual([]);
});

test('同一次敲击在合并后只记一次，时刻取细节，力度取较大值，两边独有的起音都保留', () => {
  const low = { times: Float64Array.of(0.5, 1), strengths: Float32Array.of(0.9, 0.8) };
  const details = {
    times: Float64Array.of(0.2, 0.49, 0.586, 1.022, 1.32),
    strengths: Float32Array.of(0.4, 1, 0.7, 1, 0.8),
  };
  const all = drumsForMotion({ ...low, details });
  expect([...all.times]).toEqual([0.2, 0.49, 0.586, 1.022, 1.32]);
  expect([...all.strengths]).toEqual([...details.strengths]);
  const late = { times: Float64Array.of(0.53, 0.8), strengths: Float32Array.of(0.9, 0.5) };
  const merged = drumsForMotion({
    ...late,
    details: { ...details, strengths: details.strengths.map((x) => x / 2) },
  });
  expect([...merged.times]).toEqual([0.2, 0.49, 0.586, 0.8, 1.022, 1.32]);
  expect(merged.strengths[1]).toBeCloseTo(0.9);
  expect(merged.strengths[3]).toBeCloseTo(0.5);
  expect([...drumsForMotion(low).times]).toEqual([0.5, 1]);
  expect(
    drumsForMotion({ times: new Float64Array(), strengths: new Float32Array(), details }).times,
  ).toEqual(details.times);
});

/** 音高快速下滑的底鼓、带鼓身的军鼓，叠在持续的低音上 */
function groove(kicks: number[], snares: number[], hats: number[], bass: number, duration = 4) {
  const samples = strikes([...snares, ...hats], duration).map((sample) => sample * 0.25);
  const tone = (time: number, hz: (t: number) => number, decay: number, level: number) => {
    let phase = 0;
    for (let i = 0; i < 0.2 * RATE; i += 1) {
      const t = i / RATE;
      phase += (2 * Math.PI * hz(t)) / RATE;
      samples[Math.round(time * RATE) + i] +=
        level * Math.min(1, t / 0.002) * Math.exp(-t / decay) * Math.sin(phase);
    }
  };
  for (const time of kicks) {
    tone(time, (t) => 48 + 170 * Math.exp(-t / 0.03), 0.09, 0.5);
    strikes([time], duration).forEach((sample, i) => (samples[i] += sample * 0.15));
  }
  for (const time of snares) tone(time, () => 190, 0.06, 0.35);
  for (let i = 0; i < samples.length; i += 1)
    samples[i] += bass * Math.sin((2 * Math.PI * 50 * i) / RATE);
  return samples;
}

const strengthNear = (hits: { times: Float64Array; strengths: Float32Array }, time: number) =>
  Math.max(0, ...hits.strengths.filter((_, i) => Math.abs(hits.times[i] - time) < 0.04));

test('贝斯持续时底鼓与军鼓仍是重击，踩镲明显较轻', async () => {
  const kicks = [0.5, 1.5, 2.5, 3.3];
  const snares = [1, 2, 3];
  const hats = [0.75, 1.25, 1.75, 2.25, 2.75];
  const hits = relativeHits(await detectDrumTransients(groove(kicks, snares, hats, 0.4)));
  for (const time of [...kicks, ...snares]) expect(strengthNear(hits, time)).toBeGreaterThan(0.45);
  for (const time of hats) expect(strengthNear(hits, time)).toBeLessThan(0.25);
});

test('力度按前后数秒的响度取标尺，远处的重音不压低本段，安静段仍然较轻', () => {
  const times = Float64Array.from({ length: 120 }, (_, i) => i * 0.5);
  const strengths = Float32Array.from(times, (t) => (t < 20 ? 0.02 : t < 40 ? 0.2 : 0.6));
  const hits = relativeHits({ times, strengths });
  expect(hits.strengths[10]).toBeLessThan(0.1);
  expect(hits.strengths[60]).toBeGreaterThan(0.9);
  expect(hits.strengths[110]).toBe(1);
  const none = { times: new Float64Array(), strengths: new Float32Array() };
  expect(relativeHits(none).times).toHaveLength(0);
  expect([
    ...relativeHits({ times: Float64Array.of(1), strengths: Float32Array.of(0) }).strengths,
  ]).toEqual([0]);
});
