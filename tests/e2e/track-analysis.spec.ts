import { expect, test, type Page } from '@playwright/test';

async function trackInWorker(page: Page, mode: 'pulse' | 'silent' | 'cancel') {
  await page.goto('/');
  return page.evaluate(async (mode) => {
    const analysisUrl = '/src/immersive/analysis/drumAnalysis.ts';
    const onsetUrl = '/src/immersive/tempo/onsetEnvelope.ts';
    const tempoUrl = '/src/immersive/tempo/tempoSegments.ts';
    const { createDrumAnalysis }: typeof import('../../src/immersive/analysis/drumAnalysis.ts') =
      await import(analysisUrl);
    const onset: typeof import('../../src/immersive/tempo/onsetEnvelope.ts') = await import(
      onsetUrl
    );
    const { analyseTempo }: typeof import('../../src/immersive/tempo/tempoSegments.ts') =
      await import(tempoUrl);
    const rate = 22050;
    const duration = 20;
    const audio = new AudioBuffer({
      numberOfChannels: 1,
      sampleRate: rate,
      length: duration * rate,
    });
    const samples = audio.getChannelData(0);
    if (mode !== 'silent') {
      for (let beat = 0; beat < 40; beat += 1) {
        samples[Math.round((0.1 + beat * 0.5) * rate)] = 1;
      }
    }
    const bands = onset.createEnergies(duration, rate);
    if (!bands) throw new Error('无法建立分频能量表');
    const silent = new Float32Array(samples.length);
    onset.accumulateEnergies(
      { low: samples, mid: silent, high: silent, weighted: silent },
      rate,
      0,
      0,
      duration,
      bands,
    );
    const controller = new AbortController();
    const analysis = createDrumAnalysis(controller.signal);
    try {
      await analysis.add({ audio, start: 0 }, 0, duration);
      const details = await analysis.finish();
      const waiting = analysis.tempo(bands);
      if (mode === 'cancel') controller.abort();
      const track = await waiting;
      const local = await analyseTempo(onset.onsetStrength(bands), onset.framesPerSecond(rate), {
        energies: bands,
      });
      const result = (value: typeof track) => value && { ...value, beats: Array.from(value.beats) };
      return {
        worker: result(track),
        local: result(local),
        details: details?.times.length,
        bass: onset.drumHits(bands).times.length,
      };
    } finally {
      analysis.dispose();
    }
  }, mode);
}

test('鼓点分析后工作线程接着找拍，拍点与页面一致，原始分频仍能提取低频重音', async ({ page }) => {
  const result = await trackInWorker(page, 'pulse');
  expect(result.worker?.bpm).toBeCloseTo(120, 0);
  expect(result.worker).toEqual(result.local);
  expect(result.details).toBeGreaterThan(30);
  expect(result.bass).toBeGreaterThan(30);
});

test('静音的分析结果为空，和线程中止区分开', async ({ page }) => {
  const result = await trackInWorker(page, 'silent');
  expect(result.worker).toBeNull();
  expect(result.local).toBeNull();
  expect(result.details).toBe(0);
});

test('刚开始找拍时切歌，不交回旧曲目的节拍', async ({ page }) => {
  const result = await trackInWorker(page, 'cancel');
  expect(result.worker).toBeUndefined();
  expect(result.local?.bpm).toBeCloseTo(120, 0);
  expect(result.details).toBeGreaterThan(30);
});

test('整首的读数与声谱图在工作线程里算，与页面上算的一致', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const dynamicsUrl = '/src/immersive/gauges/trackDynamics.ts';
    const pictureUrl = '/src/immersive/gauges/spectrogram.ts';
    const { measureTrack }: typeof import('../../src/immersive/gauges/trackDynamics.ts') =
      await import(dynamicsUrl);
    const { measureSpectrogram }: typeof import('../../src/immersive/gauges/spectrogram.ts') =
      await import(pictureUrl);
    const rate = 44100;
    const track = { path: 'x', handle: 'x', duration: 40, sampleRate: rate, channels: 2 };
    const measure = async () => {
      let released = 0;
      const source = async (_track: unknown, range: { start: number; end: number }) => {
        const frames = Math.round((range.end - range.start) * rate);
        const planes = [440, 9000].map((hertz) =>
          Float32Array.from(
            { length: frames },
            (_, index) => 0.8 * Math.sin((2 * Math.PI * hertz * index) / rate),
          ),
        );
        return { sampleRate: rate, frames, planes, release: () => void (released += 1) };
      };
      const { signal } = new AbortController();
      const reading = await measureTrack(track, source, signal, () => true);
      let sum = 0;
      let reports = 0;
      const complete = await measureSpectrogram(track, source, signal, (data) => {
        reports += 1;
        if (data.complete) sum = data.levels.reduce((total, level) => total + level, 0);
      });
      return { reading, complete, sum, reports, released };
    };
    const remote = await measure();
    Reflect.deleteProperty(window, 'Worker');
    return { remote, local: await measure() };
  });
  expect(result.remote.reading?.integrated).toBeLessThan(0);
  expect(result.remote.reading).toEqual(result.local.reading);
  expect(result.remote).toMatchObject({ complete: true, sum: result.local.sum, released: 4 });
  // 页面上每 3 秒交一次，工作线程每段交一次
  expect(result.remote.reports).toBeLessThan(result.local.reports);
});
