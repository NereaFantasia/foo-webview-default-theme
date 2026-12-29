import { expect, test } from 'vitest';
import {
  energyAt,
  foldOf,
  pacedSegments,
  sceneBeatClock,
} from '../../../../src/immersive/scene/beatFeed.ts';
import { beatCount } from '../../../../src/immersive/tempo/bpmMotion.ts';

/** 恒速的拍点，`hit` 给出每一拍上的鼓点力度，0 为没有 */
function drummed(bpm: number, count: number, hit: (beat: number) => number) {
  const beats = Array.from({ length: count }, (_, i) => (i * 60) / bpm);
  const played = beats.map((time, i) => ({ time, strength: hit(i) })).filter((x) => x.strength > 0);
  const segments = pacedSegments([{ start: 0, bpm }], beats, {
    times: played.map((x) => x.time),
    strengths: played.map((x) => x.strength),
  });
  const clock = sceneBeatClock(segments, (t) => beatCount({ kind: 'tracked', beats }, t));
  return { beats, segments, clock };
}

test('130 转 174 再回到 130，画面只在快段隔拍数，进退到同一位置时拍数一致', () => {
  const segments = [
    { start: 0, bpm: 130 },
    { start: 60, bpm: 174 },
    { start: 120, bpm: 130 },
  ];
  const beats = segments.flatMap(({ start, bpm }) =>
    Array.from({ length: bpm }, (_, i) => start + (i * 60) / bpm),
  );
  const clock = sceneBeatClock(pacedSegments(segments, beats, null), (t) =>
    beatCount({ kind: 'tracked', beats, segments }, t),
  );
  expect(clock.bpmAt(30)).toBe(130);
  expect(clock.bpmAt(90)).toBe(87);
  expect(clock.bpmAt(150)).toBe(130);
  expect(clock.countAt(180)).toBeCloseTo(347);
  expect(clock.countAt(90)).toBeCloseTo(173.5);
  expect(clock.countAt(30)).toBeCloseTo(65);
  for (const [second, count] of [
    [60, 130],
    [120, 217],
  ]) {
    expect(clock.countAt(second)).toBeCloseTo(count);
    expect(clock.countAt(second - 0.001)).toBeLessThan(count);
    expect(clock.countAt(second - 0.001)).toBeGreaterThan(count - 0.01);
    expect(clock.countAt(second + 0.001)).toBeGreaterThan(count);
    expect(clock.countAt(second + 0.001)).toBeLessThan(count + 0.01);
  }
});

test('隔拍段末尾留有半拍时在最近的完整画面拍交接，之后不落在反拍', () => {
  const segments = [
    { start: 0, bpm: 180 },
    { start: 3.1, bpm: 120 },
  ];
  const clock = sceneBeatClock(pacedSegments(segments, [], null), (seconds) => seconds * 3);
  expect(clock.countAt(3)).toBeCloseTo(4.5);
  expect(clock.countAt(10 / 3)).toBeCloseTo(5);
  expect(clock.countAt(11 / 3)).toBeCloseTo(6);
});

test('恒速曲的画面拍距与原有折算一致，拍数不可用时不补拍', () => {
  for (const bpm of [60, 75, 105, 150, 175]) {
    const segments = pacedSegments([{ start: 0, bpm }], [], null);
    const clock = sceneBeatClock(segments, (t) => (t < 0 ? null : (t * bpm) / 60));
    expect(clock.bpmAt(1)).toBe(bpm * foldOf(bpm));
    expect(clock.countAt(30)).toBeCloseTo((bpm * foldOf(bpm)) / 2);
    expect(clock.countAt(-1)).toBeNull();
  }
});

test('快歌的底鼓与军鼓逐拍交替时按原速数拍，不再折半', () => {
  const { clock } = drummed(174, 256, (beat) => (beat % 2 ? 0.7 : 1));
  expect(clock.bpmAt(30)).toBe(174);
  expect(clock.countAt(60)).toBeCloseTo(174);
});

test('快歌只有一组拍有鼓时隔拍数，画面拍落在有鼓的那一组', () => {
  for (const group of [0, 1]) {
    const { beats, clock } = drummed(174, 256, (beat) => (beat % 2 === group ? 1 : 0.1));
    expect(clock.bpmAt(30)).toBe(87);
    const count = clock.countAt(beats[100 + group]) ?? NaN;
    expect(Math.abs(count - Math.round(count))).toBeLessThan(1e-6);
  }
});

test('鼓点由疏变密再停下时，画面随之由慢变快再变慢，拍数连续且交接后仍落在有鼓的拍上', () => {
  const { beats, clock } = drummed(172, 384, (beat) => {
    if (beat < 128) return beat % 2 ? 1 : 0;
    return beat < 256 ? 0.9 : 0;
  });
  expect(clock.bpmAt(beats[60])).toBe(86);
  expect(clock.bpmAt(beats[200])).toBe(172);
  expect(clock.bpmAt(beats[340])).toBe(86);
  let previous = clock.countAt(0) ?? NaN;
  for (let t = 0.02; t < beats[383]; t += 0.02) {
    const count = clock.countAt(t) ?? NaN;
    expect(count).toBeGreaterThan(previous);
    expect(count - previous).toBeLessThan(0.02 * (172 / 60) + 1e-6);
    previous = count;
  }
  for (const beat of [61, 200, 201]) {
    const count = clock.countAt(beats[beat]) ?? NaN;
    expect(Math.abs(count - Math.round(count))).toBeLessThan(1e-6);
  }
});

test('拍速极高时始终隔拍，150 BPM 以内不受鼓点影响', () => {
  expect(drummed(208, 256, () => 1).clock.bpmAt(30)).toBe(104);
  expect(drummed(140, 256, (beat) => (beat % 2 ? 0 : 1)).clock.bpmAt(30)).toBe(140);
});

test('段落能量在相邻时间窗之间连续变化，超出首尾时取端点的值', () => {
  const energy = Float32Array.of(0, 1, 0.5);
  let previous = energyAt(energy, 0);
  for (let share = 0.001; share <= 1; share += 0.001) {
    const value = energyAt(energy, share);
    expect(Math.abs(value - previous)).toBeLessThan(0.01);
    previous = value;
  }
  expect(energyAt(energy, 0.5)).toBeCloseTo(1);
  expect(energyAt(energy, -1)).toBe(0);
  expect(energyAt(energy, 2)).toBeCloseTo(0.5);
});
