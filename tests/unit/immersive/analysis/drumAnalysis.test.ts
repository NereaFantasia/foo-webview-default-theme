import { expect, test } from 'vitest';
import { createDrumAnalysis } from '../../../../src/immersive/analysis/drumAnalysis.ts';

async function analyse(rate: number, ends: number[], level: (t: number) => number) {
  const controller = new AbortController();
  const analysis = createDrumAnalysis(controller.signal);
  try {
    let from = 0;
    for (const to of ends) {
      const first = Math.round(Math.max(0, from - 0.5) * rate);
      const length = Math.round(to * rate) - first;
      const samples = Float32Array.from({ length }, (_, i) => level((first + i) / rate));
      const audio: AudioBuffer = {
        numberOfChannels: 1,
        sampleRate: rate,
        length,
        duration: length / rate,
        getChannelData: () => samples,
        copyFromChannel: (dest, _channel, offset = 0) =>
          dest.set(samples.subarray(offset, offset + dest.length)),
        copyToChannel: (src, _channel, offset = 0) =>
          samples.set(src.subarray(0, length - offset), offset),
      };
      await analysis.add({ audio, start: first / rate }, from, to);
      from = to;
    }
    const result = await analysis.finish();
    if (!result) throw new Error('未取得鼓点');
    return result;
  } finally {
    analysis.dispose();
  }
}

test.each([44100, 48000])('原采样率 %i Hz 的持续音不在解码段交界处产生敲击', async (rate) => {
  const tone = (t: number) => 0.3 * Math.sin(2 * Math.PI * 440 * t + 0.13);
  const whole = await analyse(rate, [4], tone);
  const parts = await analyse(rate, [0.93457, 1.86914, 2.80371, 3.73828, 4], tone);
  expect(parts.times).toHaveLength(0);
  expect(parts).toEqual(whole);
});

test('有预滚的下一段补齐段尾，整秒边界的平稳电平不触发鼓点', async () => {
  const parts = await analyse(44100, [1, 2, 3, 4], () => 0.25);
  expect(parts.times).toHaveLength(0);
});

test('曲首和曲尾确有短促敲击时保留，两侧补零不再各产生一次敲击', async () => {
  const rate = 48000;
  const hits = await analyse(rate, [1.32457, 2], (t) =>
    t === 0 || Math.round(t * rate) === 2 * rate - 1 ? 0.9 : 0,
  );
  expect(hits.times).toHaveLength(2);
  expect(hits.times[0]).toBe(0);
  expect(hits.times[1]).toBeCloseTo(2, 1);
});
