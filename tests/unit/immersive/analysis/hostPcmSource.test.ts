import { PcmDecodeError, type DecodePcmOptions } from 'foo-webview-sdk/bridge';
import { describe, expect, test } from 'vitest';
import {
  createHostFullRatePcm,
  createHostPcmSource,
  type DecodedPcm,
  type PcmHost,
} from '../../../../src/immersive/analysis/hostPcmSource.ts';
import { PcmUnavailableError } from '../../../../src/immersive/analysis/trackAnalysis.ts';
import { ANALYSIS_SAMPLE_RATE } from '../../../../src/immersive/waveform/waveformBands.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

/**
 * 两种 PCM 来源用注入的 `decodePcm` 替身测：替身记下每次的路径与选项，按用例答一块假的 PCM 或抛错；
 * 假 PCM 记下拷贝与释放。SDK 自己的中止、超时与 `cancelDecodePcm` 不在这里，替身只核对 `signal` 原样交过去
 */
interface Call {
  path: string;
  options: DecodePcmOptions | undefined;
}

function fakePcm(options: { channels?: number; start?: number; copyFails?: boolean } = {}) {
  const channels = options.channels ?? 1;
  const frames = 4;
  const views = Array.from({ length: channels }, (_, channel) =>
    new Float32Array(frames).fill(channel + 1),
  );
  const audio = { sampleRate: ANALYSIS_SAMPLE_RATE, length: frames } as AudioBuffer;
  const log: string[] = [];
  const pcm: DecodedPcm = {
    sampleRate: 48000,
    channels,
    frames,
    start: options.start ?? 0,
    getChannelView: (channel) => {
      log.push(`view ${channel}`);
      const view = views[channel];
      if (!view) throw new RangeError(`channel ${channel}`);
      return view;
    },
    toAudioBuffer: () => {
      log.push('copy');
      if (options.copyFails) throw new Error('copy failed');
      return audio;
    },
    release: () => log.push('release'),
  };
  return { pcm, audio, views, log };
}

function fakeHost(answer: PcmHost['audio']['decodePcm']) {
  const calls: Call[] = [];
  const host: PcmHost = {
    audio: {
      decodePcm: (path, options) => {
        calls.push({ path, options });
        return answer(path, options);
      },
    },
  };
  return { host, calls };
}

const CUE = makeTrack({ path: 'file://E:/Music/album.cue', subsong: 7, duration: 300 });
const STREAM = makeTrack({
  path: 'http://radio.example/live',
  handle: 'http://radio.example/live',
});
const ONLINE_PATH = 'http://127.0.0.1:51234/music/stream/wy/3347766479.flac?q=flac';
const ONLINE = makeTrack({ path: ONLINE_PATH, handle: ONLINE_PATH });
const RANGE = { start: 30, end: 60 };

describe('hostPcmSource', () => {
  test('按 handle 要一段 22050 Hz 单声道，不带 cueIndex、带上 signal；拷进 AudioBuffer 后立刻释放', async () => {
    const piece = fakePcm({ start: 29.5 });
    const { host, calls } = fakeHost(async () => piece.pcm);
    const signal = new AbortController().signal;
    const result = await createHostPcmSource(host)(CUE, RANGE, signal);
    expect(calls).toStrictEqual([
      {
        path: 'E:/Music/album.cue|subsong:7',
        options: { start: 30, end: 60, sampleRate: ANALYSIS_SAMPLE_RATE, mono: true, signal },
      },
    ]);
    expect(calls[0]?.options?.signal).toBe(signal);
    expect(result).toStrictEqual({ audio: piece.audio, start: 29.5 });
    expect(piece.log).toStrictEqual(['copy', 'release']);
  });

  test('拷贝出错也释放共享缓冲，错误原样抛出', async () => {
    const piece = fakePcm({ copyFails: true });
    const { host } = fakeHost(async () => piece.pcm);
    await expect(
      createHostPcmSource(host)(CUE, RANGE, new AbortController().signal),
    ).rejects.toThrow('copy failed');
    expect(piece.log).toStrictEqual(['copy', 'release']);
  });

  test.each([{ truncated: true }, { frames: 0 }])(
    '不把截断或没有样本的音频当作完整分段，仍归还缓冲：%o',
    async (partial) => {
      const piece = fakePcm();
      const { host } = fakeHost(async () => ({ ...piece.pcm, ...partial }));
      await expect(
        createHostPcmSource(host)(CUE, RANGE, new AbortController().signal),
      ).rejects.toThrow('未取得完整的音频片段');
      expect(piece.log).toEqual(['release']);
    },
  );

  test('电台流不取：给 null，一次都不问宿主', async () => {
    const { host, calls } = fakeHost(async () => fakePcm().pcm);
    const signal = new AbortController().signal;
    expect(await createHostPcmSource(host)(STREAM, RANGE, signal)).toBeNull();
    expect(await createHostFullRatePcm(host)(STREAM, RANGE, signal)).toBeNull();
    expect(calls).toStrictEqual([]);
  });

  test.each([
    ['hold', true, true],
    ['segments', false, true],
    ['off', false, false],
  ] as const)(
    '在线曲目选 %s：通知后端留这首 %s，向宿主解码 %s',
    async (mode, notified, decoded) => {
      const { host, calls } = fakeHost(async () => fakePcm({ start: RANGE.start }).pcm);
      const held: string[] = [];
      const access = {
        mode: () => mode,
        hold: async (path: string) => {
          held.push(`${path}@${calls.length}`);
        },
      };
      const signal = new AbortController().signal;
      const bands = await createHostPcmSource(host, access)(ONLINE, RANGE, signal);
      const planes = await createHostFullRatePcm(host, access)(ONLINE, RANGE, signal);
      expect([bands === null, planes === null]).toStrictEqual([!decoded, !decoded]);
      expect(calls.map((call) => call.path)).toStrictEqual(
        decoded ? [ONLINE_PATH, ONLINE_PATH] : [],
      );
      expect(held).toStrictEqual(notified ? [`${ONLINE_PATH}@0`, `${ONLINE_PATH}@1`] : []);
    },
  );

  test('打不开的在线曲目解码得到的是静音：算失败并释放，不当成这首歌的结果', async () => {
    const piece = fakePcm();
    const { host } = fakeHost(async () => piece.pcm);
    const range = { start: 0, end: 30 };
    const { signal } = new AbortController();
    await expect(createHostPcmSource(host)(ONLINE, range, signal)).rejects.toThrow();
    expect(piece.log).toStrictEqual(['release']);
    await expect(createHostFullRatePcm(host)(ONLINE, range, signal)).rejects.toThrow();
  });

  test('截断片段不能写进响度缓存，失败时释放原缓冲', async () => {
    const piece = fakePcm({ start: 30 });
    const { host } = fakeHost(async () => ({ ...piece.pcm, truncated: true }));
    const path = 'http://127.0.0.1:5140/music/stream/am/42.m4a?q=flac&rg=1';
    const source = createHostFullRatePcm(host, { mode: () => 'segments' });
    await expect(
      source({ path, handle: path, dynamicsKey: 'version' }, RANGE, new AbortController().signal),
    ).rejects.toThrow('完整的音频片段');
    expect(piece.log).toEqual(['release']);
  });

  test('没给选择时按缺省预载；本地曲目不通知后端', async () => {
    const { host } = fakeHost(async () => fakePcm({ start: RANGE.start }).pcm);
    const held: string[] = [];
    const hold = async (path: string) => {
      held.push(path);
    };
    const signal = new AbortController().signal;
    await createHostPcmSource(host, { hold })(ONLINE, RANGE, signal);
    await createHostPcmSource(host, { hold })(CUE, RANGE, signal);
    expect(held).toStrictEqual([ONLINE_PATH]);
  });

  test.each(['segments', 'hold'] as const)(
    '在线曲目选 %s：重采样失败后按原采样率取同一段和后续段，下一首仍优先重采样',
    async (mode) => {
      const signal = new AbortController().signal;
      const first = fakePcm({ start: 29.5 });
      const second = fakePcm({ start: 59.5 });
      const { host, calls } = fakeHost(async (path, options) => {
        if (path === ONLINE_PATH && options?.sampleRate !== undefined) {
          throw new PcmDecodeError('NOT_SUPPORTED', 'resampling failed', 'pcm_1');
        }
        if (path !== ONLINE_PATH) return fakePcm().pcm;
        return options?.start === 30 ? first.pcm : second.pcm;
      });
      const held: string[] = [];
      const read = createHostPcmSource(host, {
        mode: () => mode,
        hold: async (path) => void held.push(path),
      });
      const next = { start: 60, end: 90 };
      expect(await read(ONLINE, RANGE, signal)).toEqual({ audio: first.audio, start: 29.5 });
      expect(await read(ONLINE, next, signal)).toEqual({ audio: second.audio, start: 59.5 });
      expect(first.log).toEqual(['copy', 'release']);
      expect(second.log).toEqual(['copy', 'release']);
      expect(held).toEqual(mode === 'hold' ? [ONLINE_PATH, ONLINE_PATH] : []);
      await read(CUE, RANGE, signal);
      expect(calls.map((call) => call.options)).toEqual([
        { ...RANGE, sampleRate: ANALYSIS_SAMPLE_RATE, mono: true, signal },
        { ...RANGE, mono: true, signal },
        { ...next, mono: true, signal },
        { ...RANGE, sampleRate: ANALYSIS_SAMPLE_RATE, mono: true, signal },
      ]);
    },
  );

  test('重采样失败时已切歌，不再发起原采样率解码', async () => {
    const controller = new AbortController();
    const { host, calls } = fakeHost(async () => {
      controller.abort();
      throw new PcmDecodeError('NOT_SUPPORTED', 'resampling failed', 'pcm_1');
    });
    await expect(createHostPcmSource(host)(CUE, RANGE, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(calls).toHaveLength(1);
  });

  test('宿主接单前答 NOT_SUPPORTED 转成 PcmUnavailableError，其他失败与中止原样抛出', async () => {
    const signal = new AbortController().signal;
    const refused = fakeHost(async () => {
      throw new PcmDecodeError('NOT_SUPPORTED', 'shared buffers are not available');
    });
    await expect(createHostPcmSource(refused.host)(CUE, RANGE, signal)).rejects.toBeInstanceOf(
      PcmUnavailableError,
    );
    await expect(createHostFullRatePcm(refused.host)(CUE, RANGE, signal)).rejects.toThrow(
      new PcmUnavailableError('shared buffers are not available'),
    );

    const failed = new PcmDecodeError('DECODE_FAILED', 'decoder failed', 'task-1');
    const broken = fakeHost(async () => {
      throw failed;
    });
    await expect(createHostPcmSource(broken.host)(CUE, RANGE, signal)).rejects.toBe(failed);

    const aborted = new DOMException('The operation was aborted.', 'AbortError');
    const cancelled = fakeHost(async () => {
      throw aborted;
    });
    await expect(createHostFullRatePcm(cancelled.host)(CUE, RANGE, signal)).rejects.toBe(aborted);
  });
});

describe('hostFullRatePcm', () => {
  test('原采样率、全部声道：不带格式选项，按声道给共享缓冲上的视图，调用方 release 时才释放', async () => {
    const piece = fakePcm({ channels: 2 });
    const { host, calls } = fakeHost(async () => piece.pcm);
    const signal = new AbortController().signal;
    const planes = await createHostFullRatePcm(host)(CUE, RANGE, signal);
    expect(calls).toStrictEqual([
      { path: 'E:/Music/album.cue|subsong:7', options: { start: 30, end: 60, signal } },
    ]);
    expect(planes?.sampleRate).toBe(48000);
    expect(planes?.frames).toBe(4);
    expect(planes?.planes).toHaveLength(2);
    expect(planes?.planes[0]).toBe(piece.views[0]);
    expect(planes?.planes[1]).toBe(piece.views[1]);
    expect(piece.log).toStrictEqual(['view 0', 'view 1']);
    planes?.release();
    expect(piece.log).toStrictEqual(['view 0', 'view 1', 'release']);
  });

  test.each([createHostPcmSource, createHostFullRatePcm])(
    '取消后晚到的缓冲只释放，不拷贝也不读声道',
    async (create) => {
      const piece = fakePcm();
      let answer = () => {};
      const { host } = fakeHost(
        () =>
          new Promise<DecodedPcm>((resolve) => {
            answer = () => resolve(piece.pcm);
          }),
      );
      const controller = new AbortController();
      const result = create(host)(CUE, RANGE, controller.signal);
      controller.abort();
      answer();
      await expect(result).rejects.toMatchObject({ name: 'AbortError' });
      expect(piece.log).toEqual(['release']);
    },
  );

  test.each([createHostPcmSource, createHostFullRatePcm])(
    '已取消的请求不发起解码',
    async (create) => {
      const { host, calls } = fakeHost(async () => fakePcm().pcm);
      const controller = new AbortController();
      controller.abort();
      await expect(create(host)(CUE, RANGE, controller.signal)).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(calls).toEqual([]);
    },
  );

  test('读取声道视图失败也释放共享缓冲', async () => {
    const piece = fakePcm();
    piece.pcm.getChannelView = () => {
      throw new Error('view failed');
    };
    const { host } = fakeHost(async () => piece.pcm);
    await expect(
      createHostFullRatePcm(host)(CUE, RANGE, new AbortController().signal),
    ).rejects.toThrow('view failed');
    expect(piece.log).toEqual(['release']);
  });
});
