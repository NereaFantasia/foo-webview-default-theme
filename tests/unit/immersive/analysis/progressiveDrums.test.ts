import { atom } from 'jotai/vanilla';
import { expect, onTestFinished, test, vi } from 'vitest';
import type { OnlineAnalysis } from '../../../../src/host/onlineAnalysis.ts';
import {
  startTrackAnalysis,
  trackAnalysisAtom,
  type AnalysisResult,
  type PcmSource,
} from '../../../../src/immersive/analysis/trackAnalysis.ts';
import { flush, startPlayingTrack } from '../../../fixtures/playingTrack.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const RATE = 22050;
const TRACK = makeTrack({
  path: 'http://127.0.0.1:5198/music/stream/am/45.m4a?q=flac24bit',
  duration: 90,
  sampleRate: 192000,
});

interface Read {
  start: number;
  end: number;
  signal: AbortSignal;
}

/** 每秒第 250 毫秒敲一次。只有高频细节能检出窄脉冲 */
function piece(start: number, end: number) {
  const first = Math.round(start * RATE);
  const length = Math.round(end * RATE) - first;
  const samples = new Float32Array(length);
  for (let t = Math.floor(start) + 0.25; t < end; t++) {
    if (t >= start) samples[Math.round(t * RATE) - first] = 0.9;
  }
  const audio: AudioBuffer = {
    sampleRate: RATE,
    numberOfChannels: 1,
    length,
    duration: length / RATE,
    getChannelData: () => samples,
    copyFromChannel: (dest, _channel, offset = 0) =>
      dest.set(samples.subarray(offset, offset + dest.length)),
    copyToChannel: (src, _channel, offset = 0) =>
      samples.set(src.subarray(0, length - offset), offset),
  };
  return { audio, start: first / RATE };
}

async function setup(
  beforeRead?: (read: Read) => Promise<void | number>,
  initial: OnlineAnalysis = 'segments',
  duration = TRACK.duration,
) {
  const player = await startPlayingTrack();
  const { store, host } = player;
  player.play({ ...TRACK, duration });
  host.emit('playback:stateChanged', {
    hostTime: Date.now(),
    state: 'playing',
    position: 0,
    duration,
    canSeek: true,
  });
  await flush();
  const wanted = atom(true);
  const whole = atom(false);
  const mode = atom<OnlineAnalysis>(initial);
  const saved: AnalysisResult[] = [];
  const reads: Read[] = [];
  const source: PcmSource = async (_track, range, signal) => {
    const read = { ...range, signal };
    reads.push(read);
    const end = await beforeRead?.(read);
    return piece(range.start, typeof end === 'number' ? end : range.end);
  };
  const service = startTrackAnalysis(store, {
    wanted,
    playback: { mode, whole },
    source,
    cache: {
      open: async () => ({ value: saved.at(-1) ?? null, save: (v) => saved.push(v) }),
    },
    deps: {
      render: async (audio) => {
        const silence = new Float32Array(audio.length);
        return { low: silence, mid: silence, high: silence, weighted: audio.getChannelData(0) };
      },
      pause: async () => {},
    },
  });
  onTestFinished(() => {
    service.dispose();
    player.playback.dispose();
  });
  const model = () => store.get(trackAnalysisAtom);
  const times = () => Array.from(model().drums?.details?.times ?? []);
  const near = (t: number) =>
    vi.waitFor(() => expect(times().some((x) => Math.abs(x - t) < 0.03)).toBe(true), {
      timeout: 5000,
    });
  return { ...player, wanted, mode, whole, saved, reads, service, model, times, near };
}

test('首段鼓点先交付，按播放位置补充整块鼓点，显示完整波形时接着计算并保存', async () => {
  const x = await setup();
  await x.near(0.25);
  expect(x.model()).toMatchObject({ status: 'loading', bands: null, beats: null });
  expect(x.reads.every((r) => r.end <= 8)).toBe(true);
  expect(x.times().at(-1)).toBeLessThan(7.25);
  expect(x.saved).toEqual([]);
  x.seek(5);
  await x.near(31.25);
  expect(x.times().filter((t) => Math.abs(t - 6.25) < 0.03)).toHaveLength(1);
  expect(x.reads.every((r) => r.end < 40)).toBe(true);
  expect(x.saved).toEqual([]);
  x.store.set(x.whole, true);
  await vi.waitFor(() => expect(x.model().status).toBe('ready'), { timeout: 5000 });
  expect(x.model().bands?.weighted).toHaveLength(1024);
  expect(x.times()).toHaveLength(90);
  expect(x.times().at(-1)).toBeCloseTo(89.25, 1);
  expect(x.saved.map((v) => v.drums)).toEqual([x.model().drums]);
  x.store.set(x.wanted, false);
  x.store.set(x.wanted, true);
  expect(x.model().status).toBe('ready');
  expect(x.times()).toHaveLength(90);
});

test('拖到未读区间时优先给落点附近的绝对时刻，连续跳转只保留最后一段', async () => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const x = await setup(async ({ start }) => {
    if (start > 40 && start < 50) await pending;
  });
  await x.near(0.25);
  x.seek(45);
  await flush();
  expect(x.times()).toEqual([]);
  const old = x.reads.at(-1);
  expect(old?.start).toBeGreaterThan(44);
  x.seek(70);
  expect(old?.signal.aborted).toBe(true);
  release();
  await x.near(71.25);
  expect(x.times().every((time) => time >= 70 && time < 77)).toBe(true);
  expect(x.model().bands).toBeNull();
  expect(x.reads.every((r) => r.end - r.start <= 8.01)).toBe(true);
  expect(x.saved).toEqual([]);
  x.seek(1);
  await x.near(1.25);
  expect(x.times().at(-1)).toBeLessThan(8);
});

test('局部续读时回跳到同一段前半部，晚到的续读不覆盖当前鼓点', async () => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const x = await setup(async ({ start }) => {
    if (start > 47) await pending;
  });
  await x.near(0.25);
  x.seek(45);
  await x.near(46.25);
  x.seek(48.7);
  await flush();
  const onward = x.reads.at(-1);
  expect(onward?.start).toBeGreaterThan(47);
  x.seek(45.5);
  release();
  await flush();
  expect(onward?.signal.aborted).toBe(true);
  expect(x.times().some((time) => Math.abs(time - 46.25) < 0.03)).toBe(true);
  expect(x.saved).toEqual([]);
});

test.each([6, 90])(
  '只收到 %i 秒曲目的开头时，不把缺失部分作为静音写入整轨缓存',
  async (duration) => {
    const x = await setup(async ({ start, end }) => (start === 0 ? 2 : end), 'hold', duration);
    await vi.waitFor(() => expect(x.model().status).not.toBe('loading'), { timeout: 5000 });
    expect(x.model().status).toBe('failed');
    expect(x.model().bands).toBeNull();
    expect(x.saved).toEqual([]);
  },
);

test('等待续读时暂停不预取，恢复后继续，关掉在线分析会清空未完成的鼓点', async () => {
  const x = await setup();
  await x.near(1.25);
  x.host.emit('playback:paused', { paused: true });
  x.seek(6);
  await flush();
  expect(x.reads.every((r) => r.end <= 8)).toBe(true);
  x.host.emit('playback:paused', { paused: false });
  await x.near(10.25);
  x.store.set(x.mode, 'off');
  await flush();
  expect(x.model()).toEqual({ status: 'idle', bands: null, beats: null, drums: null });
  x.store.set(x.mode, 'segments');
  await x.near(8.25);
  x.store.set(x.wanted, false);
  x.seek(60);
  await flush();
  expect(x.model().status).toBe('idle');
  expect(x.reads.every((r) => r.start < 60)).toBe(true);
  expect(x.saved).toEqual([]);
});

test('首段未返回时关闭分析，旧结果不进入画面和缓存，重新启用后仍可读取', async () => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const x = await setup(() => pending);
  await flush();
  const first = x.reads[0];
  expect(first?.end).toBeLessThanOrEqual(8);
  x.store.set(x.mode, 'off');
  expect(first?.signal.aborted).toBe(true);
  release();
  await flush();
  expect(x.model()).toEqual({ status: 'idle', bands: null, beats: null, drums: null });
  expect(x.saved).toEqual([]);
  x.store.set(x.mode, 'segments');
  await x.near(0.25);
});

test('预载模式同样先得到鼓点，无须推进播放位置即可完成整轨分析', async () => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const x = await setup(async ({ start }) => {
    if (start > 0) await pending;
  }, 'hold');
  await x.near(0.25);
  expect(x.model().status).toBe('loading');
  expect(x.saved).toEqual([]);
  release();
  await vi.waitFor(() => expect(x.model().status).toBe('ready'), { timeout: 5000 });
  expect(x.saved[0]?.drums?.details?.times).toHaveLength(90);
});
