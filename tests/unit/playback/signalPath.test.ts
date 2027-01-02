import type { AudioSpectrumPayload, SpectrumSubscription } from 'foo-webview-sdk';
import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { ReplayGainSettings } from '../../../src/playback/audioSettings.ts';
import { startPlayback } from '../../../src/playback/playback.ts';
import {
  replayGainScale,
  signalPathAtom,
  signalPathOf,
  startSignalReadings,
  type GainTags,
  type SignalPathInput,
  type SignalReadingsFace,
} from '../../../src/playback/signalPath.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const GAIN: ReplayGainSettings = {
  source: 'track',
  processing: 'gain',
  preampWithRg: 0,
  preampWithoutRg: 0,
};
const TAGS: GainTags = { trackGain: -6, albumGain: -8, trackPeak: 0.9, albumPeak: 1 };
const NO_TAGS: GainTags = { trackGain: null, albumGain: null, trackPeak: null, albumPeak: null };

const decibels = (settings: Partial<ReplayGainSettings>, tags: GainTags | null) => {
  const scale = replayGainScale({ ...GAIN, ...settings }, tags);
  return scale === null ? null : Number((20 * Math.log10(scale)).toFixed(2));
};

describe('replayGainScale', () => {
  it('取所选来源的增益加前置增益，没有时改用另一种', () => {
    expect(decibels({}, TAGS)).toBe(-6);
    expect(decibels({ source: 'album', preampWithRg: 2 }, TAGS)).toBe(-6);
    expect(decibels({}, { ...TAGS, trackGain: null })).toBe(-8);
    expect(decibels({ source: 'album' }, { ...TAGS, albumGain: null })).toBe(-6);
  });

  it('没有增益信息或不选来源时，只加另一档前置增益', () => {
    expect(decibels({ preampWithRg: 3, preampWithoutRg: -4 }, NO_TAGS)).toBe(-4);
    expect(decibels({ source: 'none', preampWithoutRg: -4 }, TAGS)).toBe(-4);
  });

  it('限制峰值：放大后超过满刻度才压到满刻度，不加增益时同样限制', () => {
    const loud = { ...TAGS, trackGain: 6, trackPeak: 0.8 };
    expect(decibels({ processing: 'gain_and_peak' }, loud)).toBe(1.94);
    expect(decibels({ processing: 'gain_and_peak' }, TAGS)).toBe(-6);
    expect(decibels({ processing: 'peak' }, TAGS)).toBe(0);
    expect(decibels({ processing: 'peak' }, { ...TAGS, trackPeak: 1.25 })).toBe(-1.94);
  });

  it('按播放顺序选来源或标签没读到时算不出；不处理时是 1', () => {
    expect(replayGainScale({ ...GAIN, source: 'auto' }, TAGS)).toBeNull();
    expect(replayGainScale(GAIN, null)).toBeNull();
    expect(replayGainScale({ ...GAIN, source: 'auto', processing: 'none' }, null)).toBe(1);
  });
});

/** 24 位 96 kHz 的无损，独占输出，没有任何处理 */
const CLEAN: SignalPathInput = {
  track: { sampleRate: 96000 },
  format: { lossless: true, bits: 24 },
  readings: { gains: TAGS, rate: 96000 },
  settings: {
    replayGain: { ...GAIN, processing: 'none' },
    dsps: [],
    transitionDsp: false,
    bitDepth: 24,
    dither: false,
  },
  device: { exclusive: true, usesBitDepth: true },
  volumeDb: 0,
  muted: false,
};

describe('signalPathOf', () => {
  it('全程没有改动时是 Bit-Perfect；输出位深高于音源、暂停读不到采样率时也是', () => {
    expect(signalPathOf(CLEAN)).toEqual({
      gain: { mode: 'off', db: 0 },
      output: { rate: 96000, bits: 24, dither: false },
      volumeDb: 0,
      bitPerfect: true,
    });
    const paused = signalPathOf({ ...CLEAN, readings: { gains: TAGS, rate: null } });
    expect(paused).toMatchObject({ output: { rate: 96000 }, bitPerfect: true });
    const cd = signalPathOf({ ...CLEAN, format: { lossless: true, bits: 16 } });
    expect(cd.bitPerfect).toBe(true);
  });

  it.each<readonly [string, Partial<SignalPathInput>]>([
    ['有损', { format: { lossless: false, bits: null } }],
    ['位深不明', { format: { lossless: true, bits: null } }],
    ['格式没读到', { format: 'pending' }],
    ['DSD', { format: { lossless: true, bits: 1 } }],
    ['32 位', { format: { lossless: true, bits: 32 } }],
    ['加了增益', { settings: { ...CLEAN.settings, replayGain: GAIN } }],
    ['增益算不出', { settings: { ...CLEAN.settings, replayGain: { ...GAIN, source: 'auto' } } }],
    ['ReplayGain 设置没读到', { settings: { ...CLEAN.settings, replayGain: null } }],
    ['有 DSP', { settings: { ...CLEAN.settings, dsps: ['Equalizer'] } }],
    ['智能过渡的 DSP', { settings: { ...CLEAN.settings, transitionDsp: true } }],
    ['DSP 没读到', { settings: { ...CLEAN.settings, dsps: null } }],
    ['开了抖动', { settings: { ...CLEAN.settings, dither: true } }],
    ['输出位深更低', { settings: { ...CLEAN.settings, bitDepth: 16 } }],
    ['变了采样率', { readings: { gains: TAGS, rate: 48000 } }],
    ['调过音量', { volumeDb: -0.5 }],
    ['静音', { muted: true }],
    ['共享输出', { device: { exclusive: false, usesBitDepth: false } }],
    ['没有设备', { device: null }],
  ])('%s：不是 Bit-Perfect', (_, change) => {
    expect(signalPathOf({ ...CLEAN, ...change }).bitPerfect).toBe(false);
  });

  it('位深与抖动只对使用这两项设置的模块写出；有 DSP 又没有声音时不写采样率', () => {
    const shared = { exclusive: false, usesBitDepth: false };
    const dithered = { ...CLEAN.settings, dither: true };
    expect(signalPathOf({ ...CLEAN, settings: dithered }).output).toMatchObject({ dither: true });
    expect(signalPathOf({ ...CLEAN, settings: dithered, device: shared }).output).toEqual({
      rate: 96000,
      bits: null,
      dither: false,
    });
    const resampled = signalPathOf({
      ...CLEAN,
      settings: { ...CLEAN.settings, dsps: ['Resampler'] },
      readings: { gains: TAGS, rate: null },
    });
    expect(resampled.output.rate).toBeNull();
  });

  it('写出起作用的是哪一种增益', () => {
    const modeOf = (replayGain: Partial<ReplayGainSettings>) =>
      signalPathOf({
        ...CLEAN,
        settings: { ...CLEAN.settings, replayGain: { ...GAIN, ...replayGain } },
      }).gain.mode;
    expect(modeOf({ source: 'album' })).toBe('album');
    expect(modeOf({ source: 'auto' })).toBe('auto');
    expect(modeOf({ processing: 'peak' })).toBe('peak');
    expect(modeOf({ processing: 'none' })).toBe('off');
    expect(modeOf({ source: 'none' })).toBe('off');
    expect(modeOf({ source: 'none', preampWithoutRg: -3 })).toBe('preamp');
  });
});

function evaluated(result: string) {
  return { success: true as const, path: '', pattern: '', result, infoAvailable: true };
}

/** 收着回调的频谱订阅，用 `frame` 推一帧 */
function frames() {
  const open = new Set<(frame: AudioSpectrumPayload) => void>();
  const subscribeSpectrum = ((callback: (frame: AudioSpectrumPayload) => void) => {
    open.add(callback);
    const close = () => void open.delete(callback);
    return Object.assign(close, { ready: new Promise<never>(() => {}) }) as SpectrumSubscription;
  }) as SignalReadingsFace['audio']['subscribeSpectrum'];
  const frame = (sampleRate: number) => {
    const payload: AudioSpectrumPayload = {
      output: 'bands',
      spectrum: [],
      bands: 8,
      fftSize: 1024,
      scale: 'weighted',
      sampleRate,
      minFrequency: 20,
      maxFrequency: sampleRate / 2,
      state: 'playing',
      streamTime: 0,
      hostTime: 0,
    };
    for (const callback of open) callback(payload);
  };
  return { subscribeSpectrum, frame, open };
}

async function start(host: UnitHost) {
  const store = createStore();
  const playback = startPlayback(store, host.fb);
  const audio = frames();
  const service = startSignalReadings(store, { titleformat: host.fb.titleformat, audio });
  await playback.ready;
  host.emit('playback:trackChanged', makeTrack({ sampleRate: 44100 }));
  await settle();
  const evals = () => host.callsTo('titleformat.eval').length;
  return { store, service, audio, evals, output: () => store.get(signalPathAtom).output };
}

describe('startSignalReadings', () => {
  it('没有界面要时什么都不读；几处同时要只订一份，最后一处停止后退订', async () => {
    const host = installFakeHost();
    host.answer('titleformat.eval', evaluated('-6.00 dB|||'));
    const { service, audio, evals } = await start(host);
    expect([evals(), audio.open.size]).toEqual([0, 0]);
    const first = service.watch();
    const second = service.watch();
    await settle();
    expect([evals(), audio.open.size]).toEqual([1, 1]);
    first();
    first();
    expect(audio.open.size).toBe(1);
    second();
    expect(audio.open.size).toBe(0);
  });

  it('送出的采样率取自声音数据，换曲后作废，标签跟着重读', async () => {
    const host = installFakeHost();
    host.answer('titleformat.eval', evaluated('-6.00 dB|||'));
    const { service, audio, evals, output } = await start(host);
    service.watch();
    await settle();
    audio.frame(192000);
    expect(output().rate).toBe(192000);
    // 停止后的帧不带采样率
    audio.frame(0);
    expect(output().rate).toBe(192000);
    host.emit('playback:trackChanged', makeTrack({ path: 'file://E:/b.flac', title: 'b' }));
    await settle();
    expect(output().rate).toBeNull();
    expect(evals()).toBe(2);
    service.dispose();
    expect(audio.open.size).toBe(0);
  });

  it('标签读失败时增益算不出，不当作没有增益', async () => {
    const host = installFakeHost();
    host.answer('titleformat.eval', hostFailure('OPERATION_FAILED'));
    const { store, service } = await start(host);
    service.watch();
    await settle();
    expect(store.get(signalPathAtom).bitPerfect).toBe(false);
    service.dispose();
  });
});
