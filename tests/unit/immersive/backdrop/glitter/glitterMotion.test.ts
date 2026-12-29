import { describe, expect, it } from 'vitest';
import { createGlitterMotion } from '../../../../../src/immersive/backdrop/glitter/glitterMotion.ts';
import type { BeatFeed } from '../../../../../src/immersive/scene/beatFeed.ts';

// 「流动亮片」的运动：鼓点给液体供能，攒高后流得快，停了慢慢静下来，不逐拍起落；拖动、暂停、没有鼓点数据时怎么走；换封面搅动一阵

const DT = 1 / 60;
const EVERY = 0.5;

interface Song {
  /** 每拍一个鼓点，只在 `from` 到 `to` 秒之间有；缺省整首都有。`null` 是没有鼓点数据 */
  readonly drums?: { readonly from?: number; readonly to?: number; readonly power?: number } | null;
  readonly energy?: number;
  readonly low?: (at: number) => number;
  /** 无法确定拍点，只有鼓点 */
  readonly beatless?: boolean;
}

/** 缺省按 60 帧/秒走，播放位置从 `state.at` 起，逐帧记下能量与各项走了多少 */
function play(song: Song | null, strength = 1, turnDecay = 0.2) {
  const motion = createGlitterMotion(() => 0);
  const state = { at: 10, live: true };
  const { from = 0, to = 400, power = 1 } = song?.drums ?? {};
  const times = Array.from({ length: 800 }, (_, index) => index * EVERY).filter(
    (at) => at >= from && at < to,
  );
  const feed: BeatFeed | null = song && {
    bpm: 120,
    count: () => (song.beatless ? null : state.at / EVERY),
    seconds: () => state.at,
    energy: () => song.energy ?? 1,
    drums: song.drums === null ? null : { times, strengths: times.map(() => power) },
  };
  const run = (seconds: number, rate = 1, dt = DT) => {
    const rows: Record<
      'at' | 'small' | 'wide' | 'stream' | 'flow' | 'orbit' | 'spin' | 'turn',
      number
    >[] = [];
    for (let index = 0; index < Math.round(seconds / dt); index += 1) {
      if (state.live) state.at += dt;
      const { stream, flow, orbit, spin, turn } = motion;
      motion.step(dt, {
        feed,
        low: state.live ? (song?.low?.(state.at) ?? 0) : 0,
        rate,
        strength,
        turnPerBeat: 120,
        turnDecay,
      });
      rows.push({
        at: state.at,
        small: motion.small,
        wide: motion.wide,
        stream: motion.stream - stream,
        flow: motion.flow - flow,
        orbit: motion.orbit - orbit,
        spin: motion.spin - spin,
        turn: ((motion.turn - turn) * 180) / Math.PI,
      });
    }
    return rows;
  };
  return { motion, state, run };
}
const mean = (values: readonly number[]) =>
  values.reduce((sum, one) => sum + one, 0) / values.length;
const settled = (song: Song | null, strength = 1) => {
  const { run } = play(song, strength);
  run(20);
  return mean(run(2).map((row) => row.small));
};

describe('鼓点供能', () => {
  it('鼓点进来后几秒内越流越快，停了慢慢静下来', () => {
    const { run } = play({ drums: { from: 30, to: 50 } });
    const speed = (seconds: number) => mean(run(seconds).map((row) => row.stream));
    run(19);
    const calm = speed(1);
    const early = speed(1);
    run(3);
    const late = speed(1);
    run(14);
    const full = speed(1);
    expect(early).toBeGreaterThan(calm);
    expect(late).toBeGreaterThan(2 * early);
    expect(full).toBeGreaterThan(4 * calm);
    run(2);
    expect(speed(1)).toBeGreaterThan(0.45 * full);
    run(20);
    expect(speed(1)).toBeLessThan(1.3 * calm);
  });

  it('鼓点稳定时流速不随拍子起落', () => {
    const { run } = play({});
    run(20);
    const speeds = run(4).map((row) => row.stream);
    expect(Math.max(...speeds)).toBeLessThan(1.05 * Math.min(...speeds));
  });

  it('鼓点越重、段落越响，攒得越多；力度倍数为 0 时不供能', () => {
    const full = settled({});
    expect(settled({ drums: { power: 0.5 } })).toBeLessThan(0.7 * full);
    expect(settled({ energy: 0 })).toBeLessThan(0.5 * full);
    expect(settled({}, 0)).toBeLessThan(0.01);
    expect(settled({}, 1.4)).toBeGreaterThan(full);
    expect(settled({}, 10)).toBeLessThanOrEqual(1);
  });

  it('能量先进小漩涡，再汇成大漩涡', () => {
    const { run } = play({ drums: { from: 30 } });
    run(20);
    const row = run(2).at(-1)!;
    expect(row.wide).toBeLessThan(0.7 * row.small);
    const late = run(20).at(-1)!;
    expect(late.wide).toBeGreaterThan(0.95 * late.small);
  });
});

describe('逐拍翻转', () => {
  const total = (rows: readonly { turn: number }[]) => rows.reduce((sum, row) => sum + row.turn, 0);

  it('每秒 12 帧时，即使强鼓点落在两帧之间也保留整拍的翻转角度', () => {
    for (const offset of [0, 1 / 30, 1 / 16]) {
      const { state, run } = play({});
      state.at += offset;
      run(20, 1, 1 / 12);
      expect(total(run(10, 1, 1 / 12)) / 20).toBeCloseTo(120, 0);
    }
  });

  it('最强的一拍翻转 120 度，与衰减时长无关；强度倍率按比例缩放', () => {
    for (const decay of [0.1, 0.2, 1]) {
      const { run } = play({}, 1, decay);
      run(20);
      expect(total(run(10)) / 20).toBeCloseTo(120, 0);
    }
    const { run } = play({}, 0.5);
    run(20);
    expect(total(run(10)) / 20).toBeCloseTo(60, 0);
  });

  it('拍点附近最快，下一拍之前明显减慢；衰减时长越短差别越大', () => {
    const contrast = (decay: number) => {
      const { run } = play({}, 1, decay);
      run(20);
      const rows = run(4);
      const near = (phase: number) =>
        mean(
          rows.filter((row) => Math.abs((row.at % EVERY) - phase) < 0.03).map((row) => row.turn),
        );
      return near(0.05) / near(0.4);
    };
    expect(contrast(0.2)).toBeGreaterThan(3);
    expect(contrast(0.1)).toBeGreaterThan(contrast(0.2));
    expect(contrast(1)).toBeLessThan(2);
  });

  it('翻转从拍点之前开始，不晚于拍点', () => {
    const { state, run } = play({}, 1, 0.1);
    run(20);
    state.at = Math.round(state.at / EVERY) * EVERY + 0.4;
    run(2 * DT);
    const rows = run(0.2);
    const top = rows.reduce((a, b) => (b.turn > a.turn ? b : a));
    expect(Math.min(top.at % EVERY, EVERY - (top.at % EVERY))).toBeLessThan(0.04);
  });

  it('鼓点越弱、段落越轻，翻转越少；拍点上没有鼓点时仍有轻微翻转', () => {
    const perBeat = (song: Song) => {
      const { run } = play(song);
      run(20);
      return total(run(10)) / 20;
    };
    expect(perBeat({ drums: { power: 0.5 } })).toBeCloseTo(78, 0);
    expect(perBeat({ energy: 0 })).toBeCloseTo(48, 0);
    expect(perBeat({ drums: { to: 0 } })).toBeCloseTo(36, 0);
  });

  it('无法确定拍点时跟随鼓点，忽略过弱的鼓点', () => {
    const turned = (power: number) => {
      const { run } = play({ beatless: true, drums: { power } });
      run(20);
      return total(run(10));
    };
    expect(turned(1) / 20).toBeCloseTo(120, 0);
    expect(turned(0.2)).toBe(0);
  });

  it('跳转、暂停与没有数据时不产生新的翻转', () => {
    const { state, run } = play({});
    run(20);
    state.live = false;
    run(3);
    expect(total(run(5))).toBeLessThan(0.01);
    state.at += 30;
    expect(total(run(1))).toBeLessThan(0.01);
    expect(total(play(null).run(5))).toBe(0);
  });
});

describe('没有鼓点时', () => {
  const swinging = (at: number) => (at % 1 < 0.5 ? 1 : 0);

  it('安静的段落不受实时低频起落的影响', () => {
    expect(settled({ drums: { to: 0 }, low: swinging })).toBeLessThan(0.01);
  });

  it('曲目没有鼓点数据时跟实时低频', () => {
    const plain = settled({ drums: null });
    expect(settled({ drums: null, low: () => 1 })).toBeGreaterThan(2 * plain);
  });

  it('不接音频时仍缓缓地流', () => {
    expect(settled(null)).toBeGreaterThan(0.1);
  });
});

describe('拖动、暂停与换封面', () => {
  it('跳过去的那一段鼓点不算', () => {
    const { state, run } = play({ drums: { from: 30, to: 60 } });
    run(15);
    state.at = 100;
    expect(run(3).at(-1)!.small).toBeLessThan(0.01);
  });

  it('暂停时能量散去，按倍率慢慢流，各项都不倒退', () => {
    const { state, run } = play({});
    const before = run(20).at(-1)!;
    state.live = false;
    const rows = run(20, 0.4);
    expect(rows.at(-1)!.small).toBeLessThan(0.01);
    expect(rows.at(-1)!.stream).toBeLessThan(0.2 * before.stream);
    for (const row of rows) {
      expect(Math.min(row.stream, row.flow, row.spin)).toBeGreaterThan(0);
    }
  });

  it('换封面时搅动一阵，几秒后平息，暂停时也搅得动', () => {
    const { motion, run } = play(null);
    run(5, 0.4);
    const calm = run(1, 0.4).at(-1)!;
    motion.stir();
    const peak = Math.max(...run(1, 0.4).map((row) => row.stream));
    expect(peak).toBeGreaterThan(4 * calm.stream);
    run(6, 0.4);
    expect(run(1, 0.4).at(-1)!.stream).toBeLessThan(1.1 * calm.stream);
  });

  it('加速时流动的各项按同一倍率加快，液体沿原有路线前进', () => {
    const { motion, run } = play(null);
    run(5, 0.4);
    const calm = run(1, 0.4).at(-1)!;
    motion.stir();
    const fast = run(0.5, 0.4).at(-1)!;
    const ratio = fast.stream / calm.stream;
    expect(ratio).toBeGreaterThan(2);
    expect(fast.flow / calm.flow).toBeCloseTo(ratio, 1);
    expect(fast.orbit / calm.orbit).toBeCloseTo(ratio, 1);
  });

  it('加速期间再次换曲，流速不会先掉下来', () => {
    const { motion, run } = play(null);
    run(5, 0.4);
    motion.stir();
    const before = run(0.5, 0.4).at(-1)!.stream;
    motion.stir();
    expect(Math.min(...run(0.1, 0.4).map((row) => row.stream))).toBeGreaterThan(0.95 * before);
  });
});
