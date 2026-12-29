import { mkdtemp, open as openFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openCoverStore, type CoverStore } from '../../covers/coverStore.ts';

const OPEN: CoverStore[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  for (const store of OPEN.splice(0)) store.close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function file() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'theme-covers-')));
  DIRECTORIES.push(directory);
  return join(directory, 'covers.sqlite');
}

function open(path: string, limitBytes?: number) {
  const store = openCoverStore(path, limitBytes);
  OPEN.push(store);
  return store;
}

const key = (name: string) => `fb2k://artwork/?path=${name}&type=front&maxSize=384`;
const bytes = (size: number, fill = 1) => new Uint8Array(size).fill(fill);

describe('封面缩略图库', () => {
  it('关掉再打开图与读钥都还在；没存的键不在查询结果里', async () => {
    const path = await file();
    const first = openCoverStore(path);
    first.put(key('a'), '"e1"', 'image/jpeg', bytes(10, 7));
    const read = first.read;
    first.close();
    const second = open(path);
    expect(second.read).toBe(read);
    const hits = second.lookup([key('a'), key('b')]);
    expect(hits).toEqual([{ key: key('a'), id: expect.any(Number), etag: '"e1"' }]);
    expect(second.image(hits[0]!.id)).toEqual({ type: 'image/jpeg', data: bytes(10, 7) });
  });

  it('存读钥的数据页损坏时改用内存库，本次照常存取，原文件不动', async () => {
    const path = await file();
    openCoverStore(path).close();
    const db = new DatabaseSync(path);
    const root = db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'meta'").get();
    const size = Number(db.prepare('PRAGMA page_size').get()?.page_size);
    db.close();
    const handle = await openFile(path, 'r+');
    await handle.write(Buffer.alloc(size, 0xab), 0, size, (Number(root?.rootpage) - 1) * size);
    await handle.close();
    const before = await readFile(path);

    const store = open(path);
    expect(store.read).toMatch(/^[0-9a-f]{32}$/);
    store.put(key('a'), '"e1"', 'image/jpeg', bytes(10));
    expect(store.lookup([key('a')])).toHaveLength(1);
    expect((await readFile(path)).equals(before)).toBe(true);
  });

  it('同一个键再写换新编号，旧编号读不到', async () => {
    const store = open(await file());
    store.put(key('a'), '"old"', 'image/jpeg', bytes(4, 1));
    const [old] = store.lookup([key('a')]);
    store.put(key('a'), '"new"', 'image/png', bytes(4, 2));
    const [next] = store.lookup([key('a')]);
    expect(next!.id).not.toBe(old!.id);
    expect(next!.etag).toBe('"new"');
    expect(store.image(old!.id)).toBeUndefined();
    expect(store.image(next!.id)).toEqual({ type: 'image/png', data: bytes(4, 2) });
  });

  it('超出总量上限时淘汰最久没用到的，查询算作用到', async () => {
    const store = open(await file(), 30);
    store.put(key('a'), '"a"', 'image/jpeg', bytes(10), 1);
    store.put(key('b'), '"b"', 'image/jpeg', bytes(10), 2);
    store.lookup([key('a')], 3);
    store.put(key('c'), '"c"', 'image/jpeg', bytes(15), 4);
    expect(store.lookup([key('a'), key('b'), key('c')]).map((hit) => hit.key)).toEqual([
      key('a'),
      key('c'),
    ]);
  });

  it('删掉的键查不到', async () => {
    const store = open(await file());
    store.put(key('a'), '"a"', 'image/jpeg', bytes(3));
    store.drop(key('a'));
    expect(store.lookup([key('a')])).toEqual([]);
  });

  it('清空后统计为零、旧编号读不到；再存同一张换新编号，浏览器缓存的旧地址不会错图', async () => {
    const store = open(await file());
    store.put(key('a'), '"a"', 'image/jpeg', bytes(3));
    store.put(key('b'), '"b"', 'image/jpeg', bytes(5));
    expect(store.stats()).toEqual({ count: 2, bytes: 8 });
    const [old] = store.lookup([key('a')]);
    store.clear();
    expect(store.stats()).toEqual({ count: 0, bytes: 0 });
    expect(store.image(old!.id)).toBeUndefined();
    store.put(key('a'), '"a"', 'image/jpeg', bytes(3));
    const [next] = store.lookup([key('a')]);
    expect(next!.id).toBeGreaterThan(old!.id);
  });
});
