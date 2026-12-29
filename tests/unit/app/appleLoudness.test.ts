import { atom } from 'jotai/vanilla';
import { expect, onTestFinished, test, vi } from 'vitest';
import { initializeImmersivePrefs } from '../../../src/app/immersivePrefs.ts';
import { startSharedAnalysis } from '../../../src/app/sharedAnalysis.ts';
import type { PcmHost } from '../../../src/immersive/analysis/hostPcmSource.ts';
import { trackDynamicsAtom } from '../../../src/immersive/gauges/trackDynamics.ts';
import { chooseOnlineAnalysis } from '../../../src/immersive/page/immersivePrefs.ts';
import { playingMixAtom, startAudioMix } from '../../../src/playback/audioMix.ts';
import { startAudioSettings } from '../../../src/playback/audioSettings.ts';
import { startOnlineQuality } from '../../../src/playback/onlineQuality.ts';
import type { AnalysisCacheClient } from '../../../src/server/analysisCache.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { musicStatusRead, musicStatusSources } from '../../fixtures/music.ts';
import { flush, startPlayingTrack } from '../../fixtures/playingTrack.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

const VERSION = 'am-d1.' + 'a'.repeat(16) + '.' + '1'.repeat(64);
const PATH = 'http://127.0.0.1:5198/music/stream/am/62.m4a?q=flac&mix=binaural&rg=1';

async function setup() {
  const player = await startPlayingTrack();
  const { store, host } = player;
  initializeImmersivePrefs(store);
  host.answer('replaygain.getSettings', {
    success: true,
    sourceMode: 'auto',
    processingMode: 'gain_and_peak',
    preampWithRg: 0,
    preampWithoutRg: 0,
    active: false,
  });
  const audio = startAudioSettings(store, host.fb);
  await audio.ready;
  onTestFinished(() => audio.dispose());
  chooseOnlineAnalysis(store, 'segments', null);
  const quality = startOnlineQuality(store, createMemoryConfigWriter(host.fb), host.fb);
  await quality.setLoudness(true);
  const records = new Map<string, string>();
  const cache: AnalysisCacheClient = {
    get: async (key) => records.get(key) ?? null,
    put: async (key, data) => {
      records.set(key, data);
    },
    usage: async () => ({ bytes: 0, count: records.size }),
    clear: async () => records.clear(),
  };
  const signals: AbortSignal[] = [];
  const releases: Array<() => void> = [];
  const pcm: PcmHost = {
    audio: {
      decodePcm: async (_path, options) => {
        const signal = options?.signal;
        if (!signal) throw Error('缺少取消信号');
        signals.push(signal);
        await new Promise<void>((resolve) => releases.push(resolve));
        const plane = Float32Array.from(
          { length: 96000 },
          (_, i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / 48000),
        );
        return {
          sampleRate: 48000,
          frames: plane.length,
          channels: 2,
          start: 0,
          getChannelView: () => plane,
          toAudioBuffer: () => {
            throw Error('不应复制样本');
          },
          release() {},
        };
      },
    },
  };
  const shared = startSharedAnalysis(store, cache, pcm);
  const state = atom(
    musicStatusRead(
      musicStatusSources(['am']).map((source) => ({
        ...source,
        module: 'apple',
        capabilities: { ...source.capabilities, mixes: ['binaural', 'downmix'] },
      })),
    ),
  );
  const report = startAudioMix(store, {
    apple: { installed: atom(true), account: atom({ status: 'unknown' } as const) },
    port: atom(5198),
    status: { state },
    client: { audioMix: async () => ({ actualMix: 'binaural', dynamicsKey: VERSION }) },
  });
  onTestFinished(() => {
    shared.dispose();
    report.dispose();
    quality.dispose();
    player.playback.dispose();
    for (const release of releases) release();
  });
  const start = async (duration = 2) => {
    player.play(makeTrack({ path: PATH, duration, sampleRate: 48000, channels: 2 }));
    host.emit('playback:stateChanged', {
      state: 'playing',
      position: 0,
      duration,
      canSeek: true,
      hostTime: Date.now(),
    });
    await vi.waitFor(() => expect(store.get(playingMixAtom)?.dynamicsKey).toBe(VERSION));
    await flush();
  };
  return {
    player,
    shared,
    start,
    records,
    signals,
    model: () => store.get(trackDynamicsAtom),
    release: () => releases.shift()?.(),
  };
}

test('起播时不抢读，随后自动分析。两处界面共享读数，重播直接用缓存', async () => {
  const { player, shared, start, records, signals, release, model } = await setup();
  await start();
  expect(signals).toHaveLength(0);
  player.seek(1);
  await vi.waitFor(() => expect(model().status).toBe('loading'));
  await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0));
  const first = shared.requestDynamics(atom(true));
  const second = shared.requestDynamics(atom(true));
  first.dispose();
  await flush();
  expect(signals[0]?.aborted).toBe(false);
  release();
  await vi.waitFor(() => expect(model().status).toBe('ready'));
  expect(model().result?.integrated).toBeCloseTo(-20, 1);
  expect(model().result?.truePeak).toBeCloseTo(-20, 1);
  expect(JSON.parse(records.get(VERSION) ?? 'null')).toMatchObject({
    integrated: model().result?.integrated,
    truePeak: model().result?.truePeak,
  });
  second.dispose();
  player.stop();
  await flush();
  await start();
  player.seek(1);
  await vi.waitFor(() => expect(model().status).toBe('ready'));
  expect(signals).toHaveLength(1);
});

test.each([true, false])(
  '换曲时没有时长，播放状态补齐后继续测量，信息页可见=%s',
  async (visible) => {
    const { player, shared, start, signals, release, model } = await setup();
    const view = shared.requestDynamics(atom(visible));
    onTestFinished(() => view.dispose());
    await start(0);
    expect(signals).toHaveLength(0);
    player.host.emit('playback:stateChanged', {
      state: 'playing',
      position: 1,
      duration: 2,
      canSeek: true,
      hostTime: Date.now(),
    });
    await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0));
    release();
    await vi.waitFor(() => expect(model().status).toBe('ready'));
    expect(model().result?.integrated).toBeCloseTo(-20, 1);
  },
);

test('宿主停止应用 ReplayGain 时取消自动测量，不改 Apple Music 的单独选择', async () => {
  const { player, start, signals, release, records } = await setup();
  await start();
  player.seek(1);
  await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0));
  player.host.answer('replaygain.getSettings', {
    success: true,
    sourceMode: 'auto',
    processingMode: 'peak',
    preampWithRg: 0,
    preampWithoutRg: 0,
    active: false,
  });
  player.host.emit('audio:replaygainModeChanged', { mode: 3 });
  await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
  release();
  await flush();
  expect(records.size).toBe(0);
  expect(player.host.config.get('defaultTheme.music.appleLoudness')).toBe(true);
});

test('关闭在线分析时不下载。开启后换曲或再次关闭都取消在途测量，旧结果不写入', async () => {
  const { player, start, signals, release, records, model } = await setup();
  const mode = (next: 'off' | 'segments') => chooseOnlineAnalysis(player.store, next, null);
  mode('off');
  await start();
  player.seek(1);
  await flush();
  expect(signals).toHaveLength(0);
  mode('segments');
  await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0));
  mode('off');
  expect(signals[0]?.aborted).toBe(true);
  release();
  await flush();
  mode('segments');
  await vi.waitFor(() => expect(signals.length).toBeGreaterThan(1));
  player.play(makeTrack({ path: 'file://E:/other.flac' }));
  await flush();
  expect(signals[1]?.aborted).toBe(true);
  release();
  await flush();
  expect(records.size).toBe(0);
  expect(model().result).toBeNull();
});
