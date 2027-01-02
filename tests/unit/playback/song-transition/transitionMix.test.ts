import { describe, expect, it } from 'vitest';
import {
  audibleEnd,
  joinOf,
  overlay,
  type Excerpt,
} from '../../../../src/playback/song-transition/transitionMix.ts';

const RATE = 8000;
const LOUD = 0.5;
const quieter = (db: number) => LOUD * 10 ** (-db / 20);

/** 一段 200 Hz 的声音，`level(t)` 给出第 t 秒的振幅 */
const sound = (seconds: number, level: (t: number) => number, start = 0): Excerpt => ({
  start,
  samples: Float32Array.from(
    { length: seconds * RATE },
    (_, i) => level(i / RATE) * Math.sin((2 * Math.PI * 200 * i) / RATE),
  ),
});
/** 第 25 秒停下，片尾还有 5 秒静音 */
const clean = sound(30, (t) => (t < 25 ? LOUD : 0), 100);
const prompt = sound(30, (t) => (t < 2 ? 0 : LOUD));

function joined(ending: Excerpt, opening: Excerpt) {
  const join = joinOf(ending, opening, RATE);
  if (!join) throw new Error('应当能接');
  /** 下一首进来时上一首放到哪里 */
  return { ...join, enters: join.leaveAt + join.delay };
}

describe('joinOf', () => {
  it('收得干脆时，上一首停下的同时下一首进来，两头的静音都跳过', () => {
    const join = joined(clean, prompt);
    expect(join.enters).toBeGreaterThan(124);
    expect(join.enters).toBeLessThanOrEqual(125);
    expect(join.enterFrom).toBeCloseTo(2, 0);
    expect(join.leaveAt + join.length).toBeGreaterThan(125);
    expect(audibleEnd(clean, RATE)).toBeCloseTo(125, 1);
  });

  it('渐弱的结尾轻下去之后下一首才进来，余下的叠着放完', () => {
    // 从第 20 秒起每秒轻 4 dB
    const join = joined(
      sound(40, (t) => quieter(Math.max(0, t - 20) * 4)),
      prompt,
    );
    expect(join.enters).toBeGreaterThan(24);
    expect(join.enters).toBeLessThan(28);
    expect(join.leaveAt + join.length).toBeGreaterThan(33);
  });

  it('结尾是安静的演奏时，只有最后几秒叠着下一首', () => {
    const coda = sound(60, (t) => (t < 40 ? LOUD : t < 58 ? quieter(30) : 0));
    expect(joined(coda, prompt).enters).toBeCloseTo(50.5, 0);
  });

  it('上一首收得响、下一首前奏很轻时，前奏藏在结尾下面，正式开始的地方接在收尾处', () => {
    const intro = sound(30, (t) => (t < 8 ? quieter(24) : LOUD));
    const join = joined(clean, intro);
    expect(Math.abs(join.enters + 8 - 125)).toBeLessThan(1);
    expect(join.enterFrom).toBeLessThan(0.1);
    expect(join.switchAt).toBeCloseTo(8, 0);

    // 上一首的结尾同样轻时藏不住，照常接在后面
    const faint = sound(30, (t) => (t < 10 ? LOUD : t < 25 ? quieter(20) : 0));
    expect(joined(faint, intro).switchAt).toBeLessThan(1);
  });

  it('整首都轻的歌按自己的平常音量判断，不会把还在演奏的当成已经收尾', () => {
    const soft = sound(30, (t) => (t < 25 ? quieter(40) : 0));
    expect(joined(soft, prompt).enters).toBeGreaterThan(24);
  });

  it('任一首没有声音时不接', () => {
    const silent = sound(30, () => 0);
    expect(joinOf(silent, prompt, RATE)).toBeNull();
    expect(joinOf(clean, silent, RATE)).toBeNull();
  });
});

describe('overlay', () => {
  it('两首都保持原来的音量，下一首从指定时刻起响，上一首到末尾时放完', () => {
    const tail = new Float32Array(2 * RATE).fill(0.2);
    const head = new Float32Array(2 * RATE).fill(0.3);
    overlay([tail], [head], RATE, 0.5);
    expect(tail[RATE * 0.4]).toBeCloseTo(0.2);
    expect(tail[RATE]).toBeCloseTo(0.5);
    expect(tail.at(-1)).toBeCloseTo(0.3);
  });

  it('叠出的峰值不超过满刻度', () => {
    const tail = new Float32Array(2 * RATE).fill(0.8);
    overlay([tail], [new Float32Array(2 * RATE).fill(0.8)], RATE, 0.5);
    expect(Math.max(...tail)).toBeLessThanOrEqual(1);
    expect(tail[0]).toBeCloseTo(0.8);
  });
});
