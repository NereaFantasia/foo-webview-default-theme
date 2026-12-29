import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCoverStore } from '../covers/coverStore.ts';
import { openListenHistory } from '../history/listenHistory.ts';
import { openLyricsStore } from '../lyrics/lyricsStore.ts';
import { openTrackStore } from '../music/trackStore.ts';
import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';

const OPEN: { close(): void }[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  for (const store of OPEN.splice(0)) store.close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

describe('存储的数据库文件', () => {
  it.each([
    ['封面缩略图', openCoverStore],
    ['收听记录', openListenHistory],
    ['歌词', openLyricsStore],
    ['曲目信息', openTrackStore],
  ] as const)('%s：文件内容不是数据库时照常打开，原文件不动', async (_, open) => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'theme-store-')));
    DIRECTORIES.push(directory);
    const path = join(directory, 'store.sqlite');
    const garbage = Buffer.from('not a database '.repeat(200));
    await writeFile(path, garbage);
    OPEN.push(open(path));
    expect(await readFile(path)).toEqual(garbage);
  });
});

describe('按体积淘汰的表', () => {
  function open(limit: number) {
    const db = openStoreDatabase(
      ':memory:',
      'CREATE TABLE items (key TEXT PRIMARY KEY, data TEXT NOT NULL, used INTEGER NOT NULL)',
    );
    OPEN.push(db);
    const table = sizedTable(db, {
      table: 'items',
      key: 'key',
      size: 'LENGTH(data)',
      order: 'used DESC, key',
      limit,
    });
    const insert = db.prepare('INSERT OR REPLACE INTO items (key, data, used) VALUES (?, ?, ?)');
    const put = (key: string, bytes: number, used: number) => {
      insert.run(key, 'x'.repeat(bytes), used);
      table.trim([key]);
    };
    const keys = () =>
      db
        .prepare('SELECT key FROM items ORDER BY key')
        .all()
        .map((row) => String(row.key));
    return { db, table, put, keys };
  }

  it('写入后留到上限以内，最久没用到的先删', () => {
    const { table, put, keys } = open(250);
    put('a', 100, 1);
    put('b', 100, 2);
    put('c', 100, 3);
    expect(keys()).toEqual(['b', 'c']);
    expect(table.stats()).toEqual({ count: 2, bytes: 200 });
  });

  it('反复覆盖同一行不误删别的行；淘汰所在的事务回滚后，下一次写入照样淘汰', () => {
    const { db, put, keys } = open(250);
    put('a', 100, 1);
    for (let used = 2; used < 10; used += 1) put('b', 100, used);
    expect(keys()).toEqual(['a', 'b']);
    db.exec('BEGIN');
    put('c', 100, 10);
    db.exec('ROLLBACK');
    expect(keys()).toEqual(['a', 'b']);
    put('d', 100, 11);
    expect(keys()).toEqual(['b', 'd']);
  });

  it('改上限立即删到新上限以内；清空后统计为零', () => {
    const { table, put, keys } = open(1000);
    put('a', 100, 1);
    put('b', 100, 2);
    put('c', 100, 3);
    table.setLimit(150);
    expect(keys()).toEqual(['c']);
    table.clear();
    expect(table.stats()).toEqual({ count: 0, bytes: 0 });
  });
});
