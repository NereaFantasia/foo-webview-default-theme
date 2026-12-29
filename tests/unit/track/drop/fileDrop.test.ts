// @vitest-environment jsdom
import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { InsertSpot } from '../../../../src/host/hostPlaylists.ts';
import { startNavHistory } from '../../../../src/nav/navHistory.ts';
import { setAutoplayKeys } from '../../../../src/playback/autoplayTail.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../../../../src/playback/libraryView.ts';
import { trackKeyOf } from '../../../../src/playback/playbackContract.ts';
import {
  dropNoticeAtom,
  fileDropTargetAtom,
  startDrops,
} from '../../../../src/track/drop/drops.ts';
import { undoOfferAtom } from '../../../../src/track/playlistUndo.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../../fixtures/fakePlaylists.ts';
import { installFakeQueue } from '../../../fixtures/fakeQueue.ts';
import { hostFailure, listParam } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const SEQUENCE = guidOf(1);
const CHILL = guidOf(2);

/** 拖着的一样东西：路径，`folder` 是文件夹，`target` 是快捷方式指向的文件 */
interface Item {
  readonly path: string;
  readonly folder?: boolean;
  readonly target?: string;
}

/**
 * 三张列表：当前打开的 `Mine`、播放序列（在播第 0 行）与 `Chill`。`addPaths` 照宿主加：文件夹展开成两首，
 * 直接给出的文件不论能否播放都加一行
 */
function setup(playingFrom: 'sequence' | 'nothing' = 'sequence') {
  const host = installFakeHost();
  const lists = new FakePlaylists(
    host,
    [
      makePlaylist(0, 'Mine', { isActive: true, trackCount: 2 }),
      makePlaylist(1, LIBRARY_VIEW_PLAYLIST, { trackCount: 0 }),
      makePlaylist(2, 'Chill', { trackCount: 3 }),
    ],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(SEQUENCE, [makeRow('Sequence', 0), makeRow('Sequence', 1)]);
  const sequence = lists.items[1];
  if (!sequence) throw new Error('没有播放序列');
  if (playingFrom === 'sequence') lists.content.played(sequence, 0);
  host.answer('playback.getState', {
    success: true,
    state: playingFrom === 'sequence' ? 'playing' : 'stopped',
    canSeek: true,
    canPause: true,
  });
  const queue = installFakeQueue(host);
  host.answer('discovery.getInputFormats', {
    success: true,
    count: 2,
    fileTypes: [
      { index: 0, name: 'FLAC', mask: '*.FLAC;*.FLA' },
      { index: 1, name: 'CUE', mask: '*.CUE' },
    ],
  });
  let items: readonly Item[] = [];
  host.answer('dnd.getPathsAsync', () => ({
    success: true,
    sessionId: 's1',
    paths: items.map(({ path }) => path),
    resolvedPaths: items.map(({ target }) => target ?? null),
    source: 'external',
  }));
  const listOf = (guid: unknown) => lists.items.find((item) => item.guid === guid);
  host.answer('playlist.addPaths', (params) => {
    const list = listOf(params['playlistGuid']);
    if (!list) return hostFailure('NOT_FOUND');
    const before = lists.tracksOf(list);
    const added = listParam(params, 'paths').flatMap((path) => {
      const name = String(path);
      const file = items.find((item) => item.path === name || item.target === name);
      return file?.folder ? [`${name}\\1.flac`, `${name}\\2.flac`] : [name];
    });
    lists.setTracks(list.guid, [
      ...before,
      ...added.map((path, row) => makeRow(list.name, before.length + row, { path, title: path })),
    ]);
    return {
      success: true,
      playlist: list.index,
      playlistGuid: list.guid,
      requestedPaths: listParam(params, 'paths').length,
      addedCount: added.length,
      invalidCount: 0,
      countBefore: before.length,
      totalCount: before.length + added.length,
    };
  });
  const store = createStore();
  startNavHistory(store, { id: 'playlist', subject: guidOf(0) });
  const service = startDrops(store, host.fb);

  document.body.innerHTML = `
    <aside><button data-drop-target="${CHILL}"><span id="chill"></span></button>
    <button id="new" data-drop-target="new"></button></aside>
    <main id="albums"></main><div id="queue"></div><section id="mine" data-drop-target="${guidOf(0)}"></section>`;
  const at = (id: string) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`没有 ${id}`);
    return element;
  };
  /** 在 `id` 上发一次拖动事件，答页面接没接 */
  const fire = (type: string, id: string, types = ['Files'], clientX = 0) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const dataTransfer = {
      types,
      dropEffect: 'none',
      items: items.map(({ folder = false }) => ({
        kind: 'file',
        webkitGetAsEntry: () => ({ isDirectory: folder }),
      })),
    };
    Object.assign(event, {
      relatedTarget: type === 'dragleave' ? null : undefined,
      clientX,
      clientY: 0,
      dataTransfer,
    });
    at(id).dispatchEvent(event);
    return dataTransfer.dropEffect === 'copy';
  };
  const paths = (guid: string) => {
    const list = listOf(guid);
    return list ? lists.tracksOf(list).map((row) => row.path) : [];
  };
  return {
    host,
    lists,
    queue,
    store,
    service,
    at,
    fire,
    paths,
    target: () => store.get(fileDropTargetAtom),
    notice: () => store.get(dropNoticeAtom),
    offer: () => store.get(undoOfferAtom),
    playingRow: () => lists.content.playing?.row,
    /** 把 `dropped` 拖到 `id` 上松手 */
    drop(id: string, ...dropped: Item[]) {
      items = dropped;
      return fire('drop', id);
    },
  };
}

const services: { dispose(): void }[] = [];
function start(playingFrom?: 'sequence' | 'nothing') {
  const s = setup(playingFrom);
  services.push(s.service);
  return s;
}
afterEach(() => services.splice(0).forEach((service) => service.dispose()));

describe('松手的位置决定加到哪里', () => {
  it('落在没有落点的页面上：加到播放序列末尾，撤销只移除加入的几首，正在播的那一行不动', async () => {
    const s = start();
    const before = s.paths(SEQUENCE);
    expect(s.drop('albums', { path: 'E:\\Drop\\Album', folder: true })).toBe(true);
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'queued', count: 2 }));
    expect(s.paths(SEQUENCE)).toEqual([
      ...before,
      'E:\\Drop\\Album\\1.flac',
      'E:\\Drop\\Album\\2.flac',
    ]);
    expect(await s.offer()?.undo()).toBe(true);
    expect(s.paths(SEQUENCE)).toEqual(before);
    expect(s.playingRow()).toBe(0);
    expect(s.host.callsTo('playlist.undo')).toEqual([]);
  });

  it('加到播放序列末尾时，排在自动播放接上的曲目之前', async () => {
    const s = start();
    const [playing = '', added = ''] = s.paths(SEQUENCE);
    setAutoplayKeys(s.store, [trackKeyOf({ path: added, subsong: 0 })]);
    s.drop('albums', { path: 'E:\\Drop\\a.flac' });
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'queued', count: 1 }));
    expect(s.paths(SEQUENCE)).toEqual([playing, 'E:\\Drop\\a.flac', added]);
  });

  it('没有播放序列可接时写进插播队列，提示首数', async () => {
    const s = start('nothing');
    s.drop('albums', { path: 'E:\\Drop\\a.flac' });
    await vi.waitFor(() => expect(s.notice()).toEqual({ kind: 'queued', count: 1 }));
    expect(s.queue.items).toHaveLength(1);
    expect(s.host.callsTo('playlist.addPaths')).toEqual([]);
  });

  it('落在一张播放列表上：加到那张列表末尾，可以撤销', async () => {
    const s = start();
    s.drop('chill', { path: 'E:\\Drop\\a.flac' });
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'added', guid: CHILL }));
    expect(s.paths(CHILL)).toHaveLength(4);
    expect(s.paths(CHILL).at(-1)).toBe('E:\\Drop\\a.flac');
    expect(s.host.callsTo('playlist.setSelection')).toEqual([]);
    await s.offer()?.undo();
    expect(s.paths(CHILL)).toHaveLength(3);
  });

  it('加到正打开着的播放列表时选中新加的行', async () => {
    const s = start();
    s.drop('mine', { path: 'E:\\Drop\\a.flac' }, { path: 'E:\\Drop\\b.flac' });
    await vi.waitFor(() =>
      expect(s.host.callsTo('playlist.setSelection')).toMatchObject([
        { playlistGuid: guidOf(0), indices: [2, 3] },
      ]),
    );
  });

  it('落在「新建」上：用唯一拖入的文件夹命名，撤销删掉新列表', async () => {
    const s = start();
    s.drop('new', { path: 'E:\\Drop\\Live v1.0', folder: true });
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'added', count: 2 }));
    expect(s.lists.items.map((item) => item.name)).toContain('Live v1.0');
    await s.offer()?.undo();
    expect(s.lists.items.map((item) => item.name)).not.toContain('Live v1.0');
  });

  it('新列表没加成时不留下空列表', async () => {
    const s = start();
    s.host.answer('playlist.addPaths', hostFailure('PERMISSION_DENIED'));
    s.drop('new', { path: 'E:\\Drop\\a.flac' });
    await vi.waitFor(() => expect(s.notice()).toEqual({ kind: 'failed', message: 'drop.denied' }));
    expect(s.lists.items).toHaveLength(3);
  });
});

describe('松手在两行之间时插到那里', () => {
  /** 在 `id` 上登记一处能插入的列表，拖着经过时答 `spot` */
  function insertAt(s: ReturnType<typeof start>, id: string, spot: InsertSpot) {
    const clear = vi.fn();
    const target = spot.list ?? 'queue';
    s.service.addSlots(s.at(id), {
      target,
      over: () => spot,
      tail: () => false,
      clear,
      land: () => {},
    });
    return clear;
  }

  it('播放列表：新加的几首排在那一行前面并选中，撤销后恢复原样', async () => {
    const s = start();
    const before = s.paths(guidOf(0));
    insertAt(s, 'mine', { list: guidOf(0), before: 1, total: 2 });
    s.drop('mine', { path: 'E:\\Drop\\Album', folder: true });
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'added', count: 2 }));
    expect(s.paths(guidOf(0))).toEqual([
      before[0],
      'E:\\Drop\\Album\\1.flac',
      'E:\\Drop\\Album\\2.flac',
      before[1],
    ]);
    expect(s.host.callsTo('playlist.setSelection')).toMatchObject([{ indices: [1, 2] }]);
    await s.offer()?.undo();
    expect(s.paths(guidOf(0))).toEqual(before);
  });

  it('播放序列：插在当前曲目紧后，正在播的那一行不变', async () => {
    const s = start();
    const before = s.paths(SEQUENCE);
    insertAt(s, 'albums', { list: SEQUENCE, before: 1, total: 2 });
    s.drop('albums', { path: 'E:\\Drop\\a.flac' });
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'queued', count: 1 }));
    expect(s.paths(SEQUENCE)).toEqual([before[0], 'E:\\Drop\\a.flac', before[1]]);
    expect(s.playingRow()).toBe(0);
  });

  it('加入期间列表变了，或重排没成时留在末尾，撤销仍只移除新加的', async () => {
    const s = start();
    const before = s.paths(guidOf(0));
    insertAt(s, 'mine', { list: guidOf(0), before: 0, total: 9 });
    s.drop('mine', { path: 'E:\\Drop\\a.flac' });
    await vi.waitFor(() => expect(s.offer()).not.toBeNull());
    expect(s.host.callsTo('playlist.reorder')).toEqual([]);
    expect(s.paths(guidOf(0))).toEqual([...before, 'E:\\Drop\\a.flac']);
    await s.offer()?.undo();

    insertAt(s, 'mine', { list: guidOf(0), before: 0, total: 2 });
    s.host.answer('playlist.reorder', hostFailure('LOCKED'));
    s.drop('mine', { path: 'E:\\Drop\\b.flac' });
    await vi.waitFor(() => expect(s.offer()).not.toBeNull());
    expect(s.paths(guidOf(0))).toEqual([...before, 'E:\\Drop\\b.flac']);
    await s.offer()?.undo();
    expect(s.paths(guidOf(0))).toEqual(before);
  });

  it('插播队列：正在播播放序列时也按位置插进插播队列', async () => {
    const s = start();
    s.queue.set([makeRow('Queued', 0), makeRow('Queued', 1)]);
    insertAt(s, 'albums', { list: null, before: 1, total: 2 });
    s.drop('albums', { path: 'E:\\Drop\\a.flac' });
    await vi.waitFor(() => expect(s.notice()).toEqual({ kind: 'queued', count: 1 }));
    expect(s.queue.titles()).toHaveLength(3);
    expect(s.queue.titles()[0]).toBe('Queued 1');
    expect(s.queue.titles()[2]).toBe('Queued 2');
  });

  it('位置画在列表里时不再写去处；移到别处、取消或松手后撤掉画着的位置', () => {
    const s = start();
    const clear = insertAt(s, 'mine', { list: guidOf(0), before: 1, total: 2 });
    s.fire('dragover', 'mine');
    expect(s.target()).toBeNull();
    expect(clear).not.toHaveBeenCalled();
    s.fire('dragover', 'albums');
    expect(s.target()).toBe('queue');
    expect(clear).toHaveBeenCalledTimes(1);
    s.fire('dragover', 'mine');
    s.fire('dragleave', 'mine');
    expect(clear).toHaveBeenCalledTimes(2);
  });
});

describe('松手会加到末尾时', () => {
  /** 在 `id` 上登记去处为 `target` 的列表，指针在它上面也不在两行之间；记下各次调用 */
  function tailAt(s: ReturnType<typeof start>, id: string, target: string) {
    const list = {
      target,
      over: () => null,
      tail: vi.fn<(scroll: boolean) => boolean>(() => true),
      clear: vi.fn(),
      land: vi.fn<(added: Promise<boolean>) => void>(),
    };
    s.service.addSlots(s.at(id), list);
    return list;
  }

  it('去处是哪个列表，就在哪个列表末尾画出位置；指针在别处时照样写去处', () => {
    const s = start();
    const page = tailAt(s, 'mine', guidOf(0));
    const queue = tailAt(s, 'queue', 'queue');
    s.fire('dragover', 'albums');
    expect(queue.tail).toHaveBeenCalled();
    expect(page.tail).not.toHaveBeenCalled();
    expect(s.target()).toBe('queue');
    s.fire('dragover', 'mine');
    expect(page.tail).toHaveBeenCalled();
    expect(queue.clear).toHaveBeenCalledTimes(1);
    expect(s.target()).toBeNull();
    s.fire('dragleave', 'mine');
    expect(page.clear).toHaveBeenCalledTimes(1);
  });

  it('只是经过时不滚动，停住才滚到末尾', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const s = start();
    const queue = tailAt(s, 'queue', 'queue');
    const over = (clientX: number) => {
      s.fire('dragover', 'albums', ['Files'], clientX);
      vi.advanceTimersByTime(100);
      return queue.tail.mock.lastCall?.[0];
    };
    expect([0, 40, 80, 120].map(over)).toEqual([false, false, false, false]);
    expect([121, 122].map(over)).toEqual([false, true]);
  });

  it.each([
    ['加进去了', 'a.flac', true],
    ['没有能放的文件', 'cover.jpg', false],
  ])('松手后告诉列表结果：%s', async (_, file, done) => {
    const s = start();
    const queue = tailAt(s, 'queue', 'queue');
    const page = tailAt(s, 'mine', guidOf(0));
    s.drop('albums', { path: `E:\\Drop\\${file}` });
    expect(await queue.land.mock.lastCall?.[0]).toBe(done);
    expect(queue.clear).not.toHaveBeenCalled();
    expect(page.land).not.toHaveBeenCalled();
  });
});

describe('直接拖入的文件先过滤', () => {
  it('去掉放不了的文件，保留文件夹、列表文件与视频；快捷方式换成它指向的文件', async () => {
    const s = start();
    s.drop(
      'chill',
      { path: 'E:\\Drop\\cover.jpg' },
      { path: 'E:\\Drop\\a.FLAC' },
      { path: 'E:\\Drop\\Vol. 1', folder: true },
      { path: 'E:\\Drop\\mix.m3u8' },
      { path: 'E:\\Drop\\clip.mkv' },
      { path: 'E:\\Drop\\link.lnk', target: 'E:\\Music\\b.flac' },
      { path: 'E:\\Drop\\readme.txt' },
    );
    await vi.waitFor(() =>
      expect(s.host.callsTo('playlist.addPaths')).toMatchObject([
        {
          paths: [
            'E:\\Drop\\a.FLAC',
            'E:\\Drop\\Vol. 1',
            'E:\\Drop\\mix.m3u8',
            'E:\\Drop\\clip.mkv',
            'E:\\Music\\b.flac',
          ],
        },
      ]),
    );
  });

  it('一个能放的都没有时不调宿主，说明原因', async () => {
    const s = start();
    s.drop('albums', { path: 'E:\\Drop\\cover.jpg' });
    await vi.waitFor(() =>
      expect(s.notice()).toEqual({ kind: 'failed', message: 'drop.nothingPlayable' }),
    );
    expect(s.host.callsTo('playlist.addPaths')).toEqual([]);
  });

  it('读不出可播放格式时不过滤', async () => {
    const s = start();
    s.host.answer('discovery.getInputFormats', hostFailure('OPERATION_FAILED'));
    s.drop('chill', { path: 'E:\\Drop\\a.xyz' });
    await vi.waitFor(() => expect(s.paths(CHILL)).toHaveLength(4));
  });
});

describe('拖着经过时', () => {
  it('报出此刻的落点并给它加高亮标记，离开窗口后都清掉', () => {
    const s = start();
    const row = s.at('chill').parentElement;
    expect(s.fire('dragover', 'chill')).toBe(true);
    expect(s.target()).toBe(CHILL);
    expect(row?.hasAttribute('data-drop-over')).toBe(true);
    s.fire('dragover', 'albums');
    expect(s.target()).toBe('queue');
    expect(row?.hasAttribute('data-drop-over')).toBe(false);
    s.fire('dragleave', 'albums');
    expect(s.target()).toBeNull();
  });

  it('拖动取消时没有离开事件，也会收起提示；拖着不动、宿主还在报时不收', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const s = start();
    s.fire('dragover', 'chill');
    vi.advanceTimersByTime(400);
    s.fire('dragover', 'chill');
    vi.advanceTimersByTime(400);
    expect(s.target()).toBe(CHILL);
    vi.advanceTimersByTime(200);
    expect(s.target()).toBeNull();
  });

  it('不接没带文件的拖动，也不接页面内发起的拖动；页面内的拖动结束后照常接', () => {
    const s = start();
    expect(s.fire('dragover', 'albums', ['text/plain'])).toBe(false);
    s.at('albums').dispatchEvent(new Event('dragstart', { bubbles: true }));
    expect(s.fire('dragover', 'chill')).toBe(false);
    expect(s.target()).toBeNull();
    document.dispatchEvent(new Event('pointermove'));
    expect(s.fire('dragover', 'chill')).toBe(true);
  });
});
