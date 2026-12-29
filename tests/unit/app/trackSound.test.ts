import type { Track } from 'foo-webview-sdk';
import { atom, type Atom } from 'jotai/vanilla';
import { expect, onTestFinished, test } from 'vitest';
import type { SharedAnalysis } from '../../../src/app/sharedAnalysis.ts';
import { startTrackSound } from '../../../src/app/trackSound.ts';
import type { AnalysisCacheClient } from '../../../src/server/analysisCache.ts';
import { startPlayingTrack } from '../../fixtures/playingTrack.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

const online = (id: string) =>
  makeTrack({ path: `http://127.0.0.1:5123/music/stream/wy/${id}.flac?q=flac` });

/** 正在播放 `online('1')`，页面看的是 `shown`；`saved` 是后端里存着的量表读数，null 是没存过 */
async function setup(shown: Track, saved: string | null) {
  const { store, host, play } = await startPlayingTrack();
  play(online('1'));
  const requests: Atom<boolean>[] = [];
  const analysis: SharedAnalysis = {
    request(wanted) {
      requests.push(wanted);
      return { dispose() {} };
    },
    requestDynamics: () => ({ dispose() {} }),
    beats: atom(null),
    dispose() {},
  };
  const cache: AnalysisCacheClient = {
    get: () => Promise.resolve(saved),
    put: () => Promise.resolve(),
    usage: () => Promise.reject(new Error('用不到')),
    clear: () => Promise.resolve(),
  };
  const active = atom(true);
  const track = atom<Track | null>(shown);
  const service = startTrackSound(store, { track, active, analysis, cache });
  onTestFinished(() => service.dispose());
  await expect.poll(() => requests.length, { timeout: 5000 }).toBe(1);
  return {
    host,
    sound: () => store.get(service.sound),
    shared: () => requests.some((wanted) => store.get(wanted)),
  };
}

test.each([
  ['普通在线歌曲', online('2')],
  [
    '开启均衡的 Apple 立体声歌曲',
    makeTrack({ path: 'http://127.0.0.1:5123/music/stream/am/22.m4a?q=flac&rg=1' }),
  ],
] as const)('查看未播放的%s时沿用展示缓存，不下载解码', async (_name, shown) => {
  const known = await setup(
    shown,
    JSON.stringify({
      dynamicRange: 11.2,
      integrated: -9.8,
      loudnessRange: 7.8,
      silence: { lead: 0.4, tail: 2.1 },
      effectiveBits: null,
      ceiling: 16000,
      twin: true,
      truePeak: 0.4,
      clips: 3,
    }),
  );
  await expect.poll(known.sound).toMatchObject({
    pending: false,
    dynamicRange: 11.2,
    loudness: -9.8,
    ceiling: 16000,
    wave: null,
  });
  expect(known.shared()).toBe(false);

  const unknown = await setup(shown, null);
  await expect.poll(() => unknown.sound().pending).toBe(false);
  expect(unknown.sound()).toMatchObject({ dynamicRange: null, loudness: null, wave: null });
  expect(unknown.host.callsTo('audio.decodePcm')).toEqual([]);
});

test('正在播放的那一首要全窗共用的整轨分析', async () => {
  const { shared } = await setup(online('1'), null);
  expect(shared()).toBe(true);
});
