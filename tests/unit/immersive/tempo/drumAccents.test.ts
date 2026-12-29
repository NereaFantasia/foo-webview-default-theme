import { expect, test } from 'vitest';
import { drumAccents } from '../../../../src/immersive/tempo/drumAccents.ts';
import { drumsForMotion, type TrackDrums } from '../../../../src/immersive/tempo/onsetEnvelope.ts';

const DURATION = 18;

function series(times: number[], strength: number) {
  return {
    times: Float64Array.from(times),
    strengths: new Float32Array(times.length).fill(strength),
  };
}

function measure(drums: TrackDrums, bass = 0.7) {
  const bands = {
    low: new Float32Array(90).fill(bass),
    mid: new Float32Array(90).fill(0.3),
    high: new Float32Array(90).fill(0.1),
    weighted: new Float32Array(90).fill(0.4),
  };
  const merged = drumsForMotion(drums);
  const accents = drumAccents(drums, merged, bands, DURATION);
  return { accents, merged, bands };
}

test('高速连击按鼓点间距分出主次，起拍位置从邻近强音算起', () => {
  const times = Array.from({ length: 12 }, (_, i) => 3 + i * 0.13);
  const drums = series(times, 0.38);
  drums.strengths[1] = 1;
  const { accents, merged } = measure(drums);
  expect(accents?.[5]).toBeGreaterThan(0.4);
  expect(accents?.[7]).toBeGreaterThan(0.2);
  expect(accents?.[7]).toBeLessThan(accents?.[5] ?? 0);
  expect(accents?.[6]).toBe(0);
  expect(accents?.[8]).toBe(0);
  expect(accents?.[9]).toEqual(accents?.[5]);
  expect(merged.times).toEqual(Float64Array.from(times));
  expect(merged.strengths[1]).toBe(1);
});

test('短连击、节奏不齐和低频很弱的段落不套用四下的强弱次序', () => {
  const times = Array.from({ length: 12 }, (_, i) => 3 + i * 0.13);
  expect(measure(series(times.slice(0, 7), 0.4)).accents).toBeUndefined();
  const irregular = times.map((t, i) => t + (i % 2) * 0.022);
  expect(measure(series(irregular, 0.4)).accents).toBeUndefined();
  expect(measure(series(times, 0.1)).accents).toBeUndefined();
  expect(measure(series(times, 0.4), 0.04).accents).toBeUndefined();
});

test('两串连击之间缺了一下时，第二串延续上一串的重音位置', () => {
  const times = Array.from({ length: 18 }, (_, i) => 2 + i * 0.13).filter((_, i) => i !== 8);
  const drums = series(times, 0.4);
  const { accents, merged, bands } = measure(drums);
  expect(accents?.[8]).toBe(0);
  expect(accents?.[9]).toBeGreaterThan(0.2);
  expect(accents?.[11]).toEqual(accents?.[4]);
  expect(drumAccents(drums, merged, bands, 0)).toBeUndefined();
});

test('低频起音比敲击晚时，连击的主次仍标在合并后的那一次敲击上', () => {
  const times = Array.from({ length: 12 }, (_, i) => 3 + i * 0.13);
  const drums = {
    ...series(
      times.map((time) => time + 0.03),
      0.4,
    ),
    details: series(times, 0.2),
  };
  const { accents, merged } = measure(drums);
  expect([...merged.times]).toEqual(times);
  expect(accents?.[4]).toBeGreaterThan(0.4);
  expect(accents?.[5]).toBe(0);
});
