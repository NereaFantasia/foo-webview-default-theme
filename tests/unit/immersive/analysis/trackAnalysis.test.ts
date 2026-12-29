import type { Track } from 'foo-webview-sdk';
import { PcmDecodeError, type DecodePcmOptions } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { entries, resetEventLog } from '../../../../src/diagnostics/eventLog.ts';
import {
  createHostPcmSource,
  type DecodedPcm,
  type PcmHost,
} from '../../../../src/immersive/analysis/hostPcmSource.ts';
import type { BeatTrack } from '../../../../src/immersive/tempo/beatTracker.ts';
import { tempoOf } from '../../../../src/immersive/tempo/bpmMotion.ts';
import type { PcmPiece } from '../../../../src/immersive/waveform/segmentedBands.ts';
import {
  PcmUnavailableError,
  startTrackAnalysis,
  trackAnalysisAtom,
  type AnalysisResult,
  type PcmSource,
  type PcmTrack,
  type ResultCache,
  type TrackAnalysisDeps,
} from '../../../../src/immersive/analysis/trackAnalysis.ts';
import type { BandSignals } from '../../../../src/immersive/waveform/waveformBands.ts';
import { flush, startPlayingTrack, type PlayingTrack } from '../../../fixtures/playingTrack.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

/**
 * 分频结果的取数条件、作废、中止与按曲目缓存。PCM 来源与分频都注入替身，不使用 Web Audio，曲目由真实的播放服务提供。
 * 替身来源返回的每块都是 1 kHz 下的常数电平，分频替身把它原样作为四条链的输出，结果中的电平即来源给出的值
 */
const RATE = 1000;
const signalsOf = new Map<AudioBuffer, BandSignals>();

beforeEach(resetEventLog);

function pieceOf(level: number, range: { start: number; end: number }, rate = RATE): PcmPiece {
  const samples = new Float32Array(Math.round((range.end - range.start) * rate)).fill(level);
  const audio = { sampleRate: rate, length: samples.length } as AudioBuffer;
  signalsOf.set(audio, { low: samples, mid: samples, high: samples, weighted: samples });
  return { audio, start: range.start };
}

/** 每半秒一个脉冲，按曲目时间对齐，第二段的预滚也包含在内 */
function pulsePcm(options: DecodePcmOptions | undefined, rate: number): DecodedPcm {
  const start = options?.start ?? 0;
  const { audio } = pieceOf(0, { start, end: options?.end ?? 0 }, rate);
  const samples = signalsOf.get(audio)?.low;
  if (!samples) throw new Error('缺少音频样本');
  for (let i = 0; i < samples.length; i += 1) {
    if ((start + i / rate) % 0.5 < 0.06) samples[i] = 1;
  }
  return {
    start,
    sampleRate: rate,
    channels: 1,
    frames: samples.length,
    getChannelView: () => samples,
    toAudioBuffer: () => audio,
    release() {},
  };
}

const render = async (audio: AudioBuffer): Promise<BandSignals> => {
  const signals = signalsOf.get(audio);
  if (!signals) throw new Error('render 收到的不是替身来源给的块');
  return signals;
};

interface SourceCall {
  track: PcmTrack;
  range: { start: number; end: number };
  signal: AbortSignal;
}

/** 按调用顺序记录请求、由用例决定何时应答的来源 */
function controlledSource() {
  const calls: SourceCall[] = [];
  const pending: ((level: number | null) => void)[] = [];
  const source: PcmSource = (track, range, signal) => {
    calls.push({ track, range, signal });
    return new Promise((resolve) =>
      pending.push((level) => resolve(level === null ? null : pieceOf(level, range))),
    );
  };
  const answer = (index: number, level: number | null) => pending[index]?.(level);
  return { source, calls, answer };
}

const TRACK = makeTrack({ path: 'file://E:/Music/a.flac', duration: 10 });
const OTHER = makeTrack({ path: 'file://E:/Music/b.flac', duration: 10 });

async function setup(
  source: PcmSource | null,
  options: {
    wanted?: boolean;
    segmentSeconds?: number;
    beats?: TrackAnalysisDeps['beats'];
    render?: TrackAnalysisDeps['render'];
    player?: PlayingTrack;
    first?: Track | null;
    cache?: ResultCache<AnalysisResult>;
  } = {},
) {
  const player = options.player ?? (await startPlayingTrack());
  const first = options.first === undefined ? TRACK : options.first;
  if (first) player.play(first);
  const wanted = atom(options.wanted ?? true);
  const service = startTrackAnalysis(player.store, {
    wanted,
    source,
    cache: options.cache,
    deps: {
      render: options.render ?? render,
      segmentSeconds: options.segmentSeconds ?? 60,
      pause: () => Promise.resolve(),
      beats: options.beats,
    },
  });
  onTestFinished(() => service.dispose());
  return {
    ...player,
    service,
    want: (value: boolean) => player.store.set(wanted, value),
    model: () => player.store.get(trackAnalysisAtom),
  };
}

describe('startTrackAnalysis', () => {
  test('没有来源：恒为 unavailable', async () => {
    const { play, model } = await setup(null);
    await flush();
    expect(model()).toStrictEqual({ status: 'unavailable', bands: null, beats: null, drums: null });
    play(OTHER);
    await flush();
    expect(model().status).toBe('unavailable');
  });

  test('不要的时候不取；要了才按段取，取齐后 ready', async () => {
    const source = controlledSource();
    const { model, want } = await setup(source.source, { wanted: false, segmentSeconds: 5 });
    expect(model().status).toBe('idle');
    expect(source.calls).toHaveLength(0);
    want(true);
    expect(model().status).toBe('loading');
    expect(source.calls[0]?.track).toStrictEqual(TRACK);
    source.answer(0, 0.25);
    await flush();
    expect(source.calls.length, '10 s 按 5 s 一段，第一段回来才要第二段').toBe(2);
    expect(model().status).toBe('loading');
    source.answer(1, 0.5);
    await flush();
    expect(model().status).toBe('ready');
    const low = model().bands?.low;
    expect(low?.[0]).toBe(0.25);
    expect(low?.[low.length - 1]).toBe(0.5);
  });

  test('宿主没连上不取；连上后按当时的曲目取', async () => {
    const player = await startPlayingTrack({ available: false });
    player.host.answer('playback.getCurrentTrack', { success: true, found: true, track: TRACK });
    const source = controlledSource();
    const { host, playback, model } = await setup(source.source, { player, first: null });
    expect(model().status).toBe('idle');
    host.connect();
    await playback.ready;
    await flush();
    expect(source.calls.map((call) => call.track.handle)).toStrictEqual([TRACK.handle]);
    expect(model().status).toBe('loading');
  });

  test('这首取不了（来源给 null 或抛错，或没有时长）：failed', async () => {
    const asked: string[] = [];
    const { play, model } = await setup(
      async (track, range) => {
        asked.push(track.handle);
        if (track.handle.endsWith('empty.flac')) return null;
        if (track.handle.endsWith('broken.flac')) throw new Error('decode failed');
        return pieceOf(1, range);
      },
      { first: makeTrack({ path: 'file://E:/Music/empty.flac', duration: 10 }) },
    );
    await flush();
    expect(model().status).toBe('failed');
    play(makeTrack({ path: 'file://E:/Music/broken.flac', duration: 10 }));
    await flush();
    expect(model().status).toBe('failed');
    play(makeTrack({ path: 'file://E:/Music/untimed.flac', duration: 0 }));
    await flush();
    expect(model()).toStrictEqual({ status: 'failed', bands: null, beats: null, drums: null });
    expect(asked, '没有时长的那首不取').toStrictEqual([
      'E:/Music/empty.flac',
      'E:/Music/broken.flac',
    ]);
  });

  test('整个页面取不了：unavailable，之后换曲也不再取', async () => {
    let calls = 0;
    const { play, model } = await setup(async () => {
      calls += 1;
      throw new PcmUnavailableError();
    });
    await flush();
    expect(model().status).toBe('unavailable');
    play(OTHER);
    await flush();
    expect(model().status).toBe('unavailable');
    expect(calls).toBe(1);
  });

  test('前一首的解码任务不支持，下一首仍能以 48 kHz 分段找出拍点和鼓点', async () => {
    const rate = 48000;
    const path = 'http://127.0.0.1:51234/music/stream/wy/8.flac?q=flac';
    const host: PcmHost = {
      audio: {
        async decodePcm(handle, options) {
          if (handle !== path || options?.sampleRate !== undefined) {
            throw new PcmDecodeError('NOT_SUPPORTED', 'unsupported conversion', 'pcm_2');
          }
          return pulsePcm(options, rate);
        },
      },
    };
    const source = createHostPcmSource(host, { mode: () => 'segments' });
    const x = await setup(source, { segmentSeconds: 5 });
    await flush();
    expect(x.model().status).toBe('failed');
    x.play(makeTrack({ path, duration: 10, sampleRate: rate }));
    await flush();
    const { status, beats, drums } = x.model();
    expect(status).toBe('ready');
    expect(beats?.bpm).toBeCloseTo(120, 0);
    expect(drums?.times.at(-1)).toBeCloseTo(9.5, 1);
  });

  test('换曲：中止在途的取数，晚到的结果不落到新曲目上', async () => {
    const source = controlledSource();
    const { play, model } = await setup(source.source);
    play(OTHER);
    expect(source.calls).toHaveLength(2);
    expect(source.calls[0]?.signal.aborted).toBe(true);
    expect(source.calls[1]?.signal.aborted).toBe(false);
    source.answer(0, 0.1);
    await flush();
    expect(model().status).toBe('loading');
    source.answer(1, 0.2);
    await flush();
    expect(model().status).toBe('ready');
    expect(model().bands?.mid[0]).toBe(Math.fround(0.2));
  });

  test.each([
    { via: '播放状态', pending: false, reopen: false },
    { via: '曲目信息', pending: false, reopen: false },
    { via: '查缓存期间的曲目信息', pending: true, reopen: false },
    { via: '查缓存期间重开的新地址', pending: true, reopen: true },
  ])(
    '按需分段读取：切歌后补齐时长（$via），新曲目能跟拍，后续编辑不重复解码',
    async ({ via, pending, reopen }) => {
      const path = 'http://127.0.0.1:51234/music/stream/wy/7.mp3?q=320k';
      const next = makeTrack({ path, duration: 0 });
      const ready = makeTrack({
        path: reopen ? path.replace('51234', '51235') : path,
        duration: 10,
      });
      const starts: number[] = [];
      const pcm: PcmHost = {
        audio: {
          async decodePcm(handle, options) {
            if (reopen && handle === next.handle) throw new Error('原来的端口已关闭');
            if (handle === ready.handle) starts.push(options?.start ?? 0);
            return pulsePcm(options, RATE);
          },
        },
      };
      const source = createHostPcmSource(pcm, { mode: () => 'segments' });
      const x = await setup(source, { segmentSeconds: 5, cache: { open: async () => null } });
      await flush();
      x.play(next);
      if (!pending) await flush();
      expect(x.model().beats).toBeNull();
      expect(starts).toEqual([]);
      if (via === '播放状态') {
        x.host.emit('playback:stateChanged', {
          hostTime: Date.now(),
          state: 'playing',
          position: 0.1,
          duration: 10,
          canSeek: true,
        });
      } else if (reopen) x.play(ready);
      else x.edit(ready);
      await flush();
      expect(x.model().status).toBe('ready');
      expect(tempoOf(x.model().beats, undefined)?.timeline.kind).toBe('tracked');
      expect(x.model().drums?.times.length).toBeGreaterThan(10);
      const decoded = [...starts];
      expect(decoded.length).toBeGreaterThan(1);
      x.edit({ ...ready, title: '更新曲名' });
      await flush();
      expect(starts).toEqual(decoded);
    },
  );

  test('同一首只取一次：关掉再要、失败过的也都记得', async () => {
    const asked: string[] = [];
    const { play, model, want } = await setup(async (track, range) => {
      asked.push(track.handle);
      return track.handle.endsWith('fail.flac') ? null : pieceOf(0.5, range);
    });
    await flush();
    expect(model().status).toBe('ready');
    want(false);
    want(true);
    await flush();
    expect(asked).toStrictEqual([TRACK.handle]);
    expect(model().status).toBe('ready');

    const failing = makeTrack({ path: 'file://E:/Music/fail.flac', duration: 10 });
    play(failing);
    await flush();
    want(false);
    want(true);
    await flush();
    expect(asked).toStrictEqual([TRACK.handle, failing.handle]);
    expect(model().status).toBe('failed');
  });

  test('给了缓存：存着就不取数；没存过算完存下，取不了的不存', async () => {
    const stored: AnalysisResult = {
      bands: {
        low: Float32Array.of(0.75),
        mid: Float32Array.of(0.75),
        high: Float32Array.of(0.75),
        weighted: Float32Array.of(0.75),
      },
      beats: null,
      drums: null,
    };
    const saved: AnalysisResult[] = [];
    const answers = new Map<string, AnalysisResult | null>([[TRACK.handle, stored]]);
    const cache: ResultCache<AnalysisResult> = {
      open: async (track) => ({
        value: answers.get(track.handle) ?? null,
        save: (value) => saved.push(value),
      }),
    };
    const source = controlledSource();
    const { play, model } = await setup(source.source, { cache });
    await flush();
    expect(model().status).toBe('ready');
    expect(model().bands?.low[0]).toBe(0.75);
    expect(source.calls).toHaveLength(0);
    play(OTHER);
    await flush();
    source.answer(0, 0.25);
    await flush();
    expect(model().status).toBe('ready');
    expect(saved.map((value) => value.bands.low[0])).toStrictEqual([0.25]);
    play(makeTrack({ path: 'file://E:/Music/c.flac', duration: 10 }));
    await flush();
    source.answer(1, null);
    await flush();
    expect(model().status).toBe('failed');
    expect(saved).toHaveLength(1);
  });

  test('释放：中止在途的取数，结果丢掉', async () => {
    const source = controlledSource();
    const { model, service } = await setup(source.source);
    service.dispose();
    expect(source.calls[0]?.signal.aborted).toBe(true);
    source.answer(0, 0.5);
    await flush();
    expect(model().bands).toBeNull();
    expect(model().status).toBe('idle');
  });

  test('同一次分析也交出节拍与鼓点：起音曲线按曲长与帧长对齐，这首取不了时都没有', async () => {
    const seen: [number, number][] = [];
    const sentinel: BeatTrack = {
      beats: Float64Array.of(1, 2),
      bpm: 60,
      confidence: 3,
      segments: [{ start: 0, bpm: 60 }],
    };
    const { play, model } = await setup(
      async (track, range) => (track.handle.endsWith('fail.flac') ? null : pieceOf(0.5, range)),
      {
        beats: async (onset, framesPerSecond) => {
          seen.push([onset.length, framesPerSecond]);
          return sentinel;
        },
      },
    );
    await flush();
    expect(model().status).toBe('ready');
    expect(model().beats).toBe(sentinel);
    expect(model().drums).not.toBeNull();
    expect(seen).toStrictEqual([[Math.ceil((10 * 22050) / 256), 22050 / 256]]);

    play(makeTrack({ path: 'file://E:/Music/fail.flac', duration: 10 }));
    await flush();
    expect(model()).toStrictEqual({ status: 'failed', bands: null, beats: null, drums: null });
    expect(seen).toHaveLength(1);
  });

  test('跨解码段和频谱块的敲击各保留一次，预滚不重复触发，低频与拍速不受影响', async () => {
    const rate = 22050;
    const expected = [0, 0.75, 18.24, 18.46, 18.55, 35.62, 35.71, 36.95];
    const saved: AnalysisResult[] = [];
    const x = await setup(
      async (_, range) => {
        const piece = pieceOf(0, range, rate);
        const samples = new Float32Array(piece.audio.length);
        for (const at of expected) {
          const index = Math.round((at - range.start) * rate);
          if (index >= 0 && index < samples.length) samples[index] = 0.8;
        }
        Object.assign(piece.audio, { numberOfChannels: 1, getChannelData: () => samples });
        return piece;
      },
      {
        segmentSeconds: 18.5,
        first: makeTrack({ ...TRACK, duration: 37 }),
        cache: { open: async () => ({ value: null, save: (value) => saved.push(value) }) },
      },
    );
    await vi.waitFor(() => expect(x.model().status).toBe('ready'), { timeout: 5000 });
    const { drums, beats } = x.model();
    expect(beats).toBeNull();
    expect(drums?.times).toHaveLength(0);
    expect(drums?.details?.times).toHaveLength(expected.length);
    expected.forEach((at, i) => {
      expect(Math.abs((drums?.details?.times[i] ?? -1) - at)).toBeLessThan(0.025);
    });
    expect(saved[0]?.drums?.details).toEqual(drums?.details);
  });

  test.each([44100, 48000, 96000])(
    '原采样率 %i Hz 下，单个采样点的敲击不会因降采样被跳过',
    async (rate) => {
      const x = await setup(
        async (_, range) => {
          const piece = pieceOf(0, range, rate);
          const samples = new Float32Array(piece.audio.length);
          samples[Math.round(0.33 * rate) | 1] = 0.9;
          samples[Math.round(0.8 * rate)] = 0.9;
          Object.assign(piece.audio, { numberOfChannels: 1, getChannelData: () => samples });
          return piece;
        },
        { first: makeTrack({ ...TRACK, duration: 1, sampleRate: rate }) },
      );
      await vi.waitFor(() => expect(x.model().status).toBe('ready'), { timeout: 5000 });
      const times = x.model().drums?.details?.times;
      expect(times).toHaveLength(2);
      expect(times?.[0]).toBeCloseTo(0.33, 1);
      expect(times?.[1]).toBeCloseTo(0.8, 1);
    },
  );

  test('读声道失败仍给出分频和低频重音，重新需要同一首时补齐细节再缓存', async () => {
    const saved: AnalysisResult[] = [];
    let readable = false;
    const x = await setup(
      async (_, range) => {
        const piece = pieceOf(0.25, range, 22050);
        Object.assign(piece.audio, {
          numberOfChannels: 1,
          getChannelData() {
            if (!readable) throw new Error('不能读取声道');
            const samples = new Float32Array(piece.audio.length);
            samples[Math.round(0.005 * 22050)] = 0.9;
            return samples;
          },
        });
        return piece;
      },
      { cache: { open: async () => ({ value: null, save: (value) => saved.push(value) }) } },
    );
    await flush();
    expect(x.model().status).toBe('ready');
    expect(x.model().bands?.high[0]).toBe(0.25);
    expect(x.model().drums?.times).toBeDefined();
    expect(x.model().drums?.details).toBeUndefined();
    expect(saved).toHaveLength(0);
    readable = true;
    x.want(false);
    x.want(true);
    await vi.waitFor(() => expect(x.model().status).toBe('ready'), { timeout: 5000 });
    expect(x.model().drums?.details?.times).toEqual(Float64Array.of(0));
    expect(saved.map((entry) => entry.drums?.details?.times)).toEqual([Float64Array.of(0)]);
  });

  test('提取起音期间换曲，旧曲的鼓点不写缓存也不覆盖新曲的分频', async () => {
    let reading = () => {};
    const entered = new Promise<void>((resolve) => {
      reading = resolve;
    });
    const saved: string[] = [];
    const x = await setup(
      async (track, range) => {
        if (track.handle === OTHER.handle) return pieceOf(0.25, range);
        const piece = pieceOf(0, range, 22050);
        Object.assign(piece.audio, {
          numberOfChannels: 1,
          getChannelData() {
            reading();
            return new Float32Array(piece.audio.length);
          },
        });
        return piece;
      },
      {
        cache: {
          open: async (track) => ({ value: null, save: () => saved.push(track.handle) }),
        },
      },
    );
    await entered;
    x.play(OTHER);
    await flush();
    expect(x.model().status).toBe('ready');
    expect(x.model().bands?.mid[0]).toBe(0.25);
    expect(saved).toEqual([OTHER.handle]);
  });

  test('找拍失败仍交回波形和鼓点，重新进入时再算，正常的无拍结果可缓存', async () => {
    const saved: AnalysisResult[] = [];
    let retry = false;
    const x = await setup(async (_track, range) => pieceOf(retry ? 0.5 : 0.25, range), {
      beats: async () => {
        if (!retry) throw new Error('找拍失败');
        return null;
      },
      cache: { open: async () => ({ value: null, save: (value) => saved.push(value) }) },
    });
    await flush();
    expect(x.model().status).toBe('ready');
    expect(x.model().bands?.low[0]).toBe(0.25);
    expect(x.model().drums?.times).toBeDefined();
    expect(x.model().beats).toBeNull();
    expect(saved).toHaveLength(0);
    expect(entries().map((entry) => entry.event)).toEqual(['analysis.tempoFailed']);
    retry = true;
    x.want(false);
    x.want(true);
    await flush();
    expect(x.model().bands?.low[0]).toBe(0.5);
    expect(saved.map((entry) => entry.beats)).toEqual([null]);
    expect(saved[0].bands.low[0]).toBe(0.5);
  });

  test('换曲后旧曲找拍才失败，不覆盖新曲的波形也不报错', async () => {
    let fail = () => {};
    let answer = new Promise<null>((_resolve, reject) => {
      fail = () => reject(new Error('旧曲找拍失败'));
    });
    const x = await setup(
      async (track, range) => pieceOf(track.handle === OTHER.handle ? 0.5 : 0.25, range),
      { beats: () => answer },
    );
    await flush();
    expect(x.model().status).toBe('loading');
    answer = Promise.resolve(null);
    x.play(OTHER);
    await flush();
    fail();
    await flush();
    expect(x.model().status).toBe('ready');
    expect(x.model().bands?.mid[0]).toBe(0.5);
    expect(entries()).toHaveLength(0);
  });

  test('找拍还没跑完就换曲：告诉找拍停下，旧曲的节拍不落到新曲上', async () => {
    const runs: { isCurrent: () => boolean; finish: () => void }[] = [];
    const stale: BeatTrack = {
      beats: Float64Array.of(1, 2),
      bpm: 60,
      confidence: 3,
      segments: [{ start: 0, bpm: 60 }],
    };
    const { play, model } = await setup(async (_track, range) => pieceOf(0.5, range), {
      beats: (_onset, _framesPerSecond, options) =>
        new Promise<BeatTrack | null>((resolve) => {
          runs.push({
            isCurrent: options?.isCurrent ?? (() => true),
            finish: () => resolve(stale),
          });
        }),
    });
    await flush();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.isCurrent()).toBe(true);
    play(OTHER);
    await flush();
    expect(runs[0]?.isCurrent()).toBe(false);
    runs[0]?.finish();
    await flush();
    expect(model().beats).toBeNull();
  });

  test('休眠同步中止解码；晚到结果不渲染，恢复重新取而不记失败', async () => {
    const source = controlledSource();
    const draw = vi.fn(render);
    const x = await setup(source.source, { render: draw });
    x.want(false);
    expect(source.calls[0]?.signal.aborted).toBe(true);
    expect(x.model().status).toBe('idle');
    source.answer(0, 0.5);
    await flush();
    expect(draw).not.toHaveBeenCalled();
    x.want(true);
    source.answer(1, 0.25);
    await flush();
    expect(x.model().status).toBe('ready');
    expect(draw).toHaveBeenCalledTimes(1);
  });

  test.each([false, true])(
    '离线分频结束前不重复启动，过期段不推进后续分析：失败=%s',
    async (fail) => {
      const source = controlledSource();
      let finish = () => {};
      const x = await setup(source.source, {
        segmentSeconds: 5,
        render: (audio) =>
          new Promise<BandSignals>((resolve, reject) => {
            finish = () =>
              fail ? reject(new Error('render failed')) : void render(audio).then(resolve);
          }),
      });
      source.answer(0, 0.5);
      await flush();
      x.want(false);
      x.want(true);
      x.want(false);
      x.play(OTHER);
      x.want(true);
      expect(source.calls).toHaveLength(1);
      finish();
      await flush();
      expect(source.calls).toHaveLength(2);
      expect(source.calls[1]?.track).toEqual(OTHER);
      expect(source.calls[1]?.range.start).toBe(0);
      expect(x.model()).toEqual({ status: 'loading', bands: null, beats: null, drums: null });
    },
  );

  test('休眠不清除不支持记忆，释放清空完整结果', async () => {
    const source = vi.fn(async () => {
      throw new PcmUnavailableError();
    });
    const x = await setup(source);
    await flush();
    x.want(false);
    x.want(true);
    expect(x.model().status).toBe('unavailable');
    expect(source).toHaveBeenCalledTimes(1);
    const y = await setup(async (_track, range) => pieceOf(0.5, range));
    await flush();
    expect(y.model().status).toBe('ready');
    y.service.dispose();
    expect(y.model()).toEqual({ status: 'idle', bands: null, beats: null, drums: null });
  });

  test('释放后离线渲染晚到不重启等待中的任务', async () => {
    let finish = () => {};
    const source = vi.fn(async (_track: PcmTrack, range: { start: number; end: number }) =>
      pieceOf(0.5, range),
    );
    const x = await setup(source, {
      render: (audio) =>
        new Promise<BandSignals>((resolve) => {
          finish = () => void render(audio).then(resolve);
        }),
    });
    await flush();
    x.want(false);
    x.want(true);
    x.service.dispose();
    finish();
    await flush();
    expect(source).toHaveBeenCalledTimes(1);
    expect(x.model()).toEqual({ status: 'idle', bands: null, beats: null, drums: null });
  });

  test('离开后立即重建也等待旧实例的离线渲染，不让旧结果覆盖新状态', async () => {
    let finish = () => {};
    const x = await setup(async (_track, range) => pieceOf(0.5, range), {
      render: (audio) =>
        new Promise<BandSignals>((resolve) => {
          finish = () => void render(audio).then(resolve);
        }),
    });
    await flush();
    x.service.dispose();
    const source = vi.fn(async (_track: PcmTrack, range: { start: number; end: number }) =>
      pieceOf(0.25, range),
    );
    const y = await setup(source, { player: x });
    expect(source).not.toHaveBeenCalled();
    finish();
    await flush();
    expect(source).toHaveBeenCalledTimes(1);
    expect(y.model().bands?.low[0]).toBe(0.25);
  });

  describe('运行日志', () => {
    const logged = () => entries().map((entry) => ({ event: entry.event, ...entry.fields }));

    test('取数失败：记错误码与采样率，不记消息里的曲目路径', async () => {
      const { model } = await setup(async () => {
        throw Object.assign(new Error('E:/Music/a.flac 解码失败'), { code: 'DECODE_FAILED' });
      });
      await flush();
      expect(model().status).toBe('failed');
      expect(logged()).toStrictEqual([
        { event: 'analysis.failed', code: 'DECODE_FAILED', rate: 44100 },
      ]);
    });

    test('整个页面取不了：记一次宿主给的原因，之后换曲不再取也不再记', async () => {
      const reason = 'This WebView2 runtime cannot share buffers with pages';
      const { play } = await setup(async () => {
        throw new PcmUnavailableError(reason);
      });
      await flush();
      play(OTHER);
      await flush();
      expect(logged()).toStrictEqual([{ event: 'analysis.unavailable', rate: 44100, reason }]);
    });

    test('耗时到 30 s 记 analysis.slow，不到不记', async () => {
      let clock = 0;
      let step = 30_000;
      const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
      onTestFinished(() => now.mockRestore());
      const { play } = await setup(
        async (_track, range) => {
          clock += step;
          return pieceOf(0.5, range);
        },
        { beats: async () => null },
      );
      await flush();
      step = 29_999;
      play(OTHER);
      await flush();
      expect(logged()).toStrictEqual([{ event: 'analysis.slow', ms: 30_000, rate: 44100 }]);
    });

    test('这首本来就不取（来源给 null）、中途换曲：不记', async () => {
      const source = controlledSource();
      const { play } = await setup(source.source);
      play(OTHER);
      source.answer(0, null);
      source.answer(1, null);
      await flush();
      expect(logged()).toStrictEqual([]);
    });
  });
});
