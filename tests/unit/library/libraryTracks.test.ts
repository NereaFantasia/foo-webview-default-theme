import type { LibraryGetChangesSuccess, LibraryTrack } from 'foo-webview-sdk';
import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  albumKeyOf,
  LIBRARY_COALESCE_MS,
  publishAlbumGroups,
  type AlbumKey,
} from '../../../src/host/libraryContract.ts';
import {
  libraryTracksAtom,
  startLibraryTracks,
  TRACK_PAGE_SIZE,
} from '../../../src/library/libraryTracks.ts';
import type { LibraryMirrorSource } from '../../../src/library/mirror/mirrorSource.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { trackRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';
import { wholeLibrary } from '../../fixtures/wholeLibrary.ts';

afterEach(() => {
  vi.useRealTimers();
});

/** 不足一页的整库：一次答完 */
function tracksAnswer(tracks: readonly LibraryTrack[]) {
  return {
    success: true as const,
    tracks: [...tracks],
    total: tracks.length,
    offset: 0,
    limit: TRACK_PAGE_SIZE,
    hasMore: false,
  };
}

const BLUE = { albumArtist: 'John Coltrane' };
const LIBRARY = [
  trackRow('Blue Train', 'Locomotion', { ...BLUE, discNumber: 1, trackNumber: 3 }),
  trackRow('Blue Train', 'Blue Train', { ...BLUE, discNumber: 1, trackNumber: 1 }),
  trackRow('Blue Train', 'Bonus', { ...BLUE, discNumber: 2, trackNumber: 1 }),
  trackRow('', 'Loose'),
];
const BLUE_KEY = albumKeyOf({ name: 'Blue Train', albumArtist: 'John Coltrane' });

function setup(host: UnitHost = installFakeHost()) {
  const store = createStore();
  let stamps = 0;
  const service = startLibraryTracks(store, () => ++stamps, host.fb);
  onTestFinished(() => service.dispose());
  const titles = () =>
    (store.get(libraryTracksAtom).byAlbum.get(BLUE_KEY) ?? []).map((track) => track.title);
  return { host, store, service, titles, state: () => store.get(libraryTracksAtom) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const changed = { count: 1, handles: [], truncated: false, fromHook: false, timestamp: 1 };

describe('取曲目', () => {
  it('临时读取等待刷新完成，ready 的旧缓存不能提前作为结果', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY.slice(0, 1)));
    expect((await service.read())?.byHandle.size).toBe(1);
    host.answer('library.search', tracksAnswer(LIBRARY));
    host.emit('library:itemsModified', changed);
    const held = host.hold('library.createList');
    let settled = false;
    const reading = service.read().then((result) => {
      settled = true;
      return result;
    });
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    expect(state().status).toBe('ready');
    expect(settled).toBe(false);
    held.release();
    expect((await reading)?.byHandle.size).toBe(4);
    expect(state().generation).toBe(2);
  });

  it('临时读取失败时不返回旧缓存，释放服务会结束尚未完成的读取', async () => {
    const { host, service } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    await service.read();
    host.answer('library.search', hostFailure('OPERATION_FAILED'));
    host.emit('library:itemsModified', changed);
    await expect(service.read()).resolves.toBeNull();
    // 上次读取失败，再要时自动重取
    const held = host.hold('library.createList');
    const reading = service.read();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    service.dispose();
    await expect(reading).resolves.toBeNull();
    held.release();
  });

  it('没人要时不取；要了先订库变更再一次取全，按专辑分好、碟号曲号排好，戳在发请求前拿', async () => {
    const host = installFakeHost();
    const subscribed: number[] = [];
    host.answer('library.search', () => {
      subscribed.push(host.listenerCount('library:itemsModified'));
      return tracksAnswer(LIBRARY);
    });
    const { service, titles, state } = setup(host);
    await flush();
    expect(host.callsTo('library.createList')).toEqual([]);
    expect(state().status).toBe('idle');
    service.want();
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(subscribed).toEqual([1]);
    expect(host.callsTo('library.createList')).toEqual([{ query: 'ALL', sort: '' }]);
    expect(host.callsTo('library.getListTracks')).toEqual([
      { listId: expect.any(String), offset: 0, limit: TRACK_PAGE_SIZE },
    ]);
    expect(host.callsTo('library.releaseList')).toHaveLength(1);
    expect(titles()).toEqual(['Blue Train', 'Locomotion', 'Bonus']);
    expect(state().byAlbum.size).toBe(1);
    expect(state()).toMatchObject({ stamp: 1, generation: 1 });
    // 按 handle 的那张表收整库每一首，没有专辑名的也在
    expect([...state().byHandle.keys()]).toEqual(LIBRARY.map((track) => track.handle));
    expect(state().byHandle.get(LIBRARY[3]?.handle ?? '')?.title).toBe('Loose');
  });

  it('专辑清单换了分组表时按新表重分专辑，不重读整库；按碟拆开的两张各归各的', async () => {
    const host = installFakeHost();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const { service, store, state } = setup(host);
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    const [locomotion, blueTrain, bonus] = LIBRARY;
    const disc = (key: string) => key as AlbumKey;
    publishAlbumGroups(store, {
      byTrack: new Map([
        [locomotion?.handle ?? '', disc('\0Disc 1')],
        [blueTrain?.handle ?? '', disc('\0Disc 1')],
        [bonus?.handle ?? '', disc('\0Disc 2')],
      ]),
      byBuiltin: new Map([[BLUE_KEY, disc('\0Disc 1')]]),
      builtinsByAlbum: new Map(),
    });
    const titlesOf = (key: string) =>
      (state().byAlbum.get(disc(key)) ?? []).map((track) => track.title);
    expect(titlesOf('\0Disc 1')).toEqual(['Blue Train', 'Locomotion']);
    expect(titlesOf('\0Disc 2')).toEqual(['Bonus']);
    expect(state().byAlbum.has(BLUE_KEY)).toBe(false);
    expect(host.callsTo('library.createList')).toHaveLength(1);
  });

  it('库变更按 1 s 合并后重取，重取期间旧的一份留着、状态不退回读取中', async () => {
    const { host, service, titles, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY.slice(0, 1)));
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    vi.useFakeTimers();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const held = host.hold('library.createList');
    host.emit('library:itemsAdded', changed);
    host.emit('library:itemsModified', changed);
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS);
    expect(held.pending).toHaveLength(1);
    expect(state().status).toBe('ready');
    expect(titles()).toEqual(['Locomotion']);
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual(['Blue Train', 'Locomotion', 'Bonus']);
    expect(state().generation).toBe(2);
  });

  it('评分的重取信号：头一次只记下，变了才重取，没变不取', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    service.syncRefetch(3);
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    service.syncRefetch(3);
    await flush();
    expect(host.callsTo('library.createList')).toHaveLength(1);
    service.syncRefetch(4);
    await vi.waitFor(() => expect(state().generation).toBe(2));
    expect(host.callsTo('library.createList')).toHaveLength(2);
  });

  it('读失败留着旧的一份并报失败；晚到的旧应答丢掉', async () => {
    const { host, service, titles, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    host.answer('library.search', hostFailure('OPERATION_FAILED'));
    await service.retry();
    expect(state().status).toBe('failed');
    expect(titles()).toHaveLength(3);
    const held = host.hold('library.createList');
    const first = service.retry();
    const second = service.retry();
    await vi.waitFor(() => expect(held.pending).toHaveLength(2));
    host.answer('library.search', tracksAnswer(LIBRARY.slice(0, 1)));
    held.respond(1);
    host.answer('library.search', tracksAnswer([]));
    held.respond(0);
    await Promise.all([first, second]);
    expect(titles()).toEqual(['Locomotion']);
  });

  it('撤到没人要后库变更只记下过时，重新要时补取一次', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const release = service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    release();
    vi.useFakeTimers();
    host.emit('library:itemsModified', changed);
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS);
    expect(host.callsTo('library.createList')).toHaveLength(1);
    service.want();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.callsTo('library.createList')).toHaveLength(2);
  });

  it('撤到没人要后库没变，重新要时沿用手上的一份，不再取', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const release = service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    release();
    service.want();
    await flush();
    expect(host.callsTo('library.createList')).toHaveLength(1);
    expect(state().generation).toBe(1);
  });

  it('读取进行中撤回又重新要，接着用同一个请求，不重发', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const held = host.hold('library.createList');
    const release = service.want();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    release();
    service.want();
    await flush();
    expect(held.pending).toHaveLength(1);
    held.release();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(host.callsTo('library.createList')).toHaveLength(1);
    expect(state().generation).toBe(1);
  });

  it('读取进行中撤到没人要，应答回来照常收下，下次要时不再取', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const held = host.hold('library.createList');
    const release = service.want();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    release();
    held.release();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    service.want();
    await flush();
    expect(host.callsTo('library.createList')).toHaveLength(1);
  });

  it('读取进行中库变了，重新要时再取一次，旧的应答丢掉', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const held = host.hold('library.createList');
    const release = service.want();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    release();
    host.emit('library:itemsModified', changed);
    service.want();
    await vi.waitFor(() => expect(held.pending).toHaveLength(2));
    host.answer('library.search', tracksAnswer([]));
    held.respond(0);
    host.answer('library.search', tracksAnswer(LIBRARY));
    held.respond(0);
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(state().byHandle.size).toBe(4);
    expect(state().generation).toBe(1);
  });

  it('库变更的合并等待还没到期时重新要，只取一次', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const release = service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    release();
    vi.useFakeTimers();
    host.emit('library:itemsModified', changed);
    service.want();
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS * 2);
    expect(host.callsTo('library.createList')).toHaveLength(2);
  });

  it('连上宿主之前登记两次，库变更的监听只挂一个，释放服务后摘干净', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    service.want();
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    await flush();
    expect(host.listenerCount('library:itemsModified')).toBe(1);
    service.dispose();
    expect(host.listenerCount('library:itemsModified')).toBe(0);
  });

  it('还有人要时撤回一处，库变更照旧重取', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    const release = service.want();
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    release();
    vi.useFakeTimers();
    host.emit('library:itemsModified', changed);
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS);
    expect(host.callsTo('library.createList')).toHaveLength(2);
  });
});

describe('按页取整库', () => {
  const MANY = Array.from({ length: TRACK_PAGE_SIZE + 3 }, (_, index) =>
    trackRow('Many', `Track ${index}`, { albumArtist: 'Artist', trackNumber: index + 1 }),
  );

  it('宿主按 ALL 建一份列表快照，超过一页就按已读的行数接着读，合成一份，读完释放列表', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', wholeLibrary(MANY));
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(host.callsTo('library.createList')).toEqual([{ query: 'ALL', sort: '' }]);
    expect(host.callsTo('library.getListTracks').map((call) => call['offset'])).toEqual([
      0,
      TRACK_PAGE_SIZE,
    ]);
    expect(host.callsTo('library.releaseList')).toHaveLength(1);
    expect(state().byHandle.size).toBe(MANY.length);
  });

  it('翻页途中被新的一次取代，旧的一次不再读后面的页，两份列表都释放', async () => {
    const { host, service, state } = setup();
    host.answer('library.search', wholeLibrary(MANY));
    const held = host.hold('library.getListTracks');
    service.want();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    const second = service.retry();
    await vi.waitFor(() => expect(held.pending).toHaveLength(2));
    // 旧的一次拿到第一页，它已被取代，不该再要第二页
    held.respond(0);
    await flush();
    held.release();
    await second;
    expect(host.callsTo('library.getListTracks')).toHaveLength(3);
    expect(host.callsTo('library.releaseList')).toHaveLength(2);
    expect(state().byHandle.size).toBe(MANY.length);
    expect(state().generation).toBe(1);
  });

  it('中间一页读失败，整份算失败，手上的旧一份留着', async () => {
    const { host, service, titles, state } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    service.want();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    host.answer('library.search', wholeLibrary(MANY));
    const held = host.hold('library.getListTracks');
    const retried = service.retry();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    held.respond(0);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    held.respond(0, hostFailure('OPERATION_FAILED'));
    await retried;
    expect(state().status).toBe('failed');
    expect(titles()).toHaveLength(3);
    expect(state().byHandle.size).toBe(LIBRARY.length);
  });
});

describe('读镜像', () => {
  function withMirror(answer: LibraryTrack[] | null) {
    const host = installFakeHost();
    host.answer('library.search', tracksAnswer(LIBRARY.slice(0, 1)));
    const store = createStore();
    const tracks = vi.fn<LibraryMirrorSource['tracks']>(() =>
      Promise.resolve(answer && { tracks: answer, epoch: 'E1', revision: 1 }),
    );
    const service = startLibraryTracks(store, () => 1, host.fb, { tracks });
    onTestFinished(() => service.dispose());
    return { host, store, service, tracks };
  }

  it('镜像读得到就用镜像的一份，不向宿主翻页', async () => {
    const { host, service, store } = withMirror(LIBRARY);
    expect((await service.read())?.byHandle.size).toBe(LIBRARY.length);
    expect(store.get(libraryTracksAtom).status).toBe('ready');
    expect(host.callsTo('library.createList')).toHaveLength(0);
  });

  it('镜像读不到（没建好、落后、后端没连）就退回宿主翻页', async () => {
    const { host, service, tracks } = withMirror(null);
    expect((await service.read())?.byHandle.size).toBe(1);
    expect(tracks).toHaveBeenCalledTimes(1);
    expect(host.callsTo('library.createList')).toHaveLength(1);
  });

  it('镜像因这一次已被取代而放弃时，不再向宿主要一份', async () => {
    const { host, service, tracks } = withMirror(null);
    tracks.mockImplementationOnce((stale) => {
      void service.retry();
      expect(stale?.()).toBe(true);
      return Promise.resolve(null);
    });
    await service.read();
    expect(host.callsTo('library.createList')).toHaveLength(1);
  });
});

describe('库变更只取增量', () => {
  const LAZY = trackRow('Blue Train', 'Lazy Bird', { ...BLUE, discNumber: 1, trackNumber: 2 });
  const LIVE = { ...LIBRARY[0]!, title: 'Locomotion (Live)' };
  const ROWS = new Map([LAZY, LIVE].map((track) => [track.handle, track]));

  /** 镜像给出纪元 E1、修订号 1 的整份；宿主的增量与按句柄取行照 `answer` 与 `ROWS` 答 */
  function withChanges(answer: Omit<Partial<LibraryGetChangesSuccess>, 'success'>) {
    const host = installFakeHost();
    host.answer('library.getChanges', () => ({
      success: true,
      epoch: 'E1',
      revision: 2,
      resync: false,
      ...answer,
    }));
    host.answer('library.getTracks', (params) => {
      const handles = Array.isArray(params['handles']) ? params['handles'].map(String) : [];
      return {
        success: true,
        tracks: handles.flatMap((handle) => ROWS.get(handle) ?? []),
        missing: handles.filter((handle) => !ROWS.has(handle)),
      };
    });
    const store = createStore();
    const tracks = vi.fn<LibraryMirrorSource['tracks']>(() =>
      Promise.resolve({ tracks: [...LIBRARY], epoch: 'E1', revision: 1 }),
    );
    const service = startLibraryTracks(store, () => 1, host.fb, { tracks });
    onTestFinished(() => service.dispose());
    const titles = () =>
      (store.get(libraryTracksAtom).byAlbum.get(BLUE_KEY) ?? []).map((track) => track.title);
    const changedOnce = async () => {
      host.emit('library:itemsModified', changed);
      return service.read();
    };
    return { host, store, service, tracks, titles, changedOnce };
  }

  it('从镜像给的修订号要增量：改的就地换、移出的去掉、新增的接在末尾，只取变化的行，不整份重读', async () => {
    const env = withChanges({
      resync: false,
      changed: [LIVE.handle, LAZY.handle],
      removed: [LIBRARY[2]!.handle],
    });
    await env.service.read();
    const after = await env.changedOnce();
    expect(env.host.callsTo('library.getChanges')).toEqual([{ epoch: 'E1', since: 1 }]);
    expect(env.host.callsTo('library.getTracks')).toEqual([
      { handles: [LIVE.handle, LAZY.handle] },
    ]);
    expect(env.tracks).toHaveBeenCalledTimes(1);
    expect(env.host.callsTo('library.createList')).toEqual([]);
    expect(env.titles()).toEqual(['Blue Train', 'Lazy Bird', 'Locomotion (Live)']);
    expect([...(after?.byHandle.keys() ?? [])]).toEqual([
      LIBRARY[0]!.handle,
      LIBRARY[1]!.handle,
      LIBRARY[3]!.handle,
      LAZY.handle,
    ]);
    expect(after?.generation).toBe(2);
    // 下一次从这次答到的修订号接着要
    await env.changedOnce();
    expect(env.host.callsTo('library.getChanges').at(-1)).toEqual({ epoch: 'E1', since: 2 });
  });

  it('宿主要求重建、纪元变了或修订号回退时整份重读', async () => {
    for (const answer of [
      { resync: true, handles: [] },
      { resync: false, epoch: 'E2', changed: [], removed: [] },
      { resync: false, revision: 0, changed: [], removed: [] },
    ]) {
      const env = withChanges(answer);
      await env.service.read();
      await env.changedOnce();
      expect(env.tracks).toHaveBeenCalledTimes(2);
      expect(env.host.callsTo('library.getTracks')).toEqual([]);
    }
  });

  it('变化太多时整份重读，不按句柄逐批取', async () => {
    const many = Array.from({ length: 501 }, (_, at) => `E:\\Music\\t${at}.flac`);
    const env = withChanges({ resync: false, changed: many, removed: [] });
    await env.service.read();
    await env.changedOnce();
    expect(env.tracks).toHaveBeenCalledTimes(2);
    expect(env.host.callsTo('library.getTracks')).toEqual([]);
  });

  it('镜像读不到、整份读的宿主拿不到修订号：下次库变更仍整份重读', async () => {
    const { host, service } = setup();
    host.answer('library.search', tracksAnswer(LIBRARY));
    await service.read();
    host.emit('library:itemsModified', changed);
    await service.read();
    expect(host.callsTo('library.getChanges')).toEqual([]);
    expect(host.callsTo('library.createList')).toHaveLength(2);
  });

  it('评分要重取时整份重读，不走增量', async () => {
    const env = withChanges({ resync: false, changed: [], removed: [] });
    env.service.syncRefetch(1);
    await env.service.read();
    env.service.syncRefetch(2);
    await env.service.read();
    expect(env.tracks).toHaveBeenCalledTimes(2);
    expect(env.host.callsTo('library.getChanges')).toEqual([]);
  });
});
