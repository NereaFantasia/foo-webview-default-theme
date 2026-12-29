import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ListenHistoryWriteError, startListenHistory } from '../../history/listenHistory.ts';
import {
  readListenCount,
  readListenRecent,
  readListenStats,
  type ListenEntry,
} from '../../../src/server/listenHistoryProtocol.ts';

const DIRECTORIES: string[] = [];
const CLOSE: (() => void)[] = [];

afterEach(async () => {
  for (const close of CLOSE.splice(0)) close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function start(directory?: string, limit?: number) {
  const state =
    directory ?? (await realpath(await mkdtemp(join(tmpdir(), 'theme-listen-history-'))));
  if (!directory) DIRECTORIES.push(state);
  const history = startListenHistory(state, limit);
  CLOSE.push(() => history.dispose());
  return { history, state };
}

const ONLINE: ListenEntry = {
  at: 2000,
  track: { kind: 'online', ref: { platform: 'wy', id: '186016' } },
  title: '晴天',
  artists: ['周杰伦'],
  album: '叶惠美',
  duration: 269,
  source: { kind: 'onlineAlbum', subject: 'wy:album:18905', name: '叶惠美' },
};
const LOCAL: ListenEntry = {
  at: 1000,
  track: { kind: 'local', path: 'file-relative://music\\A.flac', subsong: 2 },
  title: 'A',
  artists: ['X', 'Y'],
  album: 'Album',
  duration: 180.5,
  source: null,
};

describe('收听记录请求', () => {
  it('在线与本地的记录都存得下、原样读回，新的在前；只取在线时略去本地', async () => {
    const { history } = await start();
    expect(history.request('add', LOCAL)).toEqual({ success: true });
    history.request('add', ONLINE);
    expect(readListenRecent(history.request('recent', { limit: 10 }))).toEqual([ONLINE, LOCAL]);
    expect(readListenRecent(history.request('recent', { limit: 10, online: true }))).toEqual([
      ONLINE,
    ]);
    expect(readListenRecent(history.request('recent', { limit: 1 }))).toEqual([ONLINE]);
  });

  it('按平台与 ID 数一首在线曲目放过几次，没放过的是 0；引用无效时拒收', async () => {
    const { history } = await start();
    history.request('add', ONLINE);
    history.request('add', { ...ONLINE, at: 3000 });
    history.request('add', LOCAL);
    const count = (ref: unknown) => readListenCount(history.request('count', { ref }));
    expect(count({ platform: 'wy', id: '186016' })).toBe(2);
    expect(count({ platform: 'tx', id: '186016' })).toBe(0);
    expect(() => count({ platform: 'xx', id: '1' })).toThrow();
  });

  it('记录是用户数据：重启后台后仍在', async () => {
    const { history, state } = await start();
    history.request('add', ONLINE);
    history.dispose();
    CLOSE.splice(0);
    const restarted = await start(state);
    expect(readListenRecent(restarted.history.request('recent', { limit: 10 }))).toEqual([ONLINE]);
  });

  it('记录不完整或条数无效时拒收', async () => {
    const { history } = await start();
    expect(() => history.request('add', { ...ONLINE, at: 0 })).toThrow();
    expect(() =>
      history.request('add', { ...ONLINE, track: { kind: 'online', ref: { id: '1' } } }),
    ).toThrow();
    expect(() =>
      history.request('add', { ...LOCAL, track: { kind: 'local', path: '' } }),
    ).toThrow();
    expect(() => history.request('recent', { limit: 0 })).toThrow();
    expect(readListenRecent(history.request('recent', { limit: 10 }))).toEqual([]);
  });
});

describe('收听记录的上限、占用与清除', () => {
  it('超过上限时删最早的', async () => {
    const { history } = await start(undefined, 2);
    for (const at of [3000, 1000, 2000]) history.request('add', { ...ONLINE, at });
    const left = readListenRecent(history.request('recent', { limit: 10 }));
    expect(left?.map((entry) => entry.at)).toEqual([3000, 2000]);
  });

  it('占用随记录增减，清除后为空且之后照常记', async () => {
    const { history } = await start();
    expect(readListenStats(history.request('stats', {}))).toEqual({
      count: 0,
      bytes: 0,
      saved: true,
    });
    history.request('add', ONLINE);
    history.request('add', LOCAL);
    const stats = readListenStats(history.request('stats', {}));
    expect(stats?.count).toBe(2);
    expect(stats?.bytes).toBeGreaterThan(0);
    expect(history.request('clear', {})).toEqual({ success: true });
    expect(readListenStats(history.request('stats', {}))?.count).toBe(0);
    history.request('add', ONLINE);
    expect(readListenRecent(history.request('recent', { limit: 10 }))).toEqual([ONLINE]);
  });

  it('文件内容不是数据库时改用内存库，占用里报没有落盘', async () => {
    const state = await realpath(await mkdtemp(join(tmpdir(), 'theme-listen-history-')));
    DIRECTORIES.push(state);
    await writeFile(join(state, 'listen-history.v1.sqlite'), 'not a database '.repeat(200));
    const { history } = await start(state);
    history.request('add', ONLINE);
    expect(readListenStats(history.request('stats', {}))).toMatchObject({ count: 1, saved: false });
  });

  it('文件只读时写入以写库失败抛出，与记录无效区分开', async () => {
    const { history, state } = await start();
    history.dispose();
    CLOSE.splice(0);
    const file = join(state, 'listen-history.v1.sqlite');
    await chmod(file, 0o444);
    try {
      const readonly = await start(state);
      expect(() => readonly.history.request('add', ONLINE)).toThrow(ListenHistoryWriteError);
      expect(() => readonly.history.request('add', { ...ONLINE, at: 0 })).not.toThrow(
        ListenHistoryWriteError,
      );
    } finally {
      for (const close of CLOSE.splice(0)) close();
      await chmod(file, 0o666);
    }
  });
});
