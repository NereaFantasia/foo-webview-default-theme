import { expect, test } from 'vitest';
import { lightBeats, strongBeats } from '../../../../src/immersive/tempo/strongBeats.ts';

/** 从 1 秒起、按 `bpm` 匀速的 `count` 拍 */
function trackAt(bpm: number, count: number, confidence = 3) {
  const beats = Float64Array.from({ length: count }, (_, index) => 1 + (index * 60) / bpm);
  return { beats, bpm, confidence, segments: [{ start: 0, bpm }] };
}

test('拍速慢的每拍都取，快的隔拍取', () => {
  expect(strongBeats(trackAt(90, 8), null)).toHaveLength(8);
  expect(strongBeats(trackAt(170, 8), null)).toHaveLength(4);
  expect(strongBeats(trackAt(240, 8), null)).toHaveLength(2);
});

test('隔拍取时落在鼓更重的一拍上', () => {
  const track = trackAt(150, 6);
  const drums = {
    times: track.beats.map((beat) => beat + 0.02),
    strengths: Float32Array.from([0.2, 1, 0.3, 0.9, 0.2, 1]),
  };
  expect([...(strongBeats(track, drums) ?? [])]).toEqual(
    [1, 3, 5].map((index) => track.beats[index]),
  );
});

test('按当前段选重拍，慢段逐拍亮，快段只亮较重的那组', () => {
  for (const [first, second] of [
    [90, 150],
    [150, 90],
  ]) {
    const track = trackAt(first, 16);
    const split = track.beats[8];
    track.segments.push({ start: split, bpm: second });
    for (let i = 8; i < 16; i += 1) track.beats[i] = split + ((i - 8) * 60) / second;
    const times = track.beats.filter((_, index) => index % 2 === 0);
    const drums = { times, strengths: new Float32Array(times.length).fill(1) };
    const expected = track.beats.filter(
      (_, index) => (index < 8 ? first : second) === 90 || index % 2 === 0,
    );
    expect(strongBeats(track, drums)).toEqual(expected);
  }
});

test('变速后重新选组，段界两边的强拍离得太近时不连闪', () => {
  const track = trackAt(150, 6);
  track.segments.push({ start: 2.2, bpm: 120 });
  track.beats = Float64Array.from([1, 1.4, 1.8, 2.2, 2.7, 3.2]);
  const drums = {
    times: Float64Array.of(1, 1.8, 2.2, 3.2),
    strengths: Float32Array.of(1, 1, 1, 1),
  };
  expect(strongBeats(track, drums)).toEqual(Float64Array.of(1, 1.8, 3.2));
});

test('给了小节起点时，隔拍取含小节首拍的那一组，不看鼓点', () => {
  const track = trackAt(150, 8);
  const drums = {
    times: track.beats.slice(),
    strengths: Float32Array.from([0.1, 1, 0.1, 1, 0.1, 1, 0.1, 1]),
    details: { times: new Float64Array(), strengths: new Float32Array() },
  };
  const bars = [track.beats[0], track.beats[4]];
  const main = lightBeats(track, drums, bars)?.filter((beat) => beat.kind === 'main');
  expect(main?.map((beat) => beat.time)).toEqual([0, 2, 4, 6].map((index) => track.beats[index]));
});

test('没有结果或节拍不显著时没有拍点', () => {
  expect(strongBeats(null, null)).toBeNull();
  expect(strongBeats(trackAt(120, 8, 1), null)).toBeNull();
  expect(lightBeats(null, null)).toBeNull();
  expect(lightBeats(trackAt(120, 8, 1), null)).toBeNull();
});

test('112.5 BPM 有起音的中间拍补光，主光时刻不变，拍外的细节不触发', () => {
  const track = trackAt(112.5, 9);
  const t = track.beats;
  const drums = {
    times: Float64Array.of(t[0], t[1], t[2], t[4], t[5], t[6], t[8]),
    strengths: Float32Array.of(1, 0.25, 1, 1, 0.5, 1, 1),
    details: {
      times: Float64Array.of(t[1] - 0.04, t[1] + 0.02, t[3] + 0.1, t[7] - 0.03),
      strengths: Float32Array.of(0.375, 0.75, 1, 0.25),
    },
  };
  const lights = lightBeats(track, drums);
  expect(lights?.filter((b) => b.kind === 'main').map((b) => b.time)).toEqual([
    t[0],
    t[2],
    t[4],
    t[6],
    t[8],
  ]);
  expect(lights?.filter((b) => b.kind === 'fill')).toEqual([
    { time: t[1], kind: 'fill', strength: 0.75 },
    { time: t[5], kind: 'fill', strength: 0.5 },
    { time: t[7], kind: 'fill', strength: 0.25 },
  ]);
});

test('补光要与前后主光都留出间隔，只亮在两个主光之间', () => {
  const track = trackAt(120, 7);
  track.beats = Float64Array.of(1, 1.35, 2, 2.65, 3, 3.5, 4);
  const drums = {
    times: track.beats,
    strengths: Float32Array.of(1, 0.5, 1, 0.5, 1, 0.5, 1),
  };
  expect(lightBeats(track, drums)?.map((b) => b.time)).toEqual([1, 2, 3, 3.5, 4]);
  const alternate = trackAt(120, 7);
  const other = {
    times: alternate.beats,
    strengths: Float32Array.of(0.25, 1, 0.25, 1, 0.25, 1, 0.25),
  };
  expect(lightBeats(alternate, other)?.map((b) => b.time)).toEqual([1.5, 2, 2.5, 3, 3.5]);
});

test('没有鼓点时不机械补拍，快歌原本足够密时也只保留完整辉光', () => {
  expect(lightBeats(trackAt(112.5, 8), null)?.map((beat) => beat.kind)).toEqual([
    'main',
    'main',
    'main',
    'main',
  ]);
  for (const bpm of [90, 150, 170, 175, 208]) {
    const track = trackAt(bpm, 16);
    const drums = { times: track.beats, strengths: new Float32Array(16).fill(1) };
    const lights = lightBeats(track, drums);
    expect(lights?.some((beat) => beat.kind === 'fill')).toBe(false);
    expect(lights?.map((beat) => beat.time)).toEqual(Array.from(strongBeats(track, drums) ?? []));
  }
});

test('每四拍亮一次的快段只在正中补光，不让两侧的碎拍连闪', () => {
  const track = trackAt(240, 9);
  const drums = { times: track.beats, strengths: new Float32Array(9).fill(1) };
  expect(lightBeats(track, drums)).toEqual([
    { time: 1, kind: 'main' },
    { time: 1.5, kind: 'fill', strength: 1 },
    { time: 2, kind: 'main' },
    { time: 2.5, kind: 'fill', strength: 1 },
    { time: 3, kind: 'main' },
  ]);
});
