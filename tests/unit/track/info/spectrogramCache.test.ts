import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { expect, test, vi } from 'vitest';
import { loadSpectrogram, RECENT_LIMIT } from '../../../../src/library/song/useSpectrogram.ts';
import type { SongDeps } from '../../../../src/library/song/songSession.ts';
import type { AnalysisCacheClient } from '../../../../src/server/analysisCache.ts';
import { startSpectrogramCache } from '../../../../src/track/info/spectrogramCache.ts';
import type { Spectrogram } from '../../../../src/track/info/spectrogram.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const TRACK = makeTrack({ duration: 120, sampleRate: 192000 });
const SIGNAL = new AbortController().signal;
const DATA: Spectrogram = {
  columns: 1280,
  rows: 2048,
  levels: new Uint8ClampedArray(1280 * 2048).fill(42),
  nyquist: 96000,
  duration: TRACK.duration,
  complete: true,
  filled: 1280,
};

function setup() {
  const disk = new Map<string, string>();
  let size = 88;
  let modified = 123000;
  let offline = false;
  const client: AnalysisCacheClient = {
    async get(key) {
      if (offline) throw new Error('读取失败');
      return disk.get(key) ?? null;
    },
    put: async (key, data) => void disk.set(key, data),
    clear: async () => disk.clear(),
    usage: async () => ({ count: disk.size, bytes: 0 }),
  };
  const create = () =>
    startSpectrogramCache(client, {
      file: {
        getInfo: async () => ({
          success: true,
          exists: true,
          isFile: true,
          size,
          modified,
        }),
      },
    });
  return {
    disk,
    client,
    create,
    resize: () => size++,
    change: () => (modified += 1000),
    disconnect: () => (offline = true),
  };
}

test('外置索引或无法核对文件时不复用同名旧图', async () => {
  const x = setup();
  const unavailable = startSpectrogramCache(x.client, {
    file: { getInfo: async () => ({ success: true, exists: false }) },
  });
  const measure: SongDeps['spectrogram'] = async (_track, _signal, report) => {
    report(DATA);
    return true;
  };
  const cue = makeTrack({ path: 'file://E:/Music/Album.CUE', subsong: 7 });
  for (const { track, cache } of [
    { track: TRACK, cache: unavailable },
    { track: cue, cache: x.create() },
  ]) {
    expect(await loadSpectrogram(measure, track, SIGNAL, () => {}, cache)).toBe(true);
    expect(await loadSpectrogram(measure, track, SIGNAL, () => {}, cache, true)).toBe(false);
  }
});

test('大图无损压缩后跨会话复用，修改时间、大小或分轨不同则重新计算', async () => {
  const x = setup();
  const first = x.create();
  const entry = await first.open(TRACK, SIGNAL);
  expect(entry).not.toBeNull();
  expect(await entry?.read()).toBeNull();
  await entry?.save(DATA);
  const stored = [...x.disk.values()][0];
  expect(stored.length).toBeLessThan(DATA.levels.length / 10);
  const other = x.create();
  const found = await (await other.open(TRACK, SIGNAL))?.read();
  expect(found).toMatchObject({
    columns: 1280,
    rows: 2048,
    complete: true,
    filled: 1280,
    nyquist: 96000,
  });
  expect(found?.levels.every((n) => n === 42)).toBe(true);
  expect(
    await (await other.open({ ...TRACK, handle: TRACK.handle + '|subsong:1' }, SIGNAL))?.read(),
  ).toBeNull();
  x.change();
  const updated = await other.open(TRACK, SIGNAL);
  expect(await updated?.read()).toBeNull();
  await updated?.save(DATA);
  x.resize();
  expect(await (await other.open(TRACK, SIGNAL))?.read()).toBeNull();
});

test('不可压缩的最大图也能读回，逐字节一致', async () => {
  const x = setup();
  const levels = new Uint8ClampedArray(randomBytes(DATA.levels.length));
  const entry = await x.create().open(TRACK, SIGNAL);
  await entry?.read();
  await entry?.save({ ...DATA, levels });
  const found = await (await x.create().open(TRACK, SIGNAL))?.read();
  expect(found?.levels.length).toBe(levels.length);
  expect(found?.levels.every((v, i) => v === levels[i])).toBe(true);
});

test('取消、结果不完整或解码期间文件变动时不落盘', async () => {
  const x = setup();
  const cache = x.create();
  const entry = await cache.open(TRACK, SIGNAL);
  await entry?.read();
  await entry?.save({ ...DATA, complete: false });
  await entry?.save({ ...DATA, filled: 100 });
  await entry?.save({ ...DATA, levels: DATA.levels.subarray(0, 100) });
  x.change();
  await entry?.save(DATA);
  const stop = new AbortController();
  const measure: SongDeps['spectrogram'] = async (_track, _signal, report) => {
    report(DATA);
    stop.abort();
    return true;
  };
  const delivered: Spectrogram[] = [];
  expect(
    await loadSpectrogram(measure, TRACK, stop.signal, (data) => delivered.push(data), cache),
  ).toBe(false);
  expect(delivered).toEqual([]);
  expect(x.disk.size).toBe(0);
});

test('损坏和异常尺寸的声谱图都视为未命中，下次可以修复。读取失败不覆盖原始数据', async () => {
  const x = setup();
  const entry = await x.create().open(TRACK, SIGNAL);
  if (!entry) throw new Error('缺少缓存键');
  for (const bad of [
    'bad-base64',
    btoa('bad gzip'),
    gzipSync(new Uint8Array(100)).toString('base64'),
  ]) {
    x.disk.set(entry.key, bad);
    expect(await entry.read()).toBeNull();
  }
  await entry.save(DATA);
  const before = x.disk.get(entry.key);
  expect((await entry.read())?.complete).toBe(true);
  x.disconnect();
  const broken = await x.create().open(TRACK, SIGNAL);
  expect(await broken?.read()).toBeNull();
  await broken?.save({ ...DATA, levels: new Uint8ClampedArray(DATA.levels.length) });
  expect(x.disk.get(entry.key)).toBe(before);
});

test('清除时等待已经发出的写入，清除前打开的结果不能重新填充缓存', async () => {
  const x = setup();
  const cache = x.create();
  const entry = await cache.open(TRACK, SIGNAL);
  await entry?.read();
  let complete = () => {};
  let started = false;
  x.client.put = async (key, text) => {
    started = true;
    await new Promise<void>((resolve) => {
      complete = resolve;
    });
    x.disk.set(key, text);
  };
  const writing = entry?.save(DATA);
  await vi.waitFor(() => expect(started).toBe(true));
  const clearing = cache.clear();
  complete();
  await Promise.all([writing, clearing]);
  await entry?.save(DATA);
  expect(await cache.usage()).toEqual({ count: 0, bytes: 0 });
});

test('内存只保留最近用过的八首，清理时两层一起失效，未命中时等待声学读数', async () => {
  const x = setup();
  const cache = x.create();
  x.disconnect();
  const measure: SongDeps['spectrogram'] = async (_track, _signal, report) => {
    report(DATA);
    return true;
  };
  const read = (handle: string, only = false) =>
    loadSpectrogram(measure, { ...TRACK, handle }, SIGNAL, () => {}, cache, only);
  expect(await read('first', true)).toBe(false);
  await read('first');
  for (let i = 1; i < RECENT_LIMIT; i++) await read(String(i));
  expect(await read('first', true)).toBe(true);
  await read('last');
  expect(await read('1', true)).toBe(false);
  expect(await read('first', true)).toBe(true);
  x.change();
  expect(await read('first', true)).toBe(false);
  await read('new');
  await cache.clear();
  expect(await read('new', true)).toBe(false);
});
