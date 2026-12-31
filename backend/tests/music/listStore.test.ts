import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openListStore, type ListStore } from '../../music/listStore.ts';
import type { MusicListKind, MusicListResult } from '../../../src/server/musicProtocol.ts';
import { musicAlbum, musicPlaylist, musicTrack } from '../../../tests/fixtures/music.ts';

const OPEN: ListStore[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  for (const store of OPEN.splice(0)) store.close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function open() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'theme-lists-')));
  DIRECTORIES.push(directory);
  const store = openListStore(join(directory, 'lists.sqlite'));
  OPEN.push(store);
  return store;
}

const DAY = 24 * 60 * 60 * 1000;
const ref = { platform: 'wy', id: '9' } as const;
const request = (kind: MusicListKind, cursor: string | null) => ({ kind, ref, cursor });
const page = (
  ids: string[],
  nextCursor: string | null,
  total: number | null,
  owner: MusicListResult['owner'] = musicPlaylist('9'),
): MusicListResult => ({
  owner,
  items: ids.map((id) => musicTrack(id)),
  nextCursor,
  total,
  discardedCount: 0,
});
const ids = (result: MusicListResult | undefined) => result?.items.map((track) => track.ref.id);

describe('在线列表的存档', () => {
  it('歌单第一页没变时续页答存档；第一页多了一首时丢掉后面各页', async () => {
    const store = await open();
    store.put(request('playlist', null), page(['1', '2'], '2', 3));
    store.put(request('playlist', '2'), page(['3'], null, 3));
    expect(store.page(request('playlist', null))).toBeUndefined();
    store.put(request('playlist', null), page(['1', '2'], '2', 3));
    expect(ids(store.page(request('playlist', '2')))).toEqual(['3']);
    store.put(request('playlist', null), page(['0', '1'], '2', 4));
    expect(store.page(request('playlist', '2'))).toBeUndefined();
    expect(store.saved('playlist', ref)?.map(ids)).toEqual([['0', '1']]);
  });

  it('歌单带 revision 时只认它：总数与曲目变了而 revision 没变仍留着续页，revision 变了就丢掉', async () => {
    const store = await open();
    const owner = (revision: string) => musicPlaylist('9', { revision });
    store.put(request('playlist', null), page(['1', '2'], '2', 3, owner('a')));
    store.put(request('playlist', '2'), page(['3'], null, 3, owner('a')));
    store.put(request('playlist', null), page(['9', '2'], '2', 7, owner('a')));
    expect(ids(store.page(request('playlist', '2')))).toEqual(['3']);
    store.put(request('playlist', null), page(['9', '2'], '2', 7, owner('b')));
    expect(store.page(request('playlist', '2'))).toBeUndefined();
  });

  it('存档的歌单没有 revision 而这一次有时，按不一致处理', async () => {
    const store = await open();
    store.put(request('playlist', null), page(['1', '2'], '2', 3));
    store.put(request('playlist', '2'), page(['3'], null, 3));
    store.put(
      request('playlist', null),
      page(['1', '2'], '2', 3, musicPlaylist('9', { revision: 'a' })),
    );
    expect(store.page(request('playlist', '2'))).toBeUndefined();
  });

  it('专辑一周内第一页也答存档，过了一周照常问来源包', async () => {
    const store = await open();
    const album = page(['1'], null, 1, musicAlbum('9'));
    store.put(request('album', null), album, 0);
    expect(ids(store.page(request('album', null), 7 * DAY - 1))).toEqual(['1']);
    expect(store.page(request('album', null), 7 * DAY)).toBeUndefined();
  });

  it('续页只接在存着的前一页后面；每日推荐不存', async () => {
    const store = await open();
    store.put(request('playlist', '2'), page(['3'], null, 3));
    expect(store.saved('playlist', ref)).toBeNull();
    store.put(request('daily', null), page(['1'], null, 1));
    expect(store.saved('daily', ref)).toBeNull();
  });

  it('只删掉给出的那一张', async () => {
    const store = await open();
    store.put(request('playlist', null), page(['1'], null, 1));
    store.forget('playlist', { platform: 'wy', id: '8' });
    expect(store.saved('playlist', ref)).not.toBeNull();
    store.forget('playlist', ref);
    expect(store.saved('playlist', ref)).toBeNull();
  });

  it('按平台删掉、清空后都没有存档', async () => {
    const store = await open();
    store.put(request('playlist', null), page(['1'], null, 1));
    store.remove(['tx']);
    expect(store.saved('playlist', ref)).not.toBeNull();
    store.remove(['wy']);
    expect(store.saved('playlist', ref)).toBeNull();
    store.put(request('playlist', null), page(['1'], null, 1));
    expect(store.stats().count).toBe(1);
    store.clear();
    expect(store.stats()).toEqual({ count: 0, bytes: 0 });
  });
});
