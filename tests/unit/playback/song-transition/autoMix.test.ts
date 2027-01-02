import { describe, expect, it } from 'vitest';
import { arrange, blend } from '../../../../src/playback/song-transition/autoMix.ts';
import { appleTrack, soundLike } from '../../../fixtures/appleAnalysis.ts';

const RATE = 22_050;
const A = { seconds: 200, bpm: 100, genre: 14 };
const B = { seconds: 180, bpm: 104, genre: 14 };
const at = (song: typeof A, offset = 0) => ({ ...appleTrack(song), offset });

function arranged(position = 120, late = 0) {
  const found = arrange(at(A, late), at(B), position, A.seconds);
  if (!found) throw new Error('这一对应当能对拍');
  return found;
}

const AS_IS = { leaving: 0, entering: 0, settling: 0 };

describe('arrange', () => {
  it('速度相近的两首流行歌对拍，位置换算到本地文件', () => {
    const plan = arranged();
    expect(plan.from.start).toBeGreaterThan(120);
    expect(plan.to.start).toBeGreaterThan(0);
    expect(arranged(120, 0.4).from.start).toBeCloseTo(plan.from.start + 0.4, 2);
  });

  it('离过渡的起点只剩一秒时，仍从原来的地方开始', () => {
    const { start } = arranged().from;
    expect(arranged(start - 1).from.start).toBeCloseTo(start, 2);
  });

  it('速度差得远、或已经来不及时不对拍', () => {
    expect(arrange(at(A), at({ ...B, bpm: 140 }), 120, A.seconds)).toBeNull();
    expect(arrange(at(A), at(B), 199, A.seconds)).toBeNull();
  });

  it('要舍去太长的结尾时不对拍', () => {
    expect(arrange(at(A), at(B), 120, A.seconds + 60)).toBeNull();
  });
});

describe('blend', () => {
  it('两端与原声相接，下一首开头不会漏出没处理过的声音', () => {
    const plan = arranged();
    const from = soundLike(A, RATE, plan.from.start, plan.from.length);
    const to = soundLike(B, RATE, plan.to.start, plan.to.length + 12);
    const mixed = blend(plan, RATE, [from, from], [to, to], AS_IS);
    if (!mixed) throw new Error('应当渲染得出');
    const [left] = mixed.channels;
    expect(left[0]).toBeCloseTo(from[0] ?? NaN, 3);
    const end = Math.round((mixed.enterAt - plan.to.start) * RATE);
    for (let i = 1; i <= 20; i += 1) expect(left.at(-i)).toBeCloseTo(to[end - i] ?? NaN, 2);
    expect(mixed.switchAt).toBeLessThan(left.length / RATE);

    const silent = new Float32Array(from.length);
    const alone = blend(plan, RATE, [silent, silent], [to, to], AS_IS)?.channels[0];
    expect(Math.max(...(alone?.subarray(0, RATE * 0.2) ?? [1]))).toBeLessThan(0.01);
  });

  it('下一首恢复到原来的音量后与原声一致，峰值超过满刻度的也不削', () => {
    const plan = arranged();
    const from = soundLike(A, RATE, plan.from.start, plan.from.length);
    const raw = soundLike(B, RATE, plan.to.start, plan.to.length + 24);
    const scale = 1.3 / raw.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0);
    const loud = raw.map((x) => x * scale);
    const balance = { leaving: 0, entering: -6, settling: 12 };
    const mixed = blend(plan, RATE, [from, from], [loud.slice(), loud.slice()], balance);
    if (!mixed) throw new Error('应当渲染得出');
    const end = Math.round((mixed.enterAt - plan.to.start) * RATE);
    const tail = RATE * 0.5;
    const worst = Math.max(
      ...Array.from({ length: tail }, (_, i) => {
        const gain = 10 ** ((-6 * (i + 1)) / (12 * RATE) / 20);
        return Math.abs((mixed.channels[0].at(-1 - i) ?? 0) - (loud[end - 1 - i] ?? 0) * gain);
      }),
    );
    expect(worst).toBeLessThan(0.01);
  });
});
