import type { Track } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AppleAccount } from '../../../src/playback/appleMusic.ts';
import {
  analysisTrack,
  audioKeyOf,
  playingMixAtom,
  startAudioMix,
} from '../../../src/playback/audioMix.ts';
import {
  APPLE_MIX,
  APPLE_LOUDNESS,
  ONLINE_QUALITY,
  startOnlineQuality,
} from '../../../src/playback/onlineQuality.ts';
import { trackKeyOf } from '../../../src/playback/playbackContract.ts';
import type { AudioMixReport } from '../../../src/server/musicMix.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { musicStatusRead, musicStatusSources } from '../../fixtures/music.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const PLAIN = 'http://127.0.0.1:5132/music/stream/am/7.m4a?q=flac';
const BINAURAL = PLAIN + '&mix=binaural';
const DOWNMIX = PLAIN + '&mix=downmix';

function setup(audioMix: (path: string) => Promise<AudioMixReport>) {
  const store = createStore();
  const port = atom<number | null>(5132);
  const account = atom<AppleAccount>({ status: 'unknown' });
  const installed = atom(true);
  const playback = atom<{ track: Track | null; trackGeneration: number }>({
    track: null,
    trackGeneration: 0,
  });
  const state = atom(
    musicStatusRead(
      musicStatusSources(['am']).map((source) => ({
        ...source,
        module: 'apple',
        capabilities: { ...source.capabilities, mixes: ['binaural', 'downmix'] },
      })),
    ),
  );
  const service = startAudioMix(store, {
    status: { state },
    client: { audioMix },
    apple: { installed, account },
    port,
    playback,
  });
  onTestFinished(() => service.dispose());
  const target = analysisTrack(atom((get) => get(playback).track));
  const play = (path: string) =>
    store.set(playback, (last) => ({
      track: makeTrack({ path }),
      trackGeneration: last.trackGeneration + 1,
    }));
  return { store, play, port, account, service, target, state };
}

describe('Apple Music 空间音频', () => {
  it('默认关闭，设置空间混音不更改立体声默认音质', async () => {
    const store = createStore();
    const host = installFakeHost();
    host.config.set(ONLINE_QUALITY.key, 'flac24bit');
    host.config.set(APPLE_MIX.key, 'other');
    const service = startOnlineQuality(store, createMemoryConfigWriter(host.fb), host.fb);
    onTestFinished(() => service.dispose());
    await vi.waitFor(() => expect(store.get(ONLINE_QUALITY.atom)).toBe('flac24bit'));
    expect(store.get(APPLE_MIX.atom)).toBe('stereo');
    expect(store.get(APPLE_LOUDNESS.atom)).toBe(false);
    expect(await service.setLoudness(true)).toBe(true);
    expect(host.config.get(APPLE_LOUDNESS.key)).toBe(true);
    expect(await service.setMix('binaural')).toBe(true);
    expect(host.config.get(APPLE_MIX.key)).toBe('binaural');
    expect(host.config.get(ONLINE_QUALITY.key)).toBe('flac24bit');
    expect(await service.set('320k')).toBe(true);
    expect(store.get(APPLE_MIX.atom)).toBe('binaural');
    expect(store.get(APPLE_LOUDNESS.atom)).toBe(true);
  });

  it('仅将已确认的响度键交给选择了均衡的当前版本，切歌与退出后清除', async () => {
    const dynamicsKey = 'am-d1.' + 'b'.repeat(16) + '.' + 'c'.repeat(64);
    const { store, play, target, account } = setup(async () => ({
      actualMix: 'stereo',
      dynamicsKey,
    }));
    play(PLAIN);
    await vi.waitFor(() => expect(store.get(playingMixAtom)?.actualMix).toBe('stereo'));
    expect(store.get(target)?.dynamicsKey).toBeUndefined();
    play(PLAIN + '&rg=1');
    await vi.waitFor(() => expect(store.get(target)?.dynamicsKey).toBe(dynamicsKey));
    expect(trackKeyOf(store.get(target))).toBe(trackKeyOf(makeTrack({ path: PLAIN })));
    play(BINAURAL + '&rg=1');
    await vi.waitFor(() => expect(store.get(target)?.actualMix).toBe('stereo'));
    expect(store.get(target)?.dynamicsKey).toBe(dynamicsKey);
    store.set(account, { status: 'signed-out' });
    expect(store.get(target)).toBeNull();
  });

  it('普通立体声也能提前知道没有空间混音，旧包与 MV 都不显示这份结果', async () => {
    const { store, play, state, target } = setup(async () => ({
      actualMix: 'stereo',
      availableMixes: [],
    }));
    play(PLAIN);
    await vi.waitFor(() => expect(store.get(playingMixAtom)?.availableMixes).toEqual([]));
    expect(audioKeyOf(store.get(target))).toBe(trackKeyOf(makeTrack({ path: PLAIN })));
    play(PLAIN.replace('/7.', '/mv_7.'));
    expect(store.get(playingMixAtom)).toBeNull();
    store.set(state, musicStatusRead(musicStatusSources(['am'])));
    play(PLAIN);
    expect(store.get(playingMixAtom)).toBeNull();
  });

  it('同曲切换混音时撤掉旧分析，过期答复不能覆盖新音轨', async () => {
    let resolve!: (value: AudioMixReport) => void;
    const old = new Promise<AudioMixReport>((done) => {
      resolve = done;
    });
    const { store, play, target } = setup(async (path) =>
      path === BINAURAL ? old : { actualMix: 'downmix' },
    );
    play(PLAIN);
    const plain = store.get(target);
    play(BINAURAL);
    expect(store.get(target)).toBeNull();
    play(DOWNMIX);
    await vi.waitFor(() => expect(store.get(target)?.actualMix).toBe('downmix'));
    resolve({ actualMix: 'binaural' });
    await old;
    expect(store.get(playingMixAtom)?.actualMix).toBe('downmix');
    expect(trackKeyOf(store.get(target))).toBe(trackKeyOf(plain));
    expect(audioKeyOf(store.get(target))).not.toBe(audioKeyOf(plain));
  });

  it('回退后沿用立体声读数，重播同一地址时按新版本读取，退出和断开不留结果', async () => {
    let report: AudioMixReport = { actualMix: 'stereo' };
    const { store, play, target, account, port } = setup(async () => report);
    play(BINAURAL);
    await vi.waitFor(() => expect(store.get(target)?.actualMix).toBe('stereo'));
    expect(audioKeyOf(store.get(target))).toBe(trackKeyOf(makeTrack({ path: PLAIN })));
    report = { actualMix: 'binaural' };
    play(BINAURAL);
    await vi.waitFor(() => expect(store.get(target)?.actualMix).toBe('binaural'));
    store.set(port, 5133);
    expect(store.get(playingMixAtom)).toBeNull();
    store.set(port, 5132);
    await vi.waitFor(() => expect(store.get(target)?.actualMix).toBe('binaural'));
    store.set(account, { status: 'signed-out' });
    expect(store.get(playingMixAtom)).toBeNull();
  });

  it('先收到换曲后读到混音，来源未确认或答复与请求不符时不冒认', async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let report: AudioMixReport = { actualMix: null };
    const { store, play, service, target } = setup(async () => report);
    play(DOWNMIX);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get(target)).toBeNull();
    report = { actualMix: 'downmix' };
    await vi.advanceTimersByTimeAsync(150);
    expect(store.get(target)?.actualMix).toBe('downmix');
    play(BINAURAL);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get(target)?.actualMix).toBeNull();
    report = { actualMix: null };
    play(BINAURAL);
    service.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.get(playingMixAtom)).toBeNull();
  });
});
