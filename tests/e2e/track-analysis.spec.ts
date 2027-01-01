import { expect, test, type Page } from '@playwright/test';
import { installPageHost } from '../fixtures/pageHost.ts';
import { makeTrack } from '../fixtures/tracks.ts';

async function playApple(page: Page, source: 'beats' | 'absent' | 'error') {
  const track = makeTrack({
    path: 'http://127.0.0.1:5198/music/stream/am/42.m4a?q=flac24bit',
    duration: 45,
    sampleRate: 192000,
  });
  const host = await installPageHost(page);
  host.answer('playback.getState', {
    success: true,
    state: 'playing',
    canSeek: true,
    canPause: true,
  });
  host.answer('playback.getCurrentTrack', { success: true, found: true, track });
  host.answer('playback.getPosition', {
    success: true,
    position: 0,
    duration: track.duration,
    path: track.path,
    subsong: 0,
    hostTime: Date.now(),
  });
  await page.route('**/src/main.tsx', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' }),
  );
  await page.goto('/');
  return page.evaluate(async (source) => {
    const jotai = '/node_modules/jotai/dist/vanilla.js';
    const playback = '/src/playback/playback.ts';
    const shared = '/src/app/sharedAnalysis.ts';
    const analysis = '/src/immersive/analysis/trackAnalysis.ts';
    const prefs = '/src/immersive/page/immersivePrefs.ts';
    const init = '/src/app/immersivePrefs.ts';
    const facts = '/src/server/musicFacts.ts';
    const { atom, createStore }: typeof import('jotai/vanilla') = await import(jotai);
    const { startPlayback }: typeof import('../../src/playback/playback.ts') = await import(
      playback
    );
    const { startSharedAnalysis }: typeof import('../../src/app/sharedAnalysis.ts') = await import(
      shared
    );
    const { trackAnalysisAtom }: typeof import('../../src/immersive/analysis/trackAnalysis.ts') =
      await import(analysis);
    const { chooseOnlineAnalysis }: typeof import('../../src/immersive/page/immersivePrefs.ts') =
      await import(prefs);
    const { initializeImmersivePrefs }: typeof import('../../src/app/immersivePrefs.ts') =
      await import(init);
    const { readMusicAbout }: typeof import('../../src/server/musicFacts.ts') = await import(facts);
    const store = createStore();
    const player = startPlayback(store);
    await player.ready;
    initializeImmersivePrefs(store);
    chooseOnlineAnalysis(store, 'segments', null);
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reply = () => {};
    const lookup = new Promise<void>((resolve) => {
      reply = resolve;
    });
    const saved = new Map<string, string>();
    const service = startSharedAnalysis(
      store,
      {
        get: async (key) => saved.get(key) ?? null,
        put: async (key, value) => void saved.set(key, value),
        usage: async () => ({ count: saved.size, bytes: 0 }),
        clear: async () => saved.clear(),
      },
      {
        audio: {
          async decodePcm(_path, options) {
            await pending;
            const rate = 22050;
            const first = Math.round((options?.start ?? 0) * rate);
            const frames = Math.round((options?.end ?? 0) * rate) - first;
            const audio = new AudioBuffer({
              sampleRate: rate,
              length: frames,
              numberOfChannels: 1,
            });
            const samples = audio.getChannelData(0);
            for (let i = 0; i < frames; i++) {
              if ((first + i) % rate === Math.round(0.75 * rate)) samples[i] = 0.95;
            }
            return {
              start: first / rate,
              sampleRate: rate,
              channels: 1,
              frames,
              getChannelView: () => samples,
              toAudioBuffer: () => audio,
              release() {},
            };
          },
        },
      },
      {
        about: async () => {
          await lookup;
          if (source === 'error') throw new Error('平台暂时不可用');
          if (source === 'absent') return null;
          return readMusicAbout({
            bpm: 120,
            analysis: {
              beats: { times: Array.from({ length: 90 }, (_, i) => 0.25 + i / 2), bars: [0.25] },
            },
          });
        },
      },
    );
    const read = () => store.get(trackAnalysisAtom);
    function until(ready: () => boolean) {
      if (ready()) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const done = () => {
          if (ready()) {
            off();
            resolve();
          } else if (read().status === 'failed') {
            off();
            reject(new Error('未能分析当前曲目'));
          }
        };
        const off = store.sub(trackAnalysisAtom, done);
      });
    }
    const light = service.request(atom(true));
    try {
      if (source === 'beats') {
        reply();
        await until(() => read().beats !== null);
      }
      const first = { bpm: read().beats?.bpm, beat: store.get(service.beats)?.[0] };
      release();
      await until(() => !!read().drums?.details?.times.length);
      const early = {
        status: read().status,
        last: read().drums?.details?.times.at(-1),
        fill: store.get(service.beats)?.find((beat) => beat.kind === 'fill')?.time,
        cached: saved.size,
        wave: !!read().bands,
      };
      const whole = source === 'beats' ? service.request(atom(true), 'whole') : null;
      reply();
      await until(() => read().status === 'ready');
      const final = {
        beats: read().beats?.beats.length,
        drums: read().drums?.details?.times.length,
        cached: saved.size,
        wave: read().bands?.weighted.length,
      };
      whole?.dispose();
      return { first, early, final };
    } finally {
      reply();
      release();
      light.dispose();
      service.dispose();
      player.dispose();
    }
  }, source);
}

test('按需读取时，Apple 拍点和首段鼓点先供画面使用，整轨读完才保存', async ({ page }) => {
  const result = await playApple(page, 'beats');
  expect(result.first).toEqual({ bpm: 120, beat: { time: 0.25, kind: 'main' } });
  expect(result.early).toMatchObject({ status: 'loading', fill: 0.75, cached: 0, wave: false });
  expect(result.early.last).toBeLessThan(8);
  expect(result.final).toEqual({ beats: 90, drums: 45, cached: 1, wave: 1024 });
});

for (const reason of ['absent', 'error'] as const) {
  test(`首段鼓点就绪后平台未能提供拍点，继续整曲找拍：${reason}`, async ({ page }) => {
    const result = await playApple(page, reason);
    expect(result.early).toMatchObject({ status: 'loading', cached: 0, wave: false });
    expect(result.early.last).toBeLessThan(8);
    expect(result.final).toMatchObject({ drums: 45, wave: 1024, cached: 1 });
    expect(result.final.beats).toBeGreaterThan(20);
  });
}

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
