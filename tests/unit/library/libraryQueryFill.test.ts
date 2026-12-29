import { describe, expect, it, vi } from 'vitest';
import { installFakeQueue, queueTracks } from '../../fixtures/fakeQueue.ts';
import {
  createQueryAutoplaylist,
  playByQuery,
  sendQueryToNew,
  shuffledSample,
  type QueryFill,
  type QueryFillMirror,
} from '../../../src/library/libraryQueryFill.ts';
import { LIBRARY_VIEW_PLAYLIST, PLAY_LIMIT } from '../../../src/playback/libraryView.ts';
import { hostFailure, libraryLists, numberParam } from '../../fixtures/hostAnswers.ts';
import { playlistRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const VIEW = playlistRow(3, LIBRARY_VIEW_PLAYLIST, { trackCount: 12 });
const FILL: QueryFill = { query: 'genre IS "Jazz"', sort: '%title%', descending: false };
const NEW_GUID = '{00000000-0000-0000-0000-000000000001}';

const handle = (name: string) => `E:\\${name}`;
const many = (count: number) => Array.from({ length: count }, (_, at) => handle(`t${at}`));

/**
 * 专用列表在第 3 位。宿主建表时按库序给出 `library` 里的 handle（查询与排序由断言核对）；加入列表的 handle 记成
 * 专用列表的内容，`getTracks` 照它答
 */
function hostWith(library: readonly string[] = ['a', 'b', 'c'].map(handle)) {
  const host = installFakeHost();
  let content: string[] = [];
  const lists = libraryLists(
    () => library,
    (handles) => {
      content = [...content, ...handles];
    },
  );
  host.answerAll({ library: lists.answers });
  host.answer('playlist.getAll', { success: true, playlists: [VIEW], count: 1 });
  host.answer('playlist.clear', () => {
    content = [];
    return {
      success: true,
      playlist: 3,
      playlistGuid: VIEW.guid,
      clearedCount: 0,
      remainingCount: 0,
    };
  });
  host.answer('playlist.getTracks', (params) => {
    const start = numberParam(params, 'start') ?? 0;
    const count = numberParam(params, 'count') ?? 0;
    const tracks = content
      .slice(start, start + count)
      .map((item, at) => ({ index: start + at, handle: item }));
    return {
      success: true,
      playlist: 3,
      start,
      count: tracks.length,
      total: content.length,
      tracks,
    };
  });
  return { host, content: () => content, held: lists.held };
}

const methods = (host: ReturnType<typeof installFakeHost>) =>
  host.calls.map((call) => call.method).filter((method) => method !== 'playlist.getTracks');

describe('按查询起播：宿主建表，整份换进专用列表', () => {
  it('按页面的查询与排序建表，核对那一行、清空、加入、起播，用完释放；路径不经过页面', async () => {
    const { host, content, held } = hostWith();
    expect(await playByQuery(host.fb, FILL, { row: 1, handle: handle('b') })).toBe(true);
    expect(methods(host)).toEqual([
      'library.createList',
      'library.getListTracks',
      'playlist.getAll',
      'playlist.clear',
      'library.addListToPlaylist',
      'queue.getCount',
      'playlist.playTrack',
      'library.releaseList',
    ]);
    expect(host.callsTo('library.createList')).toEqual([{ query: FILL.query, sort: FILL.sort }]);
    expect(host.callsTo('library.getListTracks')[0]).toMatchObject({ offset: 1, limit: 1 });
    expect(host.callsTo('library.addListToPlaylist')).toEqual([
      { listId: expect.any(String), playlistGuid: VIEW.guid },
    ]);
    expect(content()).toEqual(['a', 'b', 'c'].map(handle));
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: VIEW.guid, index: 1 }]);
    expect(held()).toEqual([]);
  });

  it('有手动队列时起播保留队列', async () => {
    const { host } = hostWith();
    const queue = installFakeQueue(host, queueTracks('queued'));
    expect(await playByQuery(host.fb, FILL, { row: 1, handle: handle('b') })).toBe(true);
    expect(queue.titles()).toEqual(['queued']);
    expect(host.callsTo('queue.insertNext')).toEqual([
      { items: [{ playlist: 3, item: 1 }], position: 0 },
    ]);
  });

  it('降序：按倒序的位置加入再对行', async () => {
    const { host, content } = hostWith();
    const descending = { ...FILL, descending: true };
    expect(await playByQuery(host.fb, descending, { row: 0, handle: handle('c') })).toBe(true);
    expect(host.callsTo('library.addListToPlaylist')[0]).toMatchObject({ indices: [2, 1, 0] });
    expect(content()).toEqual(['c', 'b', 'a'].map(handle));
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: VIEW.guid, index: 0 }]);
  });

  it('那一行对不上时读整份按 handle 找；库里已经没有它就不播，列表照样释放', async () => {
    const { host } = hostWith(many(500));
    expect(await playByQuery(host.fb, FILL, { row: 10, handle: handle('t480') })).toBe(true);
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: VIEW.guid, index: 480 }]);

    const gone = hostWith(many(5));
    expect(await playByQuery(gone.host.fb, FILL, { row: 1, handle: handle('missing') })).toBe(
      false,
    );
    expect(gone.host.callsTo('playlist.clear')).toEqual([]);
    expect(gone.held()).toEqual([]);
  });

  it(`超过 ${PLAY_LIMIT} 首时整份加入，从点中的那一首起播`, async () => {
    const total = PLAY_LIMIT + 2000;
    const { host, content } = hostWith(many(total));
    expect(await playByQuery(host.fb, FILL, { row: 6000, handle: handle('t6000') })).toBe(true);
    expect(content()).toHaveLength(total);
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: VIEW.guid, index: 6000 }]);
  });

  it('随机：建表不排序，全部位置打乱后整份加入，从第一首起', async () => {
    const total = PLAY_LIMIT + 500;
    const { host, content } = hostWith(many(total));
    expect(await playByQuery(host.fb, FILL, 'shuffle')).toBe(true);
    expect(host.callsTo('library.createList')).toEqual([{ query: FILL.query, sort: '' }]);
    expect(content()).toHaveLength(total);
    expect(new Set(content()).size).toBe(total);
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: VIEW.guid, index: 0 }]);
    expect(host.callsTo('playlist.shuffle')).toEqual([]);
  });

  it('打乱是均匀的：三首的六种排列出现的次数相近', () => {
    const counts = new Map<string, number>();
    const rounds = 6000;
    for (let round = 0; round < rounds; round++) {
      const key = shuffledSample([0, 1, 2], 3).join('');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(6);
    for (const count of counts.values()) {
      expect(count).toBeGreaterThan(rounds / 6 - 150);
      expect(count).toBeLessThan(rounds / 6 + 150);
    }
  });

  it('任一步失败即停，不起播：建表失败、加进去的条数对不上；建成的列表都释放', async () => {
    const failed = hostWith();
    failed.host.answer('library.createList', hostFailure('LIBRARY_DISABLED'));
    expect(await playByQuery(failed.host.fb, FILL, { row: 0, handle: handle('a') })).toBe(false);
    expect(failed.host.callsTo('playlist.clear')).toEqual([]);

    const short = hostWith();
    short.host.answer('library.addListToPlaylist', { success: true, added: 2 });
    expect(await playByQuery(short.host.fb, FILL, { row: 0, handle: handle('a') })).toBe(false);
    expect(short.host.callsTo('playlist.playTrack')).toEqual([]);
    expect(short.held()).toEqual([]);
  });

  it('等宿主答复期间取消，不继续起播，列表照样释放', async () => {
    const { host, held } = hostWith();
    let active = true;
    const waiting = host.hold('queue.getCount');
    const pending = playByQuery(host.fb, FILL, { row: 1, handle: handle('b') }, () => active);
    await vi.waitFor(() => expect(waiting.pending).toHaveLength(1));
    active = false;
    waiting.release();
    expect(await pending).toBe(false);
    expect(host.callsTo('playlist.playTrack')).toEqual([]);
    expect(held()).toEqual([]);
  });

  it('建表的应答晚于取消：不清空、不起播，晚到的列表随即释放', async () => {
    const { host, held } = hostWith();
    let active = true;
    const creating = host.hold('library.createList');
    const pending = playByQuery(host.fb, FILL, { row: 1, handle: handle('b') }, () => active);
    await vi.waitFor(() => expect(creating.pending).toHaveLength(1));
    active = false;
    creating.release();
    expect(await pending).toBe(false);
    expect(host.callsTo('playlist.clear')).toEqual([]);
    expect(host.callsTo('library.releaseList')).toHaveLength(1);
    expect(held()).toEqual([]);
  });
});

describe('按查询发送与建自动列表', () => {
  it(`发送到新列表：新建之后整份加进去，超过 ${PLAY_LIMIT} 首也不截`, async () => {
    const { host, content, held } = hostWith(many(PLAY_LIMIT + 10));
    expect(await sendQueryToNew(host.fb, '歌曲', FILL)).toBe(true);
    expect(host.callsTo('playlist.create')).toEqual([{ name: '歌曲' }]);
    expect(host.callsTo('library.addListToPlaylist')[0]).toMatchObject({ playlistGuid: NEW_GUID });
    expect(content()).toHaveLength(PLAY_LIMIT + 10);
    expect(host.callsTo('library.addToPlaylist')).toEqual([]);
    expect(held()).toEqual([]);
  });

  it('建自动列表：带查询与排序，建成后切为活动列表', async () => {
    const { host } = hostWith();
    host.answer('playlist.createAutoplaylist', {
      success: true,
      index: 5,
      playlist: 5,
      guid: '{5}',
      name: '歌曲',
      query: FILL.query,
    });
    expect(await createQueryAutoplaylist(host.fb, '歌曲', FILL)).toBe(true);
    expect(host.callsTo('playlist.createAutoplaylist')).toEqual([
      { name: '歌曲', query: FILL.query, sort: FILL.sort, keepSorted: false },
    ]);
    expect(host.callsTo('playlist.setActive')).toEqual([{ playlistGuid: '{5}' }]);
  });
});

describe('表格按 handle 重排的次序', () => {
  it('分组页：读回列表的 handle 交给 arrange，按它给的次序加入；换不全时用列表次序', async () => {
    const swapped = hostWith();
    const arrange = (handles: readonly string[]) => [...handles].reverse();
    const fill = { ...FILL, arrange };
    expect(await playByQuery(swapped.host.fb, fill, { row: 0, handle: handle('c') })).toBe(true);
    expect(swapped.content()).toEqual(['c', 'b', 'a'].map(handle));

    const partial = hostWith();
    const unsure = { ...FILL, descending: true, arrange: () => [handle('a')] };
    expect(await playByQuery(partial.host.fb, unsure, { row: 0, handle: handle('a') })).toBe(true);
    expect(partial.content()).toEqual(['a', 'b', 'c'].map(handle));
  });
});

describe('无过滤的整库请求按镜像的次序', () => {
  const ALL_FILL: QueryFill = { query: 'ALL', sort: '%title%', descending: false };
  const mirrorOf = (handles: readonly string[] | null) => ({
    order: vi.fn<QueryFillMirror['order']>(() =>
      Promise.resolve(handles && { handles: [...handles], paths: [], subsongs: [] }),
    ),
  });
  const library = ['x', 'y', 'z'].map(handle);

  it('镜像只给 handle；宿主建库序的列表，按镜像次序换算位置；降序整份反过来', async () => {
    const { host, content } = hostWith(library);
    const mirror = mirrorOf(['z', 'x', 'y'].map(handle));
    const descending = { ...ALL_FILL, descending: true };
    const start = { row: 0, handle: handle('y') };
    expect(await playByQuery(host.fb, descending, start, () => true, mirror)).toBe(true);
    expect(mirror.order).toHaveBeenCalledWith('%title%', false);
    expect(host.callsTo('library.createList')).toEqual([{ query: 'ALL', sort: '' }]);
    expect(content()).toEqual(['y', 'x', 'z'].map(handle));
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: VIEW.guid, index: 0 }]);
  });

  it('发送到新列表同样用镜像的次序', async () => {
    const { host, content } = hostWith(library);
    const mirror = mirrorOf(['y', 'z', 'x'].map(handle));
    expect(await sendQueryToNew(host.fb, '新列表', ALL_FILL, () => true, mirror)).toBe(true);
    expect(content()).toEqual(['y', 'z', 'x'].map(handle));
  });

  it('镜像里有一首宿主列表里没有：不播', async () => {
    const { host, held } = hostWith(library);
    const mirror = mirrorOf([handle('x'), handle('gone')]);
    const start = { row: 0, handle: handle('x') };
    expect(await playByQuery(host.fb, ALL_FILL, start, () => true, mirror)).toBe(false);
    expect(host.callsTo('playlist.clear')).toEqual([]);
    expect(held()).toEqual([]);
  });

  it('镜像读不到就按宿主排序建表；带条件的请求不问镜像', async () => {
    const { host } = hostWith();
    const mirror = mirrorOf(null);
    const start = { row: 0, handle: handle('a') };
    expect(await playByQuery(host.fb, ALL_FILL, start, () => true, mirror)).toBe(true);
    expect(host.callsTo('library.createList')).toEqual([{ query: 'ALL', sort: '%title%' }]);
    await playByQuery(host.fb, FILL, start, () => true, mirror);
    expect(mirror.order).toHaveBeenCalledTimes(1);
  });
});
