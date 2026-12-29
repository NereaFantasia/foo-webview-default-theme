import { Euler, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { Arrangement } from '../../../../src/immersive/jewel-case/arrangement.ts';
import { bendBox, createGroove, sweepBox } from '../../../../src/immersive/jewel-case/groove.ts';

/** 在 120 BPM、段落响度不变时逐帧记录选中项与相邻项的动作。鼓点按秒和力度给出，省略时没有鼓点数据 */
function trace(
  hits: readonly [number, number][] | null,
  fps = 120,
  flat = false,
  accents?: Float32Array,
) {
  const groove = createGroove();
  let seconds = 0;
  groove.setTempo({
    bpm: 120,
    count: () => seconds * 2,
    seconds: () => seconds,
    energy: () => 1,
    drums: hits && {
      times: hits.map(([time]) => time),
      strengths: hits.map(([, force]) => force),
      accents,
    },
  });
  const center: number[] = [];
  const side: number[] = [];
  const angles: number[] = [];
  const bows: number[] = [];
  const pushes: number[] = [];
  const leading: number[] = [];
  let lean = 0;
  for (let frame = 0; frame < 4 * fps; frame += 1) {
    seconds = frame / fps;
    groove.step(1 / fps, true, seconds, flat);
    lean = groove.follow(lean, 0, 1, false, 1 / fps);
    center.push(groove.rise(0));
    side.push(groove.rise(1));
    angles.push(lean);
    bows.push(groove.sweep(0).bow);
    pushes.push(groove.sweep(0).push);
    leading.push(groove.leading / groove.linked);
  }
  return { center, side, angles, bows, pushes, leading };
}

function sway(arrangement: Arrangement) {
  const groove = createGroove();
  const dt = 1 / 120;
  let seconds = 0;
  groove.setTempo({
    bpm: 120,
    count: () => seconds * 2,
    seconds: () => seconds,
    energy: () => 1,
    drums: null,
  });
  const followers = [
    { distance: 0, mirrored: false },
    { distance: 1, mirrored: false },
    { distance: 2, mirrored: false },
    { distance: -1, mirrored: false },
    { distance: 1, mirrored: true },
  ].map((item) => ({ ...item, angle: 0, values: new Array<number>() }));
  for (let frame = 0; frame <= 270; frame += 1) {
    seconds = frame * dt;
    groove.step(dt, true, seconds, false, arrangement);
    for (const item of followers) {
      const { angle, distance, mirrored } = item;
      item.angle = groove.follow(angle, distance, distance === 0 ? 1 : 0, mirrored, dt);
      if (frame >= 180) item.values.push(item.angle);
    }
  }
  return followers.map((item) => item.values);
}

describe('CD 盒随拍律动', () => {
  it.each([30, 60, 120])(
    '每秒 %i 帧时，单次鼓点先顶起中央盒，邻盒稍后回落，两者都不下沉',
    (fps) => {
      const { center, side } = trace([[2, 1]], fps);
      const high = Math.max(...center);
      const low = Math.max(...side);
      expect(high).toBeGreaterThan(low);
      expect(low).toBeGreaterThan(0);
      // 低帧率下两只盒子的峰值可能在同一帧，比较回落到一半的时刻
      const half = (heights: number[], peak: number) => {
        const top = heights.indexOf(peak);
        return heights.findIndex((h, i) => i > top && h <= peak / 2);
      };
      expect(center.indexOf(high)).toBeLessThanOrEqual(side.indexOf(low));
      expect(half(center, high)).toBeLessThan(half(side, low));
      for (const heights of [center, side]) {
        const top = heights.indexOf(Math.max(...heights));
        const tail = heights.slice(top);
        expect(tail.every((h, i) => i === 0 || h <= (tail[i - 1] ?? 0))).toBe(true);
        expect(tail.at(-1)).toBe(0);
      }
    },
  );

  it('等力度的连续鼓点收小起伏，间隔拉开后恢复，弱鼓之后仍能突出重音', () => {
    const { center } = trace([
      [2, 1],
      [2.2, 1],
      [2.4, 0.1],
      [2.6, 1],
      [3.2, 1],
    ]);
    const peak = (at: number) => Math.max(...center.slice(at * 120, (at + 0.1) * 120));
    expect(peak(2.2)).toBeLessThan(peak(2) / 2);
    expect(peak(2.6)).toBeGreaterThan(peak(2.2));
    expect(peak(3.2)).toBeCloseTo(peak(2));
  });

  it('重鼓加大同一拍的倾角，倾到端点后不再反弹，切分鼓点只顶起', () => {
    const plain = trace(null);
    const strong = trace([[2, 1]]);
    const offbeat = trace([[2.25, 1]]);
    const beat = 2 * 120;
    expect(strong.angles[beat]).toBeGreaterThan(plain.angles[beat] ?? 0);
    const release = strong.angles.slice(beat, beat + 24);
    expect(release.every((v, i) => i === 0 || v <= (release[i - 1] ?? 0))).toBe(true);
    expect(Math.max(...offbeat.center)).toBeGreaterThan(0);
    const around = (angles: number[]) => angles.slice(beat, beat + 120);
    expect(around(offbeat.angles)).toEqual(around(plain.angles));
  });

  it('平面封面仍与相邻封面同时等幅起落，保留回落时的下沉', () => {
    const { center, side } = trace([[2, 1]], 120, true);
    expect(side).toEqual(center);
    expect(Math.min(...center)).toBeLessThan(0);
  });

  it('弱击补强只抵消立体盒的连击衰减，不改变相邻重拍和倾侧时刻', () => {
    const hits: [number, number][] = [
      [2, 0.4],
      [2.13, 0.4],
      [2.7, 1],
    ];
    const minimum = Float32Array.of(0, 0.3, 0);
    const plain = trace(hits);
    const accented = trace(hits, 120, false, minimum);
    const peak = (values: number[]) => Math.max(...values.slice(256, 269));
    expect(peak(accented.center)).toBeGreaterThan(peak(plain.center));
    expect(peak(accented.side)).toBeGreaterThan(peak(plain.side));
    expect(accented.angles).toEqual(plain.angles);
    expect(accented.center.slice(320)).toEqual(plain.center.slice(320));
    expect(trace(hits, 120, true, minimum)).toEqual(trace(hits, 120, true));
  });

  it('中央盒只补偿左倾，前俯和左右邻盒保持对称', () => {
    function pose(tilt: number, stand: number, flat = false) {
      const box = new Object3D();
      bendBox(box, tilt, 0, flat, stand);
      return new Euler().setFromQuaternion(box.quaternion, 'YXZ');
    }
    const left = pose(0.75, 1);
    const right = pose(-0.75, 1);
    expect(left.z).toBeGreaterThan(-right.z);
    expect(-left.y).toBeGreaterThan(right.y);
    expect(left.x).toBeCloseTo(right.x);
    expect(pose(0.75, 0).z).toBeCloseTo(-pose(-0.75, 0).z);
    expect(pose(0.75, 1, true).z).toBeCloseTo(-pose(-0.75, 1, true).z);
  });

  it.each(['stairs', 'shelf'] as const)('%s 两侧逐级越过正中，镜像后仍向内外同步倾侧', (layout) => {
    const [center, right, far, left, mirrored] = sway(layout);
    const crossing = (values: number[]) => values.findIndex((v) => v > 0);
    expect(crossing(center)).toBeGreaterThan(0);
    expect(crossing(right)).toBeGreaterThan(crossing(center));
    expect(crossing(far)).toBeGreaterThan(crossing(right));
    expect(Math.max(...far)).toBeLessThan(Math.max(...right));
    expect(left).toEqual(mirrored);
    expect(left.every((value, i) => Math.abs(value + right[i]) < 1e-6)).toBe(true);
  });

  it('阶梯和书架的中央盒倾侧一致，书架远处的盒子摆幅更小', () => {
    const [stairs, , farStairs] = sway('stairs');
    const [shelf, , farShelf] = sway('shelf');
    expect(shelf).toEqual(stairs);
    expect(Math.max(...farShelf)).toBeLessThan(Math.max(...farStairs));
  });

  it('重击与下一次重击之间夹着轻击时，后一次重击不因轻击再被削弱', () => {
    const height = (hits: readonly [number, number][]) => {
      const { center } = trace(hits);
      return Math.max(...center.slice(120 * 2.25, 120 * 2.45));
    };
    const pair = height([
      [2, 1],
      [2.3, 0.7],
    ]);
    const filled = height([
      [2, 1],
      [2.15, 0.3],
      [2.3, 0.7],
    ]);
    expect(filled).toBeGreaterThanOrEqual(pair);
    expect(filled).toBeGreaterThan(0.8 * height([[2.3, 0.7]]));
  });

  it('选中的盒子两端低且靠近镜头，中间高且远离镜头，往返不走同一条路线', () => {
    const { bows, angles } = trace(null);
    const at = (beat: number) => Math.round(beat * 60);
    const crossing = (from: number) => {
      const start = at(from);
      return start + angles.slice(start).findIndex((v, i) => v * (angles[start + i + 1] ?? 0) <= 0);
    };
    const toRight = bows[crossing(4)] ?? 0;
    const toLeft = bows[crossing(5)] ?? 0;
    for (const end of [4, 5]) expect(bows[at(end)]).toBeGreaterThan(0.5);
    expect(Math.max(toRight, toLeft)).toBeLessThan(0.3);
    expect(toLeft - toRight).toBeGreaterThan(0.1);

    const box = new Object3D();
    sweepBox(box, { bow: 1, push: 0 }, 1);
    expect(box.position.y).toBeLessThan(0);
    expect(box.position.z).toBeGreaterThan(0);
  });

  it('没有鼓点时每拍仍轻微前移，重鼓落下时只取鼓点的前移', () => {
    const plain = trace(null);
    const beat = 2 * 120;
    expect(plain.pushes[beat]).toBeGreaterThan(0.2);
    expect(plain.pushes[beat + 40]).toBe(0);
    expect(plain.center.every((height) => height === 0)).toBe(true);
    const drummed = trace([[2, 1]]);
    const peak = drummed.center.indexOf(Math.max(...drummed.center));
    expect(drummed.pushes[peak]).toBe(0);
  });

  it('鼓点停下几拍后收小摆幅并让位给自由摆动，下一个鼓点落下时已经恢复', () => {
    const hits: [number, number][] = [0, 0.5, 3.5].map((time) => [time, 1]);
    const { angles, leading } = trace(hits);
    const full = trace(null);
    const swing = (values: number[], second: number) =>
      Math.max(...values.slice((second - 0.25) * 120, (second + 0.25) * 120).map(Math.abs));
    expect(swing(angles, 1)).toBeGreaterThan(0.9 * swing(full.angles, 1));
    expect(leading[1.5 * 120]).toBeCloseTo(1);
    expect(leading[2.75 * 120]).toBeLessThan(0.05);
    expect(swing(angles, 2.75)).toBeLessThan(0.6 * swing(full.angles, 2.75));
    expect(leading[3.5 * 120]).toBeCloseTo(1);
  });

  it('平面封面不沿弧线移动，摆幅也不随鼓点收小', () => {
    const { bows, pushes, leading } = trace([[0.5, 1]], 120, true);
    expect([...bows, ...pushes].every((value) => value === 0)).toBe(true);
    expect(leading.at(-1)).toBeCloseTo(1);
  });

  it.each(['stairs', 'shelf'] as const)(
    '%s 两侧各级都随鼓点顶起，越远越小，没有鼓点时仍逐拍前移',
    (layout) => {
      const peaks = (drums: number[]) => {
        const groove = createGroove();
        let seconds = 0;
        groove.setTempo({
          bpm: 120,
          count: () => seconds * 2,
          seconds: () => seconds,
          energy: () => 1,
          drums: drums.length ? { times: drums, strengths: drums.map(() => 1) } : null,
        });
        const levels = [0, 1, 2, 3, 4, 5].map((level) => ({ level, lift: 0, push: 0 }));
        for (let frame = 0; frame < 300; frame += 1) {
          seconds = frame / 120;
          groove.step(1 / 120, true, seconds, false, layout);
          for (const item of levels) {
            item.lift = Math.max(item.lift, groove.rise(item.level));
            item.push = Math.max(item.push, groove.sweep(item.level).push);
          }
        }
        return levels;
      };
      const lifts = peaks([2]).map((item) => item.lift);
      expect(lifts.every((lift, i) => i === 0 || lift < (lifts[i - 1] ?? 0))).toBe(true);
      expect(lifts.at(-1)).toBeGreaterThan(0.25 * (lifts[0] ?? 0));
      expect(peaks([]).every((item) => item.lift === 0 && item.push > 0.1)).toBe(true);
    },
  );

  it('快歌收小摆幅，每拍的前移不变，拍速切换时摆幅不突变', () => {
    const swing = (bpmAt: (seconds: number) => number) => {
      const groove = createGroove();
      let seconds = 0;
      let beats = 0;
      groove.setTempo({
        get bpm() {
          return bpmAt(seconds);
        },
        count: () => beats,
        seconds: () => seconds,
        energy: () => 1,
        drums: null,
      });
      let lean = 0;
      let push = 0;
      const angles: number[] = [];
      for (let frame = 0; frame < 480 * 8; frame += 1) {
        seconds = frame / 480;
        beats += bpmAt(seconds) / 60 / 480;
        groove.step(1 / 480, true, seconds, false);
        lean = groove.follow(lean, 0, 1, false, 1 / 480);
        push = Math.max(push, groove.sweep(0).push);
        angles.push(lean);
      }
      return { angles, push, peak: Math.max(...angles.slice(480 * 4).map(Math.abs)) };
    };
    const slow = swing(() => 120);
    const fast = swing(() => 176);
    expect(fast.peak / slow.peak).toBeCloseTo(0.8, 1);
    expect(fast.push).toBeCloseTo(slow.push, 1);
    const { angles } = swing((seconds) => (seconds < 6 ? 88 : 176));
    const steps = angles.map((angle, i) => Math.abs(angle - (angles[i - 1] ?? angle)));
    expect(Math.max(...steps.slice(480 * 5.9, 480 * 6.1))).toBeLessThan(0.05);
  });
});
