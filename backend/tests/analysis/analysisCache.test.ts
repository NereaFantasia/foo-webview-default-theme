import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  openAnalysisStore,
  startAnalysisCache,
  type AnalysisStore,
} from '../../analysis/analysisCache.ts';

const OPEN: { close(): void }[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  for (const store of OPEN.splice(0)) store.close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function directory() {
  const created = await realpath(await mkdtemp(join(tmpdir(), 'theme-analysis-')));
  DIRECTORIES.push(created);
  return created;
}

function open(path: string, limitBytes?: number): AnalysisStore {
  const store = openAnalysisStore(path, limitBytes);
  OPEN.push(store);
  return store;
}

const key = (name: string) => name.padEnd(64, '0');

describe('整轨分析缓存库', () => {
  it('文件不存在时新建；关掉再打开仍在；没存过的答 null', async () => {
    const path = join(await directory(), 'analysis.sqlite');
    const first = openAnalysisStore(path);
    expect(first.get(key('a'))).toBeNull();
    first.put(key('a'), '{"bands":1}');
    first.close();
    const second = open(path);
    expect(second.get(key('a'))).toBe('{"bands":1}');
    expect(second.get(key('b'))).toBeNull();
  });

  it('同一个键再写覆盖旧值', async () => {
    const store = open(join(await directory(), 'analysis.sqlite'));
    store.put(key('a'), 'old');
    store.put(key('a'), 'new');
    expect(store.get(key('a'))).toBe('new');
    expect(store.stats().count).toBe(1);
  });

  it('超过上限时按最近使用淘汰；读过的比没读过的留得久', async () => {
    const entry = 'z'.repeat(200);
    const store = open(join(await directory(), 'analysis.sqlite'), 2.5 * (64 + 200));
    store.put(key('a'), entry, 1);
    store.put(key('b'), entry, 2);
    store.get(key('a'), 3);
    store.put(key('c'), entry, 4);
    expect(store.get(key('a'), 5)).toBe(entry);
    expect(store.get(key('c'), 5)).toBe(entry);
    expect(store.get(key('b'), 5)).toBeNull();
  });

  it('统计条数与字节；清空后归零', async () => {
    const store = open(join(await directory(), 'analysis.sqlite'));
    store.put(key('a'), 'x'.repeat(100), 1);
    store.put(key('b'), 'y'.repeat(100), 2);
    expect(store.stats()).toEqual({ count: 2, bytes: 2 * (64 + 100) });
    store.clear();
    expect(store.stats()).toEqual({ count: 0, bytes: 0 });
    expect(store.get(key('a'))).toBeNull();
  });

  it('文件读不出（路径是目录）：改用内存库照常存取，不往那里写', async () => {
    const path = join(await directory(), 'analysis.sqlite');
    await mkdir(path);
    const store = open(path);
    store.put(key('a'), 'x');
    expect(store.get(key('a'))).toBe('x');
    expect(await readdir(path)).toEqual([]);
  });

  it('内容不是数据库：改用内存库照常存取，原文件不动', async () => {
    const path = join(await directory(), 'analysis.sqlite');
    const garbage = Buffer.from('not a database '.repeat(200));
    await writeFile(path, garbage);
    const store = open(path);
    store.put(key('a'), 'x');
    expect(store.get(key('a'))).toBe('x');
    expect(await readFile(path)).toEqual(garbage);
  });
});

describe('整轨分析缓存的请求', () => {
  it('声谱图按压缩后的字节计费，重启保留，和整轨分析独立清理', async () => {
    const root = await directory();
    const cache = startAnalysisCache(root);
    const item = { key: key('a'), data: gzipSync('分频').toString('base64') };
    try {
      cache.request('put', item, 'spectrogram');
      cache.request('put', { key: item.key, data: '响度' });
      expect(cache.request('stats', {}, 'spectrogram')).toEqual({
        count: 1,
        bytes: 64 + Buffer.from(item.data, 'base64').length,
      });
    } finally {
      cache.dispose();
    }
    const again = startAnalysisCache(root);
    OPEN.push({ close: () => again.dispose() });
    expect(again.request('get', item, 'spectrogram')).toEqual({ data: item.data });
    expect(again.request('get', item)).toEqual({ data: '响度' });
    expect(() => again.request('put', { ...item, data: 'not-a-picture' }, 'spectrogram')).toThrow();
    expect(() =>
      again.request('put', { ...item, key: again.appleDynamics.key(key('a')) }, 'spectrogram'),
    ).toThrow();
    again.request('clear', {}, 'spectrogram');
    expect(again.request('stats', {}, 'spectrogram')).toEqual({ count: 0, bytes: 0 });
    expect(again.request('get', item)).toEqual({ data: '响度' });
    again.request('put', item, 'spectrogram');
    again.request('clear', {});
    expect(again.request('get', item, 'spectrogram')).toEqual({ data: item.data });
  });

  it('声谱图超出独立空间时优先淘汰最久未用的一首', async () => {
    const entry = gzipSync('同一首歌').toString('base64');
    const limit = Math.ceil(2.5 * (64 + Buffer.from(entry, 'base64').length));
    const db = openAnalysisStore(join(await directory(), 'spectra.sqlite'), limit, 'spectrogram');
    OPEN.push(db);
    db.put(key('a'), entry, 1);
    db.put(key('b'), entry, 2);
    db.get(key('a'), 3);
    db.put(key('c'), entry, 4);
    expect(db.get(key('b'))).toBeNull();
    expect(db.get(key('a'))).toBe(entry);
    expect(db.get(key('c'))).toBe(entry);
  });

  it('存取、统计与清空；键或内容不合格时拒收', async () => {
    const cache = startAnalysisCache(await directory());
    OPEN.push({ close: () => cache.dispose() });
    expect(cache.request('get', { key: key('a') })).toEqual({ data: null });
    expect(cache.request('put', { key: key('a'), data: 'x' })).toEqual({ success: true });
    expect(cache.request('get', { key: key('a') })).toEqual({ data: 'x' });
    expect(cache.request('stats', {})).toEqual({ count: 1, bytes: 65 });
    expect(() => cache.request('get', { key: 'a' })).toThrow('缓存键无效');
    expect(() => cache.request('put', { key: key('b'), data: '' })).toThrow('结果无效');
    expect(() => cache.request('put', { key: key('b'), data: 1 })).toThrow('结果无效');
    expect(cache.request('clear', {})).toEqual({ success: true });
    expect(cache.request('get', { key: key('a') })).toEqual({ data: null });
  });

  it('Apple 读数共享占用统计，重启仍在，切换账号只清该平台并拒绝过期写入', async () => {
    const root = await directory();
    const first = startAnalysisCache(root);
    const old = first.appleDynamics.key(key('c'));
    first.request('put', { key: old, data: 'a' });
    first.request('put', { key: key('f'), data: 'b' });
    expect(first.request('stats', {})).toMatchObject({ count: 2 });
    first.dispose();
    const next = startAnalysisCache(root);
    OPEN.push({ close: () => next.dispose() });
    const current = next.appleDynamics.key(key('c'));
    expect(next.appleDynamics.get(current)).toBe('a');
    expect(() => next.request('put', { key: old, data: 'c' })).toThrow('缓存键无效');
    next.appleDynamics.clear();
    expect(next.request('stats', {})).toMatchObject({ count: 1 });
    expect(() => next.request('put', { key: current, data: 'd' })).toThrow('缓存键无效');
    const fresh = next.appleDynamics.key(key('c'));
    expect(next.request('get', { key: fresh })).toEqual({ data: null });
    expect(next.request('get', { key: key('f') })).toEqual({ data: 'b' });
    next.request('put', { key: fresh, data: 'e' });
    next.request('clear', {});
    expect(next.appleDynamics.get(fresh)).toBeNull();
  });

  it('查询出错时抛出，不答「没存过」', async () => {
    const store = openAnalysisStore(join(await directory(), 'analysis.sqlite'));
    store.put(key('a'), 'x');
    store.close();
    expect(() => store.get(key('a'))).toThrow();
    expect(() => store.stats()).toThrow();
  });
});
