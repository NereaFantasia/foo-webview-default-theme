import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openAlbumLookups, startAlbumLookups } from '../../library/albumLookups.ts';
import { ALBUM_LOOKUPS_PAGE } from '../../../src/server/albumLookupsProtocol.ts';

const CLOSING: (() => void)[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  for (const close of CLOSING.splice(0)) close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function directory() {
  const created = await realpath(await mkdtemp(join(tmpdir(), 'theme-lookups-')));
  DIRECTORIES.push(created);
  return created;
}

describe('专辑查找记录', () => {
  it('文件不存在时新建；重开后仍在；data 为 null 的删掉', async () => {
    const path = join(await directory(), 'lookups.sqlite');
    const first = openAlbumLookups(path);
    expect(first.page('')).toEqual({ rows: [], next: null });
    first.put([
      { key: 'a', data: '1' },
      { key: 'b', data: '2' },
    ]);
    first.close();
    const second = openAlbumLookups(path);
    CLOSING.push(() => second.close());
    second.put([
      { key: 'a', data: null },
      { key: 'b', data: '3' },
    ]);
    expect(second.page('')).toEqual({ rows: [{ key: 'b', data: '3' }], next: null });
  });

  it('分页读完全部行', async () => {
    const store = openAlbumLookups(join(await directory(), 'lookups.sqlite'));
    CLOSING.push(() => store.close());
    const keys = Array.from({ length: ALBUM_LOOKUPS_PAGE + 1 }, (_, at) =>
      String(at).padStart(6, '0'),
    );
    store.put(keys.map((key) => ({ key, data: key })));
    const page = store.page('');
    expect(page.rows).toHaveLength(ALBUM_LOOKUPS_PAGE);
    expect(store.page(page.next ?? '')).toEqual({
      rows: [{ key: keys.at(-1), data: keys.at(-1) }],
      next: null,
    });
  });

  it('文件不是数据库时照常可用，原文件不动', async () => {
    const path = join(await directory(), 'lookups.sqlite');
    await writeFile(path, '不是数据库');
    const store = openAlbumLookups(path);
    CLOSING.push(() => store.close());
    store.put([{ key: 'a', data: '1' }]);
    expect(store.page('').rows).toHaveLength(1);
    expect(await readFile(path, 'utf8')).toBe('不是数据库');
  });

  it('超过总量上限时先删最久没写过的', async () => {
    const store = openAlbumLookups(join(await directory(), 'lookups.sqlite'), 100);
    CLOSING.push(() => store.close());
    store.put([{ key: 'old', data: 'x'.repeat(60) }], 1);
    store.put([{ key: 'new', data: 'x'.repeat(60) }], 2);
    expect(store.page('').rows.map(({ key }) => key)).toEqual(['new']);
  });

  it('请求的格式不对时拒绝，不写入', async () => {
    const lookups = startAlbumLookups(await directory());
    CLOSING.push(() => lookups.dispose());
    expect(() => lookups.request('put', { rows: [{ key: 'a', data: 1 }] })).toThrow();
    expect(() => lookups.request('put', { rows: 'a' })).toThrow();
    expect(() => lookups.request('page', {})).toThrow();
    lookups.request('put', { rows: [{ key: 'a', data: '1' }] });
    expect(lookups.request('stats', {})).toEqual({ count: 1, bytes: 2 });
    lookups.request('clear', {});
    expect(lookups.request('page', { after: '' })).toEqual({ rows: [], next: null });
  });
});
