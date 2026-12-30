import { describe, expect, onTestFinished, test, vi } from 'vitest';
import {
  createAnalysisResults,
  type StampHost,
} from '../../../../src/immersive/analysis/analysisResults.ts';
import type { AnalysisResult, PcmTrack } from '../../../../src/immersive/analysis/trackAnalysis.ts';
import type { AnalysisCacheClient } from '../../../../src/server/analysisCache.ts';
import { onlineAddress } from '../../../../src/server/onlineAddress.ts';

/**
 * 整轨分析结果的键与编码：本地服务换成内存里的表，宿主只答文件大小与修改时间。
 * 核对命中条件、哪些曲目不缓存、内容损坏与读不出时的处理
 */
function memoryClient(options: { unreadable?: boolean } = {}) {
  const entries = new Map<string, string>();
  const puts: string[] = [];
  const client: AnalysisCacheClient = {
    get: async (key) => {
      if (options.unreadable) throw new Error('本地后端答 400');
      return entries.get(key) ?? null;
    },
    put: async (key, data) => {
      puts.push(key);
      entries.set(key, data);
    },
    usage: async () => ({ count: entries.size, bytes: 0 }),
    clear: async () => entries.clear(),
  };
  return { client, entries, puts };
}

function stampHost(initial: string, infoAvailable = true) {
  const asked: string[] = [];
  let stamp = initial;
  const host: StampHost = {
    titleformat: {
      eval: async (pattern, path = '') => {
        asked.push(path);
        return { success: true, path, pattern, result: stamp, infoAvailable };
      },
    },
  };
  return { host, asked, restamp: (next: string) => (stamp = next) };
}

const SIGNAL = new AbortController().signal;
const STAMP = '4096|2026-12-01 10:00:00';
const LOCAL: PcmTrack = { path: 'file://E:/Music/a.flac', handle: 'E:/Music/a.flac', duration: 10 };
const ONLINE_PATH = onlineAddress(5000, { platform: 'wy', id: '186016' }, '320k') ?? '';
const ONLINE: PcmTrack = { path: ONLINE_PATH, handle: ONLINE_PATH, duration: 10 };

const RESULT: AnalysisResult = {
  bands: {
    low: Float32Array.of(0.1, 0.2),
    mid: Float32Array.of(0.3, 0.4),
    high: Float32Array.of(0.5, 0.6),
    weighted: Float32Array.of(0.7, 0.8),
  },
  beats: {
    beats: Float64Array.of(0.5, 1.0123456789, 1.35, 1.697),
    bpm: 118.6,
    confidence: 1.4,
    segments: [
      { start: 0, bpm: 118.6 },
      { start: 1, bpm: 175 },
    ],
  },
  drums: { times: Float64Array.of(0.5), strengths: Float32Array.of(0.9) },
};

const READINGS = {
  dynamicRange: 12,
  integrated: null,
  loudnessRange: 7.8,
  silence: { lead: 0.4, tail: 0 },
  effectiveBits: 24,
  ceiling: null,
  twin: true,
  truePeak: 0.4,
  clips: 3,
};

describe('整轨分析结果的落盘', () => {
  test('本地曲目：同一份文件原样读回；文件大小、修改时间或分轨变了不命中', async () => {
    const { client } = memoryClient();
    const stamp = stampHost(STAMP);
    const { analysis } = createAnalysisResults(client, stamp.host);
    const first = await analysis.open(LOCAL, SIGNAL);
    expect(first?.value).toBeNull();
    first?.save(RESULT);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toStrictEqual(RESULT);
    expect(stamp.asked).toContain('E:/Music/a.flac');
    const subsong = { ...LOCAL, handle: 'E:/Music/a.flac|subsong:2' };
    expect((await analysis.open(subsong, SIGNAL))?.value).toBeNull();
    stamp.restamp('4096|2026-12-02 10:00:00');
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toBeNull();
    stamp.restamp('4097|2026-12-01 10:00:00');
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toBeNull();
  });

  test('在线曲目认平台加 ID：换了音质仍命中，不问宿主', async () => {
    const { client } = memoryClient();
    const stamp = stampHost(STAMP);
    const { analysis } = createAnalysisResults(client, stamp.host);
    (await analysis.open(ONLINE, SIGNAL))?.save(RESULT);
    const lossless = onlineAddress(5001, { platform: 'wy', id: '186016' }, 'flac') ?? '';
    const again = await analysis.open({ ...ONLINE, path: lossless, handle: lossless }, SIGNAL);
    expect(again?.value).toStrictEqual(RESULT);
    expect(stamp.asked).toHaveLength(0);
  });

  test('同曲的双耳、下混和普通版不串用波形与响度，回退时按实际版本查', async () => {
    const { client } = memoryClient();
    const { analysis, dynamics } = createAnalysisResults(client, stampHost(STAMP).host);
    const base = 'http://127.0.0.1:5100/music/stream/am/7.m4a?q=flac';
    const head = base + '&mix=binaural';
    const plain = { path: base, handle: base };
    const binaural: PcmTrack = { path: head, handle: head, actualMix: 'binaural' };
    const speaker = base + '&mix=downmix';
    const downmix: PcmTrack = { path: speaker, handle: speaker, actualMix: 'downmix' };
    (await analysis.open(binaural, SIGNAL))?.save(RESULT);
    (await dynamics.open(plain, SIGNAL))?.save(READINGS);
    expect((await analysis.open(downmix, SIGNAL))?.value).toBeNull();
    expect((await analysis.open(plain, SIGNAL))?.value).toBeNull();
    expect((await analysis.open(binaural, SIGNAL))?.value).toStrictEqual(RESULT);
    expect((await dynamics.open(binaural, SIGNAL))?.value).toBeNull();
    const fallback: PcmTrack = { ...binaural, actualMix: 'stereo' };
    expect((await dynamics.open(fallback, SIGNAL))?.value).toStrictEqual(READINGS);
    expect(await analysis.open({ ...binaural, actualMix: null }, SIGNAL)).toBeNull();
  });

  test('同曲同一混音的不同编码分别存响度，节拍仍能复用，旧展示读数不作为播放增益', async () => {
    const { client, entries } = memoryClient();
    const cache = createAnalysisResults(client, stampHost(STAMP).host);
    const path = 'http://127.0.0.1:5100/music/stream/am/7.m4a?q=flac&rg=1';
    const old = { path, handle: path, actualMix: 'stereo' } as const;
    const version = { ...old, dynamicsKey: 'am-d1.' + '0'.repeat(16) + '.' + '1'.repeat(64) };
    const other = { ...old, dynamicsKey: 'am-d1.' + '0'.repeat(16) + '.' + '2'.repeat(64) };
    (await cache.dynamics.open(old, SIGNAL))?.save(READINGS);
    expect((await cache.dynamics.open(version, SIGNAL))?.value).toBeNull();
    const value = { ...READINGS, integrated: -21.85, truePeak: -20.88 };
    (await cache.dynamics.open(version, SIGNAL))?.save(value);
    expect(JSON.parse(entries.get(version.dynamicsKey) ?? 'null')).toEqual(value);
    expect((await cache.dynamics.open(other, SIGNAL))?.value).toBeNull();
    (await cache.analysis.open(version, SIGNAL))?.save(RESULT);
    expect((await cache.analysis.open(other, SIGNAL))?.value).toEqual(RESULT);
  });

  test('每日构建换版本后仍读回，主、次版本或正式版换了才重算', async () => {
    onTestFinished(() => {
      vi.doUnmock('../../../../package.json');
      vi.resetModules();
    });
    const { client } = memoryClient();
    const at = async (version: string) => {
      vi.resetModules();
      vi.doMock('../../../../package.json', () => ({ default: { version } }));
      const module = await import('../../../../src/immersive/analysis/analysisResults.ts');
      return module.createAnalysisResults(client, stampHost(STAMP).host).analysis;
    };
    (await (await at('0.5.2026123001')).open(LOCAL, SIGNAL))?.save(RESULT);
    expect((await (await at('0.5.2026123101')).open(LOCAL, SIGNAL))?.value).toStrictEqual(RESULT);
    for (const version of ['0.6.2027010101', '0.5.1'])
      expect((await (await at(version)).open(LOCAL, SIGNAL))?.value).toBeNull();
    (await (await at('0.5.1')).open(LOCAL, SIGNAL))?.save(RESULT);
    expect((await (await at('0.5.2')).open(LOCAL, SIGNAL))?.value).toBeNull();
  });

  test('量表读数与整轨分析各存一条；没有节拍与鼓点的结果也能读回', async () => {
    const { client, entries } = memoryClient();
    const { analysis, dynamics } = createAnalysisResults(client, stampHost(STAMP).host);
    const plain = { ...RESULT, beats: null, drums: null };
    (await analysis.open(LOCAL, SIGNAL))?.save(plain);
    const readings = await dynamics.open(LOCAL, SIGNAL);
    expect(readings?.value).toBeNull();
    readings?.save(READINGS);
    expect(entries.size).toBe(2);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toStrictEqual(plain);
    expect((await dynamics.open(LOCAL, SIGNAL))?.value).toStrictEqual(READINGS);
  });

  test('细节起音和低频重音分别读回，密集连击、空细节与损坏数据可以区分', async () => {
    const { client, entries } = memoryClient();
    const { analysis } = createAnalysisResults(client, stampHost(STAMP).host);
    const entry = await analysis.open(LOCAL, SIGNAL);
    const bass = { times: Float64Array.of(0.5), strengths: Float32Array.of(1) };
    const save = (times: number[], strengths: number[]) => {
      const details = { times: Float64Array.from(times), strengths: Float32Array.from(strengths) };
      const result = { ...RESULT, drums: { ...bass, details } };
      entry?.save(result);
      return result;
    };
    const full = save([0.5, 0.586, 0.671], [0.92, 0.45, 0.33]);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toStrictEqual(full);
    const empty = save([], []);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toStrictEqual(empty);
    save([0.5, 0.586], [0.5]);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toBeNull();
    save([0.6, 0.5], [0.75, 0.9]);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toBeNull();
    save([0.3], [1.2]);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toBeNull();
    expect(entries.size).toBe(1);
  });

  test('电台流、宿主读不出文件信息、求不出修改时间：不缓存，也不问本地服务', async () => {
    const { client, puts } = memoryClient();
    const stream: PcmTrack = {
      path: 'http://radio.example/live',
      handle: 'http://radio.example/live',
    };
    expect(
      await createAnalysisResults(client, stampHost(STAMP).host).analysis.open(stream, SIGNAL),
    ).toBeNull();
    const unread = createAnalysisResults(client, stampHost(STAMP, false).host);
    expect(await unread.analysis.open(LOCAL, SIGNAL)).toBeNull();
    const undated = createAnalysisResults(client, stampHost('4096|').host);
    expect(await undated.dynamics.open(LOCAL, SIGNAL)).toBeNull();
    expect(puts).toHaveLength(0);
  });

  test.each([
    ['不是 JSON', () => 'not json'],
    ['Base64 坏了', (text: string) => text.replace(/"low":"[^"]*"/, '"low":"%%%"')],
    ['四条分频长度不齐', (text: string) => text.replace(/"mid":"[^"]*"/, '"mid":"AAAAAA=="')],
    ['拍点不是数', (text: string) => text.replace(/"bpm":[\d.]+/, '"bpm":"fast"')],
    ['首段没有从零开始', (text: string) => text.replace('"start":0', '"start":8')],
    ['后段早于首段', (text: string) => text.replace('"start":1', '"start":-1')],
    ['分段拍速为零', (text: string) => text.replace('"bpm":175', '"bpm":0')],
  ])('存着的内容损坏（%s）：当作没存过，算完覆盖', async (_, corrupt) => {
    const { client, entries, puts } = memoryClient();
    const { analysis } = createAnalysisResults(client, stampHost(STAMP).host);
    (await analysis.open(LOCAL, SIGNAL))?.save(RESULT);
    const [key = '', text = ''] = [...entries][0] ?? [];
    entries.set(key, corrupt(text));
    const damaged = await analysis.open(LOCAL, SIGNAL);
    expect(damaged?.value).toBeNull();
    damaged?.save(RESULT);
    expect(puts).toHaveLength(2);
    expect((await analysis.open(LOCAL, SIGNAL))?.value).toStrictEqual(RESULT);
  });

  test('本地服务读不出：答 null，这一首算完也不写回', async () => {
    const { client, puts } = memoryClient({ unreadable: true });
    const { analysis } = createAnalysisResults(client, stampHost(STAMP).host);
    expect(await analysis.open(LOCAL, SIGNAL)).toBeNull();
    expect(puts).toHaveLength(0);
  });
});
