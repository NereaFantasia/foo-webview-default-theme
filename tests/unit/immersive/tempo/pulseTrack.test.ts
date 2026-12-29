import { expect, test } from 'vitest';
import { beatCount, bpmAt, tempoOf } from '../../../../src/immersive/tempo/bpmMotion.ts';
import { analyseTempo } from '../../../../src/immersive/tempo/tempoSegments.ts';
import {
  createEnergies,
  framesPerSecond,
  onsetStrength,
  type BandEnergies,
} from '../../../../src/immersive/tempo/onsetEnvelope.ts';

const RATE = 22050;
const FPS = framesPerSecond(RATE);

function empty(seconds: number) {
  const energies = createEnergies(seconds, RATE);
  if (!energies) throw new Error('未能建立分频能量表');
  for (const array of [energies.low, energies.mid, energies.high]) array.fill(0.001);
  return energies;
}

/** 模拟低频交替重音、中频逐拍和高频细分。各层分别落在自己的能量表上 */
function rhythm(
  energies: BandEnergies,
  start: number,
  end: number,
  bpm: number,
  strongOnly = false,
) {
  for (let step = 0; ; step += 1) {
    const t = start + (step * 15) / bpm;
    if (t >= end) break;
    const at = Math.round(t * FPS);
    if (step % 8 === 0) energies.low[at] = 1;
    if (strongOnly) continue;
    if (step % 4 === 0) energies.mid[at] = 0.07;
    energies.high[at] = 0.015;
  }
}

async function read(energies: BandEnergies) {
  const track = await analyseTempo(onsetStrength(energies), FPS, {
    energies,
    pause: async () => {},
  });
  const tempo = tempoOf(track, undefined);
  if (!track || !tempo) throw new Error('没有可用的节拍');
  return { track, tempo };
}

test('快拍有连续细分时保留全速，安静的首尾不把稳定段改成半速', async () => {
  const energies = empty(160);
  rhythm(energies, 30.12, 118, 175);
  const { track, tempo } = await read(energies);
  expect(track.bpm).toBeCloseTo(175, 0);
  expect(bpmAt(tempo, 72)).toBeCloseTo(175, 0);
  const count = (s: number) => beatCount(tempo.timeline, s) ?? 0;
  expect(Math.abs(count(96) - count(36) - 175)).toBeLessThan(1);
});

test('慢拍上方持续的快速细分不把主拍翻倍', async () => {
  const energies = empty(120);
  rhythm(energies, 0.1, 120, 75);
  const { track, tempo } = await read(energies);
  expect(track.bpm).toBeCloseTo(75, 0);
  expect(bpmAt(tempo, 64)).toBeCloseTo(75, 0);
  expect(track.beats.filter((t) => t >= 20 && t < 100).length).toBeCloseTo(100, -1);
});

test('接近四比三的真实变速同时改变格里的速度和拍距，整曲显示较长的稳定速度', async () => {
  const energies = empty(180);
  rhythm(energies, 0.1, 70, 130);
  rhythm(energies, 70.1, 180, 174);
  const { track, tempo } = await read(energies);
  expect(track.segments).toHaveLength(2);
  expect(track.segments[1].start).toBeGreaterThanOrEqual(60);
  expect(track.segments[1].start).toBeLessThanOrEqual(80);
  expect(track.bpm).toBeCloseTo(174, 0);
  const count = (s: number) => beatCount(tempo.timeline, s) ?? 0;
  for (const [start, bpm] of [
    [10, 130],
    [100, 174],
  ]) {
    expect(bpmAt(tempo, start)).toBeCloseTo(bpm, 0);
    expect(Math.abs(count(start + 30) - count(start) - bpm / 2)).toBeLessThan(1);
  }
  expect(track.beats.every((t, i) => i === 0 || t > track.beats[i - 1])).toBe(true);
});

test('中途只剩每两拍一次的低频重音，细分恢复后不来回切换速度', async () => {
  const energies = empty(210);
  rhythm(energies, 0.2, 76, 150);
  rhythm(energies, 76.2, 136, 150, true);
  rhythm(energies, 136.2, 210, 150);
  const { track } = await read(energies);
  expect(track.segments).toHaveLength(1);
  expect(track.bpm).toBeCloseTo(150, 0);
});

test.each([50, 70])('半速间奏前后各 %i 秒的证据合计，150 BPM 不越过隔拍门槛', async (side) => {
  const seconds = 2 * side + 60;
  const energies = empty(seconds);
  rhythm(energies, 0.2, side, 150);
  rhythm(energies, side + 60.2, seconds, 150);
  // 每 0.8 秒一次缓起的低频重音，半速峰比细分更清晰
  for (let beat = 0; beat < 75; beat += 1) {
    const at = Math.round((side + 0.2 + beat * 0.8) * FPS);
    for (let i = 0; i < 8; i += 1) {
      energies.low[at + i] = ((i + 1) / 8) ** 2;
      energies.mid[at + i] = 0.14 * energies.low[at + i];
    }
    energies.high[at] = 0.1;
  }
  const { track, tempo } = await read(energies);
  expect(track.segments).toHaveLength(1);
  expect(track.bpm).toBe(150);
  const count = (s: number) => beatCount(tempo.timeline, s) ?? 0;
  for (const start of [5, side + 65]) {
    expect(Math.abs(count(start + 40) - count(start) - 100)).toBeLessThan(1);
  }
});

test('尾声低于静音门槛的周期性底噪不产生快拍段', async () => {
  const energies = empty(240);
  rhythm(energies, 0.1, 70, 130);
  rhythm(energies, 90.1, 240, 174);
  for (const band of [energies.low, energies.mid, energies.high]) {
    for (let i = Math.floor(70 * FPS); i < band.length; i += 1) band[i] *= 1e-9;
  }
  const { track } = await read(energies);
  expect(track.segments).toHaveLength(1);
  expect(track.bpm).toBeCloseTo(130, 0);
  expect(track.beats.at(-1)).toBeLessThan(71);
});

test('前段只有平稳的逐拍起音，后段快速细分不覆盖前段', async () => {
  const energies = empty(220);
  for (let beat = 0; 0.2 + (beat * 60) / 130 < 155; beat += 1) {
    const at = Math.round((0.2 + (beat * 60) / 130) * FPS);
    energies.mid[at] = 0.07;
  }
  rhythm(energies, 155.2, 220, 174);
  const { track, tempo } = await read(energies);
  expect(track.bpm).toBeCloseTo(130, 0);
  expect(bpmAt(tempo, 70)).toBeCloseTo(130, 0);
  expect(bpmAt(tempo, 180)).toBeCloseTo(174, 0);
  const count = (s: number) => beatCount(tempo.timeline, s) ?? 0;
  expect(Math.abs(count(90) - count(30) - 130)).toBeLessThan(1);
  expect(Math.abs(count(210) - count(170) - 116)).toBeLessThan(1);
});

test('短曲依据实际重音复核数值，拍点严格递增，静音仍不报速度', async () => {
  const energies = empty(30);
  expect(await analyseTempo(onsetStrength(energies), FPS, { energies })).toBeNull();
  rhythm(energies, 0.14, 30, 128);
  const { track } = await read(energies);
  expect(track.bpm).toBeCloseTo(128, 0);
  expect(track.beats.length).toBeGreaterThan(55);
  expect(track.beats.every((t, i) => i === 0 || t > track.beats[i - 1])).toBe(true);
  expect(Number.isFinite(track.confidence)).toBe(true);
});

test('分析长曲的频谱时若已换曲，丢弃整份时间线', async () => {
  const energies = empty(180);
  rhythm(energies, 0.1, 180, 130);
  const track = await analyseTempo(onsetStrength(energies), FPS, {
    energies,
    pause: async () => {},
    isCurrent: () => false,
  });
  expect(track).toBeNull();
});
