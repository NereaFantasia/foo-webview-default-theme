import { describe, expect, test } from 'vitest';
import {
  createResolutionGovernor,
  LEVELS,
} from '../../../../src/immersive/jewel-case/resolutionGovernor.ts';

/** 一帧的间隔：`sinceChange` 是上次换档后已经画过的帧数 */
type GapOf = (level: number, frame: number, sinceChange: number) => number;

/** `warm` 毫秒的流畅帧让判断先量到刷新间隔，之后才开始记换档 */
function simulate(vsync: number, warm = 1000) {
  const governor = createResolutionGovernor();
  let now = 0;
  let level = 0;
  let frame = 0;
  let sinceChange = 1000;
  /** 每次换档后的档位 */
  const changes: number[] = [];
  const sim = {
    changes,
    get level() {
      return level;
    },
    run(ms: number, gapOf: GapOf) {
      for (const until = now + ms; now < until;) {
        const gap = gapOf(level, frame++, sinceChange++);
        now += gap;
        const next = governor.record(gap, now);
        if (next === level) continue;
        changes.push((level = next));
        sinceChange = 0;
      }
    },
  };
  sim.run(warm, () => vsync);
  return sim;
}

/** 耗时随像素量变化的显卡。垂直同步把帧间隔取整到刷新间隔的倍数 */
const gpuBound =
  (vsync: number, pixelCost: number): GapOf =>
  (level) =>
    Math.ceil((2 + pixelCost * (LEVELS[level] ?? 1) ** 2) / vsync) * vsync;

/** 处理器被其他程序占用：每三帧有一帧很长，与分辨率无关 */
const cpuBusy =
  (vsync: number): GapOf =>
  (_level, frame) =>
    frame % 3 === 0 ? 45 : vsync;

const SCREENS = [
  { hz: 60, vsync: 1000 / 60 },
  { hz: 165, vsync: 1000 / 165 },
];

describe.each(SCREENS)('自动分辨率，$hz Hz', ({ vsync }) => {
  test('显卡画不过来时降到够用的档位并稳住，偶尔的升档尝试越来越稀', () => {
    const sim = simulate(vsync);
    sim.run(6000, gpuBound(vsync, 28));
    expect(sim.level).toBe(2);
    sim.run(300_000, gpuBound(vsync, 28));
    expect(sim.changes.every((level) => level === 1 || level === 2)).toBe(true);
    expect(sim.changes.length).toBeLessThanOrEqual(20);
  });

  test('从第一帧起就画不过来时也会降档', () => {
    const sim = simulate(vsync, 0);
    sim.run(6000, gpuBound(vsync, 28));
    expect(sim.level).toBeGreaterThan(0);
  });

  test('处理器被占用时降分辨率无效，回到原档，不一路降到底', () => {
    const sim = simulate(vsync);
    sim.run(20_000, cpuBusy(vsync));
    expect(sim.level).toBe(0);
    sim.run(300_000, cpuBusy(vsync));
    expect(Math.max(...sim.changes)).toBeLessThanOrEqual(2);
  });

  test('负载过去后升回满分辨率', () => {
    const sim = simulate(vsync);
    sim.run(30_000, gpuBound(vsync, 40));
    expect(sim.level).toBe(3);
    sim.run(180_000, () => vsync);
    expect(sim.level).toBe(0);
  });

  test('零星的慢帧不妨碍升回', () => {
    const sim = simulate(vsync);
    sim.run(6000, gpuBound(vsync, 28));
    expect(sim.level).toBe(2);
    sim.run(180_000, (_level, frame) => (frame % 50 === 0 ? 45 : vsync));
    expect(sim.level).toBe(0);
  });

  test('换档瞬间的长帧不计入下一批判断', () => {
    // 原档每六帧有一帧慢，刚好不到降档线；换档后的头几帧很长
    const borderline: GapOf = (level, frame, sinceChange) => {
      if (sinceChange < 4) return 120;
      return level === 0 && frame % 6 === 0 ? 45 : vsync;
    };
    const sim = simulate(vsync);
    sim.run(3000, gpuBound(vsync, 20));
    expect(sim.level).toBe(1);
    sim.run(60_000, borderline);
    expect(sim.changes).toEqual([1, 0]);
  });
});
