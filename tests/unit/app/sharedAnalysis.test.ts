import { atom, createStore } from 'jotai/vanilla';
import { beforeEach, expect, test, vi } from 'vitest';
import { startSharedAnalysis } from '../../../src/app/sharedAnalysis.ts';
import type { TrackAnalysisRunOptions } from '../../../src/app/trackAnalysisRun.ts';
import { trackAnalysisAtom } from '../../../src/immersive/analysis/trackAnalysis.ts';
import type { LitBeat } from '../../../src/playback/litBeats.ts';
import type { AnalysisCacheClient } from '../../../src/server/analysisCache.ts';
import { readMusicAbout } from '../../../src/server/musicFacts.ts';
import { flush, startPlayingTrack } from '../../fixtures/playingTrack.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

const runs = vi.hoisted(() => ({ options: [] as unknown[], retries: 0, disposed: 0 }));
vi.mock('../../../src/app/trackAnalysisRun.ts', () => ({
  runTrackAnalysis: (_store: unknown, options: TrackAnalysisRunOptions) => {
    runs.options.push(options);
    return {
      retry: () => void (runs.retries += 1),
      dispose: () => void (runs.disposed += 1),
    };
  },
}));

const CACHE: AnalysisCacheClient = {
  get: async () => null,
  put: async () => {},
  usage: () => Promise.reject(new Error('用不到')),
  clear: async () => {},
};

beforeEach(() => void Object.assign(runs, { options: [], retries: 0, disposed: 0 }));

test('几个使用方共用一份分析，任一需要时才算', async () => {
  const store = createStore();
  const analysis = startSharedAnalysis(store, CACHE);
  const first = atom(false);
  const second = atom(true);
  const one = analysis.request(first);
  await vi.waitFor(() => expect(runs.options).toHaveLength(1));
  const { wanted } = runs.options[0] as TrackAnalysisRunOptions;
  expect(store.get(wanted)).toBe(false);
  const two = analysis.request(second);
  await vi.waitFor(() => expect(runs.retries).toBe(1));
  expect(runs.options).toHaveLength(1);
  expect(store.get(wanted)).toBe(true);
  two.dispose();
  expect(store.get(wanted)).toBe(false);
  store.set(first, true);
  expect(store.get(wanted)).toBe(true);
  one.dispose();
  analysis.dispose();
  await vi.waitFor(() => expect(runs.disposed).toBe(1));
});

test('Apple 曲目的拍点向平台取，换到别的曲目时丢掉', async () => {
  const player = await startPlayingTrack();
  const beats = { times: [0.5, 1, 1.5], bars: [0.5] };
  const about = vi.fn(async () => readMusicAbout({ bpm: 120, analysis: { beats } }));
  const analysis = startSharedAnalysis(player.store, CACHE, undefined, { about });
  player.play(makeTrack({ path: 'http://127.0.0.1:5198/music/stream/am/62.m4a?q=flac' }));
  await flush();
  const wanted = atom(false);
  analysis.request(wanted);
  await vi.waitFor(() => expect(runs.options).toHaveLength(1));
  expect(about).not.toHaveBeenCalled();
  player.store.set(wanted, true);
  const { platform } = runs.options[0] as TrackAnalysisRunOptions;
  await vi.waitFor(() => expect(player.store.get(platform)).toEqual({ ...beats, bpm: 120 }));
  player.play(makeTrack({ path: 'file://E:/Music/a.flac' }));
  await flush();
  expect(player.store.get(platform)).toBeNull();
  expect(about).toHaveBeenCalledTimes(1);
  analysis.dispose();
});

test('已下载的本地 Apple 曲目优先用已保存的官方拍点，不再请求平台', async () => {
  const player = await startPlayingTrack();
  const beats = { times: [0.4, 0.8, 1.2], bars: [0.4] };
  const about = vi.fn(async () => null);
  const savedTrackDetails = vi.fn(async () => ({
    about: readMusicAbout({ bpm: 150, analysis: { beats } }),
    facts: null,
  }));
  const analysis = startSharedAnalysis(
    player.store,
    CACHE,
    undefined,
    { about, savedTrackDetails },
    async (track) => (track.path.includes('Hotel') ? { platform: 'am', id: '635770202' } : null),
  );
  player.play(makeTrack({ path: 'file://E:/OST/下载/01 Hotel California.m4a' }));
  await flush();
  const wanted = atom(true);
  analysis.request(wanted);
  await vi.waitFor(() => expect(runs.options).toHaveLength(1));
  const { platform } = runs.options[0] as TrackAnalysisRunOptions;
  await vi.waitFor(() => expect(player.store.get(platform)).toEqual({ ...beats, bpm: 150 }));
  expect(savedTrackDetails).toHaveBeenCalledWith({ platform: 'am', id: '635770202' });
  expect(about).not.toHaveBeenCalled();
  analysis.dispose();
});

test('平台给了拍点时不等本机分析就有主光，重拍跟着小节首拍', async () => {
  const { runTrackAnalysis } = await vi.importActual<
    typeof import('../../../src/app/trackAnalysisRun.ts')
  >('../../../src/app/trackAnalysisRun.ts');
  const store = createStore();
  const beats = atom<readonly LitBeat[] | null>(null);
  const platform = atom({ times: [0, 0.4, 0.8, 1.2, 1.6, 2], bars: [0.4], bpm: 150 });
  const run = runTrackAnalysis(store, { wanted: atom(false), beats, cache: CACHE, platform });
  expect(store.get(beats)?.map((beat) => beat.time)).toEqual([0.4, 1.2, 2]);
  expect(Array.from(store.get(trackAnalysisAtom).beats?.beats ?? [])).toEqual(
    store.get(platform).times,
  );
  run.dispose();
  expect(store.get(trackAnalysisAtom).beats).toBeNull();
});

test('切离又切回同一首时，第一次请求晚到不能替换本轮的拍点', async () => {
  const player = await startPlayingTrack();
  const track = makeTrack({ path: 'http://127.0.0.1:5198/music/stream/am/19.m4a?q=320k' });
  const answer = (bpm: number) =>
    readMusicAbout({ bpm, analysis: { beats: { times: [0, 60 / bpm, 120 / bpm], bars: [0] } } });
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = true;
  const service = startSharedAnalysis(player.store, CACHE, undefined, {
    async about() {
      if (!hold) return answer(120);
      await pending;
      return answer(150);
    },
  });
  player.play(track);
  service.request(atom(true));
  await vi.waitFor(() => expect(runs.options).toHaveLength(1));
  const { platform } = runs.options[0] as TrackAnalysisRunOptions;
  await flush();
  hold = false;
  player.play(makeTrack());
  await flush();
  player.play(track);
  await flush();
  expect(player.store.get(platform)?.bpm).toBe(120);
  release();
  await flush();
  expect(player.store.get(platform)?.bpm).toBe(120);
  service.dispose();
  player.playback.dispose();
});
