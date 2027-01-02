import type { PlaybackOrder, PlaylistTrack, Track } from 'foo-webview-sdk';
import { SpliceError, type Splice, type SpliceOptions } from 'foo-webview-sdk/bridge';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { entries, resetEventLog } from '../../../../src/diagnostics/eventLog.ts';
import { startInfoCenter } from '../../../../src/host/infoCenter.ts';
import { startOnlineTracks } from '../../../../src/playback/onlineTracks.ts';
import { startPlayback } from '../../../../src/playback/playback.ts';
import { gridOf } from '../../../../src/playback/song-transition/appleBeats.ts';
import { arrange, blend } from '../../../../src/playback/song-transition/autoMix.ts';
import { chooseForcedMix } from '../../../../src/playback/song-transition/forcedMix.ts';
import {
  liveTransitionAtom,
  transitionStartAtom,
} from '../../../../src/playback/song-transition/transitionCue.ts';
import {
  chooseSongTransitions,
  songTransitionsBlockAtom,
  songTransitionsBlockTextAtom,
  songTransitionsDspAtom,
  songTransitionsSupportedAtom,
  startSongTransitions,
  type SongTransitionsFace,
  type TransitionPcm,
} from '../../../../src/playback/song-transition/songTransitions.ts';
import { installPrefStorage } from '../../../../src/kit/localPref.ts';
import { accentRampAtom } from '../../../../src/theme/accentState.ts';
import { rampFrom } from '../../../../src/theme/brandRamp.ts';
import type { CoverProfile } from '../../../../src/theme/coverPalette.ts';
import { appleTrack } from '../../../fixtures/appleAnalysis.ts';
import { createMemoryConfigWriter } from '../../../fixtures/dataWriter.ts';
import { musicTrack } from '../../../fixtures/music.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const song = (name: string, overrides: Partial<Track> = {}) =>
  makeTrack({ path: `file://E:/Music/${name}.flac`, title: name, album: name, ...overrides });
const A = song('A', { duration: 200 });
const B = song('B', { duration: 180 });
const C = song('C', { duration: 220 });
const online = (platform: string, id: string, overrides: Partial<Track> = {}) =>
  song('B', {
    path: `http://127.0.0.1:5000/music/stream/${platform}/${id}.flac?q=flac`,
    ...overrides,
  });
/** Apple 曲风「古典」的编号 */
const CLASSICAL = 5;
const CROSSFADER = { index: 0, guid: '{AD158637-3B75-4749-A285-50362DCAF461}', name: '交叉渐变器' };
const LIST = '{11111111-2222-3333-4444-555555555555}';
/** 每张封面都分析成同一种蓝色 */
const BLUE: CoverProfile = {
  accent: { hue: 260, chroma: 40, tone: 50, argb: 0xff4060c0 },
  dominant: null,
  secondary: [],
  gray: false,
  pixelCount: 4096,
  lightness: null,
};

/** 声音从第 2 秒开始，到曲目结束前 4 秒为止。艺人写「没有前奏」的从头就有声音 */
function soundOf(
  track: Track,
  rate: number,
  start: number,
  frames: number,
  level: number,
): Float32Array {
  return Float32Array.from({ length: frames }, (_, i) => {
    const at = start + i / rate;
    return at >= (track.artist === '没有前奏' ? 0 : 2) && at < track.duration - 4
      ? level * Math.sin(i * 0.3)
      : 0;
  });
}

interface Setup {
  readonly next?: Track;
  readonly version?: string;
  readonly order?: PlaybackOrder;
  readonly stopAfter?: boolean;
  readonly queued?: readonly Track[];
  readonly dsps?: readonly (typeof CROSSFADER)[];
  /** 正在播放的是列表最后一行，`next` 是第一行 */
  readonly last?: boolean;
  /** 两首都有 Apple 的分析，都是流行歌，速度相近 */
  readonly analysed?: boolean;
  /** 分析不是 Apple 给的，是在本机找拍得来的。`mixed` 时正在播放的那首 Apple 有，曲风不适合对拍 */
  readonly found?: boolean | 'mixed';
  /** 渲染线程出错 */
  readonly broken?: boolean;
  /** 下一首的振幅，正在播放的是 0.25 */
  readonly level?: number;
}

/** 测试环境没有 Web Audio */
class FakeAudioBuffer {
  readonly #channels: readonly Float32Array[];
  readonly length: number;
  readonly duration: number;
  constructor({ numberOfChannels = 1, length, sampleRate }: AudioBufferOptions) {
    this.length = length;
    this.duration = length / sampleRate;
    this.#channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData = (at: number) => this.#channels[at] ?? new Float32Array(0);
}

async function setup({
  next = B,
  version = '2.5.0',
  order = 'default',
  stopAfter = false,
  queued = [],
  dsps = [],
  last = false,
  analysed = false,
  found = false,
  broken = false,
  level = 0.25,
}: Setup = {}) {
  resetEventLog();
  vi.stubGlobal('AudioBuffer', FakeAudioBuffer);
  onTestFinished(() => void vi.unstubAllGlobals());
  const host = installFakeHost();
  host.answer('config.getVersionInfo', {
    success: true,
    version: 'foobar2000 v2.25',
    foobar2000: 'foobar2000 v2.25',
    versionFull: 'foobar2000 v2.25',
    profilePath: '',
    is64bit: true,
    isPortable: true,
    plugin: { name: 'WebView2 UI', version },
  });
  host.answer('playback.getState', {
    success: true,
    state: 'playing',
    canSeek: true,
    canPause: true,
  });
  host.answer('playback.getCurrentTrack', { success: true, found: true, track: A });
  host.answer('playback.getPlaybackOrder', {
    success: true,
    order: 0,
    orderIndex: 0,
    name: order,
    orderName: order,
  });
  host.answer('playback.getStopAfterCurrent', { success: true, enabled: stopAfter });
  host.answer('playback.getCurrentTrackIndex', {
    success: true,
    found: true,
    playlist: 0,
    playlistGuid: LIST,
    index: 4,
  });
  const queues = (items: readonly Track[]) =>
    host.answer('queue.get', {
      success: true,
      items: items.map((track, queueIndex) => ({
        ...track,
        queueIndex,
        playlist: null,
        playlistGuid: null,
        playlistItem: null,
      })),
      count: items.length,
      contentVersion: '1',
    });
  queues(queued);
  const row = (track: Track, index: number): PlaylistTrack => ({
    ...track,
    index,
    composer: '',
    comment: '',
  });
  host.answer('playlist.getTracks', ({ start }) => ({
    success: true,
    playlist: 0,
    start: Number(start),
    count: 2,
    total: last ? 5 : 9,
    tracks: last ? [start === 4 ? row(A, 4) : row(next, 0)] : [row(A, 4), row(next, 5)],
  }));

  const loads = (chain: readonly (typeof CROSSFADER)[]) =>
    host.answer('dsp.getChain', {
      success: true,
      dsps: [...chain],
      activePreset: null,
      activePresetIndex: -1,
    });
  loads(dsps);

  const tracks = new Map([A, next, C, ...queued].map((track) => [track.handle, track]));
  const splices: {
    /** 混音的左声道 */
    samples: Float32Array;
    options: SpliceOptions;
    /** 宿主报来的状态 */
    state: Splice['state'];
    finish(): void;
    fail(error: SpliceError): void;
  }[] = [];
  let refuse: SpliceError | null = null;
  const face: SongTransitionsFace = {
    on: host.fb.on,
    player: host.fb.player,
    queue: host.fb.queue,
    playlist: host.fb.playlist,
    dsp: host.fb.dsp,
    audio: {
      async decodePcm(handle, options = {}): Promise<TransitionPcm> {
        const track = tracks.get(handle);
        if (!track) throw new Error(`没有 ${handle}`);
        const rate = options.sampleRate ?? (track.sampleRate || 44100);
        const start = options.start ?? 0;
        const frames = Math.round(
          (Math.min(options.end ?? Infinity, track.duration) - start) * rate,
        );
        const data = [0, 1].map(() =>
          soundOf(track, rate, start, frames, track === next ? level : 0.25),
        );
        const plane = (at: number) => data[at] ?? new Float32Array(0);
        return {
          start,
          frames,
          truncated: false,
          getChannelView: (at) => Float32Array.from(plane(at)),
          sampleRate: rate,
          channels: 2,
          release() {},
        };
      },
      createSplice(buffer, options) {
        if (refuse) return Promise.reject(refuse);
        // 宿主按帧核对：换曲之后的片段不能长过下一首已经播过的部分
        const least = Math.round((buffer.duration - (options.switchAt ?? 0)) * 1e6) / 1e6;
        if (options.to.enterAt < least)
          return Promise.reject(new SpliceError('invalid-params', `to.enterAt < ${least}`));
        return new Promise((resolve) => {
          const finished = new Promise<{ warnings: [] }>((ok, no) => {
            const finish = () => ok({ warnings: [] });
            const samples = buffer.getChannelData(0);
            splices.push({ samples, options, state: 'pending', finish, fail: no });
          });
          const made = splices.at(-1);
          resolve({
            get state() {
              return made?.state ?? 'pending';
            },
            finished,
            cancel: async () => true,
          } satisfies Splice);
        });
      },
    },
  };

  const store = createStore();
  const info = startInfoCenter(
    store,
    { playcountMissing: atom(false), libraryNotConfigured: atom(false) },
    host.fb,
    createMemoryConfigWriter(host.fb),
  );
  const playback = startPlayback(store, host.fb);
  await Promise.all([info.ready, playback.ready]);
  const cover = { success: true, available: true, type: 'front', path: '' } as const;
  const artwork = { urlOf: async (path: string) => ({ ...cover, dataUrl: path }) };
  const onlineTracks = startOnlineTracks(store, {
    tracks: async ({ platform, ids }) =>
      ids.map((id) => musicTrack(id, { ref: { platform, id }, title: '平台上的曲名' })),
  });
  /** 依次查过分析的曲名 */
  const looked: string[] = [];
  const analysisOf = (track: { handle: string; duration: number }, genre: number) => ({
    ...appleTrack({ seconds: track.duration, bpm: track.handle === A.handle ? 100 : 104, genre }),
    offset: 0,
  });
  const sources = {
    apple: {
      read: async (track: { handle: string; title: string; duration: number }) => {
        looked.push(track.title);
        if (found === 'mixed' && track.title === A.title) return analysisOf(track, CLASSICAL);
        return analysed ? analysisOf(track, 14) : null;
      },
    },
    found: {
      read: async (track: { handle: string; duration: number }) => {
        if (!found) return null;
        const analysis = analysisOf(track, 27);
        const { beats, bars } = gridOf(analysis.flex);
        const seconds = (list: readonly number[]) => list.map((at) => at / 1000);
        return { ...analysis, heard: { beats: seconds(beats), downbeats: seconds(bars) } };
      },
    },
  };
  const service = startSongTransitions(
    store,
    artwork,
    sources,
    onlineTracks,
    face,
    { read: async () => BLUE },
    () => ({
      arrange: async (...args) => arrange(...args),
      blend: async (...args) => {
        if (broken) throw new Error('线程出错');
        return blend(...args);
      },
      close() {},
    }),
  );
  onTestFinished(() => {
    service.dispose();
    onlineTracks.dispose();
    playback.dispose();
    info.dispose();
  });
  return {
    store,
    splices,
    looked,
    refuse: (error: SpliceError) => void (refuse = error),
    changesDsp: (chain: readonly (typeof CROSSFADER)[]) => {
      loads(chain);
      host.emit('audio:dspPresetChanged', {});
    },
    enqueues: (track: Track) => {
      tracks.set(track.handle, track);
      queues([track]);
      host.emit('playback:queueChanged', { origin: 'user_added', count: 1, contentVersion: '2' });
    },
    /** 放完 A，宿主自己接着放 B，再下一首是 C */
    advances: () => {
      host.answer('playlist.getTracks', {
        success: true,
        playlist: 0,
        start: 5,
        count: 2,
        total: 9,
        tracks: [row(next, 5), row(C, 6)],
      });
      host.emit('playback:trackChanged', { ...next, playlistGuid: LIST, index: 5 });
    },
    opens: () => host.emit('playback:trackChanged', { ...A, playlistGuid: LIST, index: 4 }),
    reach: (position: number) => host.emit('playback:time', { position }),
    /** 等到宿主共收到 `count` 次提交 */
    submitted: (count: number) => vi.waitFor(() => expect(splices).toHaveLength(count)),
    /** 等到共有 `count` 次准备结束，答最后一次的结果 */
    ended: (count = 1) =>
      vi.waitFor(() => {
        const done = entries().filter(({ event }) => event === 'transition.ended');
        expect(done.reduce((sum, { n = 1 }) => sum + n, 0)).toBe(count);
        return done.at(-1)?.fields?.['outcome'];
      }),
  };
}

describe('startSongTransitions', () => {
  it('缺省关闭；打开后临近结束时提交，切入与接回都跳过静音', async () => {
    const { store, splices, opens, reach, submitted, ended } = await setup();
    opens();
    reach(190);
    reach(20);
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    const { from, to } = splices[0]?.options ?? {};
    expect(from?.path).toBe(A.handle);
    expect(from?.leaveAt).toBeGreaterThan(194);
    expect(from?.leaveAt).toBeLessThan(196);
    expect(to?.path).toBe(B.handle);
    expect(to?.enterAt).toBeGreaterThan(2);
    splices[0]?.finish();
    expect(await ended()).toBe('joined');
  });

  it('两首都有 Apple 的分析并且合适时对拍，渲染失败时改用普通的接法', async () => {
    const leaves = async (options: Setup) => {
      const { store, splices, opens, reach, submitted, ended } = await setup(options);
      opens();
      chooseSongTransitions(store, true);
      reach(125);
      await submitted(1);
      splices[0]?.finish();
      await ended();
      const style = entries().find(({ event }) => event === 'transition.ended')?.fields?.['detail'];
      return { style, leaveAt: splices[0]?.options.from.leaveAt ?? NaN };
    };
    const beat = await leaves({ analysed: true });
    expect(beat.style).toMatch(/^Pop/);
    expect(beat.leaveAt).toBeLessThan(192);
    const plain = await leaves({ analysed: true, broken: true });
    expect(plain.style).toBe('plain');
    expect(plain.leaveAt).toBeGreaterThan(194);
  });

  it.each([
    ['两首 Apple 都没有分析', true],
    ['有一首 Apple 有分析，但曲风不肯相接', 'mixed'],
  ] as const)('%s，在本机找到拍点后也对拍', async (_, found) => {
    const { store, splices, opens, reach, submitted, ended } = await setup({ found });
    opens();
    chooseSongTransitions(store, true);
    reach(6);
    await submitted(1);
    expect(splices[0]?.options.from.leaveAt).toBeLessThan(192);
    splices[0]?.finish();
    await ended();
    const done = entries().find(({ event }) => event === 'transition.ended');
    expect(done?.fields?.['detail']).toMatch(/^BM - .*\(local\)$/);
  });

  it('强制混音时，没有节拍的两首也叠，并记下是哪两首', async () => {
    vi.stubEnv('VITE_FORCED_MIX', '1');
    onTestFinished(() => void vi.unstubAllEnvs());
    const saved = new Map<string, string>();
    installPrefStorage({
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
    });
    onTestFinished(() => installPrefStorage(null));
    const { store, splices, opens, reach, submitted, ended } = await setup();
    opens();
    chooseForcedMix(store, true);
    chooseSongTransitions(store, true);
    reach(6);
    await submitted(1);
    expect(splices[0]?.options.from.leaveAt).toBeLessThan(192);
    splices[0]?.finish();
    await ended();
    expect(JSON.parse(saved.get('default-theme.playback.mix-notes.v1') ?? '[]')).toMatchObject([
      { from: expect.stringContaining('A'), to: expect.stringContaining('B'), bypassed: 'both' },
    ]);
  });

  it('放了几秒就准备好，之后拖到临近结尾处也能对拍；对拍只用结尾附近', async () => {
    const { store, splices, opens, reach, submitted } = await setup({ analysed: true });
    opens();
    chooseSongTransitions(store, true);
    reach(3);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(splices).toHaveLength(0);
    reach(6);
    await submitted(1);
    expect(splices[0]?.options.from.leaveAt).toBeGreaterThan(A.duration - 65);
    expect(splices[0]?.options.from.leaveAt).toBeLessThan(192);
  });

  it('下一首更响时调低进来，再慢慢回到原来的音量', async () => {
    const mixOf = async (level: number) => {
      const { store, splices, opens, reach, submitted } = await setup({ level });
      opens();
      chooseSongTransitions(store, true);
      reach(6);
      await submitted(1);
      const { samples, options } = splices[0] ?? {};
      if (!samples || !options) throw new Error('应当提交');
      const peakAt = (seconds: number) => {
        const at = Math.round(seconds * 44_100);
        return Math.max(...samples.subarray(at, at + 2000));
      };
      return { length: samples.length / 44_100, enterAt: options.to.enterAt, peakAt };
    };
    const same = await mixOf(0.25);
    const louder = await mixOf(0.5);
    expect(louder.length - same.length).toBeCloseTo(12, 0);
    expect(louder.enterAt - same.enterAt).toBeCloseTo(louder.length - same.length, 2);
    expect(louder.peakAt(same.length)).toBeCloseTo(0.25, 1);
    expect(louder.peakAt(louder.length - 0.1)).toBeCloseTo(0.5, 2);
  });

  it('下一首从头就有声音时也能提交，取整的误差不会让宿主拒绝', async () => {
    for (const duration of [180.0137, 181.0071, 183.0193]) {
      const next = song('B', { duration, artist: '没有前奏' });
      const { store, splices, opens, reach, submitted } = await setup({ next, level: 0.41 });
      opens();
      chooseSongTransitions(store, true);
      reach(150);
      await submitted(1);
      expect(splices[0]?.options.to.enterAt).toBeLessThan(25);
    }
  });

  it('采样率不同时按上一首的采样率混，并告诉宿主；相同时不提', async () => {
    const submit = async (sampleRate: number) => {
      const next = song('B', { duration: 180, sampleRate });
      const { store, splices, opens, reach, submitted } = await setup({ next });
      opens();
      chooseSongTransitions(store, true);
      reach(150);
      await submitted(1);
      const { from, to, allowRateChange } = splices[0]?.options ?? {};
      return { positions: [from?.leaveAt, to?.enterAt], allowRateChange };
    };
    const same = await submit(A.sampleRate);
    const other = await submit(48_000);
    expect(same.allowRateChange).toBeUndefined();
    expect(other).toEqual({ positions: same.positions, allowRateChange: true });
  });

  it('接着放的下一首也会准备', async () => {
    const { store, splices, opens, reach, advances, submitted, ended } = await setup();
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    splices[0]?.finish();
    await ended();
    reach(198);

    advances();
    reach(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    reach(150);
    await submitted(2);
    expect(splices[1]?.options.from.path).toBe(B.handle);
    expect(splices[1]?.options.to.path).toBe(C.handle);
  });

  it('过渡从开始叠的前 10 秒提示到叠完，换曲时不中断，带下一首封面的颜色', async () => {
    const { store, splices, opens, reach, advances, submitted, ended } = await setup({
      analysed: true,
    });
    const shown = () => store.get(liveTransitionAtom);
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    const leaveAt = splices[0]?.options.from.leaveAt ?? 0;
    reach(leaveAt - 11);
    expect(shown()).toBeNull();
    reach(leaveAt - 9);
    await vi.waitFor(() => expect(shown()?.ramps.to).toEqual(rampFrom({ hue: 260, chroma: 40 })));
    expect(shown()?.ramps.from).toBe(store.get(accentRampAtom));

    Object.assign(splices[0] ?? {}, { state: 'playing' });
    advances();
    expect(shown()?.switchedAt).not.toBeNull();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    splices[0]?.finish();
    await ended();
    expect(shown()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(shown()).toBeNull();
  });

  it('排好之后就标出起点，叠起来或拖过起点后撤掉', async () => {
    const { store, splices, opens, reach, submitted, ended } = await setup({ analysed: true });
    const start = () => store.get(transitionStartAtom);
    opens();
    chooseSongTransitions(store, true);
    reach(10);
    await submitted(1);
    const leaveAt = splices[0]?.options.from.leaveAt ?? 0;
    await vi.waitFor(() => expect(start()).toBe(leaveAt));
    reach(leaveAt + 1);
    expect(start()).toBeNull();

    reach(20);
    expect(start()).toBe(leaveAt);
    splices[0]?.fail(new SpliceError('seek', ''));
    await ended(1);
    expect(start()).toBeNull();
  });

  it('还没开始叠就被用户切走或中止时，提示立即撤掉', async () => {
    const { store, splices, opens, reach, advances, submitted, ended } = await setup({
      analysed: true,
    });
    const shown = () => store.get(liveTransitionAtom);
    opens();
    chooseSongTransitions(store, true);
    reach(120);
    await submitted(1);
    const leaveAt = splices[0]?.options.from.leaveAt ?? 0;
    reach(leaveAt - 5);
    await vi.waitFor(() => expect(shown()).not.toBeNull());
    splices[0]?.fail(new SpliceError('next-changed', ''));
    await ended(1);
    expect(shown()).toBeNull();

    reach(120);
    await submitted(2);
    reach(leaveAt - 5);
    await vi.waitFor(() => expect(shown()).not.toBeNull());
    advances();
    expect(shown()).toBeNull();
  });

  it('上一首放完下一首才进来的不提示', async () => {
    const { store, splices, opens, reach, submitted } = await setup();
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    reach((splices[0]?.options.from.leaveAt ?? 0) - 1);
    expect(store.get(liveTransitionAtom)).toBeNull();
    expect(store.get(transitionStartAtom)).toBeNull();
  });

  it('下一首改了就重新准备，其他原因中断后不再试这一首', async () => {
    const { store, splices, opens, reach, submitted, ended } = await setup();
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);

    splices[0]?.fail(new SpliceError('next-changed', ''));
    await ended(1);
    reach(151);
    await submitted(2);

    splices[1]?.fail(new SpliceError('chain-changed', ''));
    await ended(2);
    reach(152);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(splices).toHaveLength(2);
  });

  it('还在准备时用户换了曲，改为给新的一首准备', async () => {
    const { store, splices, opens, reach, advances, submitted } = await setup();
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    advances();
    reach(120);
    await submitted(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(splices.map(({ options }) => options.from.path)).toEqual([B.handle]);
  });

  it.each([
    ['对不准位置', 'position-unknown'],
    ['认为下一首是别的', 'next-mismatch'],
  ] as const)('宿主一时%s时隔一会儿再准备，次数有限', async (_, reason) => {
    const { store, splices, opens, reach, submitted, ended } = await setup();
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    for (let at = 0; at < 4; at += 1) {
      splices[at]?.fail(new SpliceError(reason, ''));
      await ended(at + 1);
      reach(151 + at);
      expect(splices).toHaveLength(at + 1);
      await vi.advanceTimersByTimeAsync(1000);
      reach(151.5 + at);
      await submitted(Math.min(at + 2, 4));
    }
    await vi.advanceTimersByTimeAsync(5000);
    reach(160);
    expect(splices).toHaveLength(4);
  });

  it('插播队列里有曲目时，叠进的是队首', async () => {
    const queued = song('Q', { duration: 90 });
    const { store, splices, opens, reach, submitted } = await setup({ queued: [queued] });
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    expect(splices[0]?.options.to.path).toBe(queued.handle);
  });

  it('在线曲目按平台给的曲名查分析', async () => {
    const { store, opens, reach, submitted, looked } = await setup({ next: online('wy', '1') });
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    expect(looked).toEqual(['A', '平台上的曲名']);
  });

  it.each([
    ['同一张专辑里不相连的两首', { next: song('B', { album: 'A', trackNumber: 7 }) }],
    ['在线曲目', { next: online('wy', '1') }],
    ['宿主还不知道格式的在线曲目', { next: online('wy', '1', { sampleRate: 0, channels: 0 }) }],
    ['压缩包里的曲目', { next: song('B', { path: 'unpack://zip|14|E:\\Music\\B.zip|B.flac' }) }],
  ] satisfies [string, Setup][])('%s照常叠', async (_, options) => {
    const { store, opens, reach, submitted } = await setup(options);
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
  });

  it.each([
    ['专辑的下一首', { next: song('B', { album: 'A', trackNumber: 2 }) }],
    ['专辑下一张碟的第一首', { next: song('B', { album: 'A', discNumber: 2 }) }],
    ['同一张专辑里没有曲目号的', { next: song('B', { album: 'A', trackNumber: 0 }) }],
    ['同一首', { next: A }],
    ['光盘上的曲目', { next: song('B', { path: 'cdda://00000001' }) }],
    ['不是双声道', { next: song('B', { channels: 6 }) }],
    ['太短', { next: song('B', { duration: 20 }) }],
    ['网络电台', { next: song('B', { path: 'http://radio.example/live' }) }],
    ['B 站的视频', { next: online('bl', '1') }],
    ['平台上的 MV', { next: online('wy', 'mv_1') }],
    ['设了播完当前后停止', { stopAfter: true }],
  ] satisfies [string, Setup][])('%s时照常换曲', async (_, options) => {
    const { store, splices, opens, reach, ended } = await setup(options);
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    expect(await ended()).toBe('unsuited');
    expect(splices).toHaveLength(0);
  });

  it.each([
    ['2.4.0', false],
    ['2.5.0-nightly.2027010101', true],
    ['2.5.0', true],
  ])('组件 %s 是否支持：%s', async (version, supported) => {
    const { store } = await setup({ version });
    expect(store.get(songTransitionsSupportedAtom)).toBe(supported);
  });

  it('播放顺序不是默认时不准备，并报出原因', async () => {
    const { store, splices, opens, reach } = await setup({ order: 'shuffle-tracks' });
    opens();
    expect(store.get(songTransitionsBlockAtom)).toBeNull();
    chooseSongTransitions(store, true);
    await vi.waitFor(() => expect(store.get(songTransitionsBlockAtom)).toBe('order'));
    reach(150);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(splices).toHaveLength(0);
  });

  it('随机播放时队列里有曲目就照常叠；重复列表时最后一首接第一首', async () => {
    const queued = song('Q', { duration: 90 });
    const shuffled = await setup({ order: 'shuffle-tracks', queued: [queued] });
    shuffled.opens();
    chooseSongTransitions(shuffled.store, true);
    shuffled.reach(150);
    await shuffled.submitted(1);
    expect(shuffled.splices[0]?.options.to.path).toBe(queued.handle);

    const looped = await setup({ order: 'repeat-playlist', last: true });
    looped.opens();
    chooseSongTransitions(looped.store, true);
    looped.reach(150);
    await looped.submitted(1);
    expect(looped.splices[0]?.options.to.path).toBe(B.handle);
  });

  it('随机播放时中途才加入队列的曲目，也给它准备', async () => {
    const { store, splices, opens, reach, enqueues, submitted, ended } = await setup({
      order: 'random',
    });
    opens();
    chooseSongTransitions(store, true);
    reach(10);
    expect(await ended()).toBe('unsuited');
    expect(store.get(songTransitionsBlockTextAtom)).not.toBe('');
    const queued = song('Q', { duration: 90 });
    enqueues(queued);
    reach(11);
    await submitted(1);
    expect(splices[0]?.options.to.path).toBe(queued.handle);
  });

  it('启用了交叉渐变器时不准备，并报出它的名称；停用后恢复', async () => {
    const { store, splices, opens, reach, changesDsp, submitted } = await setup({
      dsps: [CROSSFADER],
    });
    opens();
    chooseSongTransitions(store, true);
    await vi.waitFor(() => expect(store.get(songTransitionsBlockAtom)).toBe('dsp'));
    expect(store.get(songTransitionsDspAtom)).toBe('交叉渐变器');

    changesDsp([]);
    await vi.waitFor(() => expect(store.get(songTransitionsBlockAtom)).toBeNull());
    expect(splices).toHaveLength(0);
    reach(150);
    await submitted(1);
  });

  it('启用了跳过静音区域时照常准备', async () => {
    const skip = { index: 0, guid: '{0860E415-B70D-4453-AFE7-A0964C4B162F}', name: '跳过静音区域' };
    const { store, opens, reach, submitted } = await setup({ dsps: [skip] });
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    expect(store.get(songTransitionsBlockAtom)).toBeNull();
  });

  it('宿主拒绝过的第三方 DSP 也报出名称', async () => {
    const other = { index: 0, guid: '{11111111-AAAA-4444-8888-000000000000}', name: '第三方' };
    const { store, refuse, opens, reach } = await setup({ dsps: [other] });
    refuse(new SpliceError('incompatible-chain', `DSP ${other.guid} also requires boundaries`));
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await vi.waitFor(() => expect(store.get(songTransitionsDspAtom)).toBe('第三方'));
  });

  it('中途关闭时取消还没开始的过渡', async () => {
    const { store, splices, opens, reach, submitted } = await setup();
    opens();
    chooseSongTransitions(store, true);
    reach(150);
    await submitted(1);
    const signal = splices[0]?.options.signal;
    expect(signal?.aborted).toBe(false);
    chooseSongTransitions(store, false);
    expect(signal?.aborted).toBe(true);
  });
});
