import { expect, it } from 'vitest';
import { appleOffset } from '../../../../src/playback/song-transition/appleAlignment.ts';
import { appleTrack, soundLike } from '../../../fixtures/appleAnalysis.ts';

const RATE = 8000;
const SONG = { seconds: 200, bpm: 120, genre: 17 };
const { audio } = appleTrack(SONG);

it.each([0, 0.012, 0.4, -0.3])('认出同一个版本晚了 %f 秒', (late) => {
  for (const start of [0, 140]) {
    const offset = appleOffset(audio, soundLike(SONG, RATE, start, 60, late), RATE, start);
    expect(Math.abs((offset ?? NaN) - late)).toBeLessThan(0.01);
  }
});

it('不是同一个版本、片段太短或分析不全时认不出', () => {
  const other = Float32Array.from({ length: 60 * RATE }, (_, i) => Math.sin(i * 0.3) * (i % 9000));
  expect(appleOffset(audio, other, RATE, 0)).toBeNull();
  expect(appleOffset(audio, soundLike(SONG, RATE, 0, 8), RATE, 0)).toBeNull();
  const whole = soundLike(SONG, RATE, 0, 60);
  for (const broken of [null, { data: [] }, { data: [{ attributes: { beats: 1 } }] }])
    expect(appleOffset(broken, whole, RATE, 0)).toBeNull();
});
