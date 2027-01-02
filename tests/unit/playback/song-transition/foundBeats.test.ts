import { describe, expect, it } from 'vitest';
import { arrange, type Heard } from '../../../../src/playback/song-transition/autoMix.ts';
import {
  analysisOf,
  createFoundBeats,
} from '../../../../src/playback/song-transition/foundBeats.ts';
import { LEVEL_RATE } from '../../../../src/playback/song-transition/transitionMix.ts';
import { appleTrack, soundLike } from '../../../fixtures/appleAnalysis.ts';

const A = { seconds: 200, bpm: 120, genre: 14 };
const B = { seconds: 180, bpm: 124, genre: 14 };
const WINDOW_S = 60;

/** 从第 `start` 秒起一分钟里听到的拍，每四拍一小节 */
function heardIn({ bpm }: typeof A, start: number): Heard {
  const all = Array.from({ length: 1000 }, (_, i) => (i * 60) / bpm);
  const within = (at: number) => at >= start && at < start + WINDOW_S;
  return { beats: all.filter(within), downbeats: all.filter((at, i) => i % 4 === 0 && within(at)) };
}

const startOf = (song: typeof A, last: boolean) => (last ? song.seconds - WINDOW_S : 0);

function found(song: typeof A, last: boolean, heard = heardIn(song, startOf(song, last))) {
  const start = startOf(song, last);
  const samples = soundLike(song, LEVEL_RATE, start, WINDOW_S);
  const analysis = analysisOf(heard, { samples, start }, song.seconds, last);
  return analysis && { ...analysis, offset: 0, heard };
}

function certain<T>(value: T | null): T {
  if (value === null) throw new Error('应当有结果');
  return value;
}

describe('analysisOf', () => {
  it('两首都靠自己找的拍，也能排出对拍的过渡', () => {
    const plan = certain(
      arrange(certain(found(A, true)), certain(found(B, false)), 130, A.seconds),
    );
    expect(plan.style).toMatch(/^BM - /);
    // 从拍子上开始
    expect((plan.from.start * A.bpm) / 60).toBeCloseTo(
      Math.round((plan.from.start * A.bpm) / 60),
      1,
    );
  });

  it('另一首用 Apple 的分析时也能对拍', () => {
    const apple = { ...appleTrack(B), offset: 0 };
    expect(arrange(certain(found(A, true)), apple, 130, A.seconds)?.style).toMatch(/^BM - /);
  });

  it('速度忽快忽慢、认不出小节时不给结果', () => {
    const { beats, downbeats } = heardIn(A, 140);
    const wandering = beats.map((at, i) => at + 0.15 * Math.sin(i * 1.3));
    expect(found(A, true, { beats: wandering, downbeats })).toBeNull();
    const scattered = beats.filter((_, i) => i % 5 === 0);
    expect(found(A, true, { beats, downbeats: scattered })).toBeNull();
  });
});

describe('arrange', () => {
  it('过渡里实际听到的小节与另一首错开时不对拍', () => {
    const from = certain(found(A, true));
    const to = certain(found(B, false));
    const late = to.heard.downbeats.map((at) => at + 60 / B.bpm);
    const shifted = { ...to, heard: { ...to.heard, downbeats: late } };
    expect(arrange(from, to, 130, A.seconds)).not.toBeNull();
    expect(arrange(from, shifted, 130, A.seconds)).toBeNull();
  });
});

describe('createFoundBeats', () => {
  const entry = {
    name: 'beats',
    package: null,
    received: 0,
    failure: null,
    installed: '0.1.0',
    update: null,
  } as const;

  function setup({ installed = true, fails = false } = {}) {
    const decoded: number[] = [];
    const service = createFoundBeats({
      components: async () => [{ ...entry, phase: installed ? 'installed' : 'missing' }],
      beats: async (_pcm, read) => {
        if (fails) throw new Error('模块出错');
        const { beats, downbeats } = heardIn(A, 141);
        const from = (times: readonly number[]) => times.map((at) => at - 141);
        return certain(read({ beats: from(beats), downbeats: from(downbeats) }));
      },
    });
    const read = (late = false) =>
      service.read(
        { handle: 'a', duration: A.seconds },
        { samples: soundLike(A, LEVEL_RATE, 140, WINDOW_S), start: 140 },
        {
          last: true,
          late,
          decode: async ({ start }, rate) => {
            decoded.push(start);
            return { samples: new Float32Array(rate), start };
          },
          signal: new AbortController().signal,
        },
      );
    return { decoded, read };
  }

  it('拍点换算到曲内位置，同一段只找一次', async () => {
    const { decoded, read } = setup();
    const first = await read();
    expect(first?.heard?.beats[0]).toBeCloseTo(141, 5);
    expect((await read(true))?.heard).toEqual(first?.heard);
    expect(decoded).toEqual([141]);
  });

  it('没装模块或来不及时不解码，模块出错时没有结果', async () => {
    const missing = setup({ installed: false });
    expect(await missing.read()).toBeNull();
    expect(missing.decoded).toEqual([]);
    const late = setup();
    expect(await late.read(true)).toBeNull();
    expect(late.decoded).toEqual([]);
    expect(await setup({ fails: true }).read()).toBeNull();
  });
});
