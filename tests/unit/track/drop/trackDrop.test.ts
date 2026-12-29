// @vitest-environment jsdom
import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InsertSpot } from '../../../../src/host/hostPlaylists.ts';
import { startNavHistory } from '../../../../src/nav/navHistory.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../../../../src/playback/libraryView.ts';
import {
  draggedBatchAtom,
  dropNoticeAtom,
  fileDropTargetAtom,
  startDrops,
} from '../../../../src/track/drop/drops.ts';
import type { TrackBatch } from '../../../../src/track/drop/trackDrop.ts';
import { undoOfferAtom } from '../../../../src/track/playlistUndo.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../../fixtures/fakePlaylists.ts';
import { installFakeQueue } from '../../../fixtures/fakeQueue.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const MINE = guidOf(0);
const SEQUENCE = guidOf(1);
const CHILL = guidOf(2);
const NEW_TRACKS = ['file://E:/Music/x.flac', 'file://E:/Music/y.cue|subsong:2'];

const services: { dispose(): void }[] = [];
afterEach(() => services.splice(0).forEach((service) => service.dispose()));

/** 三张列表：当前打开的 `Mine`、播放序列（在播第 0 行）与 `Chill` */
function setup() {
  const host = installFakeHost();
  const lists = new FakePlaylists(
    host,
    [
      makePlaylist(0, 'Mine', { isActive: true, trackCount: 3 }),
      makePlaylist(1, LIBRARY_VIEW_PLAYLIST, { trackCount: 0 }),
      makePlaylist(2, 'Chill', { trackCount: 2 }),
    ],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(
    SEQUENCE,
    [0, 1, 2, 3].map((row) => makeRow('Sequence', row)),
  );
  const sequence = lists.items[1];
  if (!sequence) throw new Error('没有播放序列');
  lists.content.played(sequence, 0);
  host.answer('playback.getState', {
    success: true,
    state: 'playing',
    canSeek: true,
    canPause: true,
  });
  const queue = installFakeQueue(host);
  const store = createStore();
  startNavHistory(store, { id: 'albums' });
  const service = startDrops(store, host.fb);
  services.push(service);
  document.body.innerHTML = `
    <aside><button id="mine" data-drop-target="${MINE}"></button>
    <button id="chill" data-drop-target="${CHILL}"></button>
    <button id="new" data-drop-target="new"></button></aside>
    <main id="albums"></main><section id="page" data-drop-target="${MINE}"></section>
    <div id="queue"></div>`;
  const at = (id: string) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`没有 ${id}`);
    return element;
  };
  /** 在 `id` 上发一次拖动事件，答页面接没接。不接时缺省动作也被拦下 */
  const fire = (type: string, id: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    // 专辑拖出窗口的凭证会让页面内的拖动也带着文件
    const dataTransfer = {
      types: ['application/x-theme-tracks', 'Files'],
      items: [],
      dropEffect: 'copy',
    };
    Object.assign(event, { clientX: 0, clientY: 0, dataTransfer });
    expect(at(id).dispatchEvent(event)).toBe(false);
    return dataTransfer.dropEffect === 'copy';
  };
  const paths = (guid: string) => {
    const list = lists.items.find((item) => item.guid === guid);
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
    notice: () => store.get(dropNoticeAtom),
    offer: () => store.get(undoOfferAtom),
    /** 从页面里拖起一批曲目 */
    lift(batch: Partial<TrackBatch> = {}) {
      at('albums').dispatchEvent(new Event('dragstart', { bubbles: true }));
      service.begin({
        title: 'x',
        count: 2,
        name: '某专辑',
        paths: () => Promise.resolve(NEW_TRACKS),
        ...batch,
      });
    },
    /** 在 `id` 上登记一处能插入的列表 */
    slots(id: string, target: string, spot: InsertSpot | null) {
      const entry = {
        target,
        over: () => spot,
        tail: vi.fn(() => true),
        clear: vi.fn(),
        land() {},
      };
      service.addSlots(at(id), entry);
      return entry;
    },
  };
}

describe('页面内拖起的曲目', () => {
  it('没有明确落点的地方不接：不加入队列，不写去处，也不把附带的文件当成拖入', async () => {
    const s = setup();
    const queue = s.slots('queue', 'queue', null);
    s.lift();
    expect(s.fire('dragover', 'albums')).toBe(false);
    expect(queue.tail).not.toHaveBeenCalled();
    expect(s.store.get(fileDropTargetAtom)).toBeNull();
    expect(s.fire('drop', 'albums')).toBe(false);
    await Promise.resolve();
    expect(s.host.calls.filter(({ method }) => method.startsWith('dnd.'))).toEqual([]);
    expect(s.offer()).toBeNull();
  });

  it('落在侧栏的列表上加到末尾，可以撤销；经过时那一行高亮', async () => {
    const s = setup();
    const before = s.paths(CHILL);
    s.lift();
    expect(s.fire('dragover', 'chill')).toBe(true);
    expect(s.at('chill').hasAttribute('data-drop-over')).toBe(true);
    expect(s.store.get(fileDropTargetAtom)).toBeNull();
    s.fire('drop', 'chill');
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'added', count: 2 }));
    expect(s.at('chill').hasAttribute('data-drop-over')).toBe(false);
    expect(s.paths(CHILL)).toEqual([...before, 'file://E:/Music/x.flac', 'file://E:/Music/y.cue']);
    expect(await s.offer()?.undo()).toBe(true);
    expect(s.paths(CHILL)).toEqual(before);
  });

  it('落在「新建」上用这一批的名字建一张，撤销时删掉；曲目加不进去时不留下空列表', async () => {
    const s = setup();
    s.lift();
    s.fire('drop', 'new');
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'added', count: 2 }));
    const created = s.lists.items.find((item) => item.name === '某专辑');
    expect(created).toBeDefined();
    await s.offer()?.undo();
    expect(s.lists.items.some((item) => item.name === '某专辑')).toBe(false);

    s.host.answer('playlist.insertTracks', hostFailure('NOT_FOUND'));
    s.lift();
    s.fire('drop', 'new');
    await vi.waitFor(() => expect(s.notice()).toMatchObject({ kind: 'failed' }));
    expect(s.lists.items).toHaveLength(3);
  });

  it('落在队列的两行之间按位置放，已在队列里的挪过去；撤销后恢复原样，正在播的不动', async () => {
    const s = setup();
    const before = s.paths(SEQUENCE);
    s.slots('queue', 'queue', { list: SEQUENCE, before: 1, total: 4 });
    s.lift({ paths: () => Promise.resolve([...NEW_TRACKS.slice(0, 1), before[3] ?? '']) });
    s.fire('drop', 'queue');
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'queued', count: 2 }));
    expect(s.paths(SEQUENCE)).toEqual([
      before[0],
      'file://E:/Music/x.flac',
      before[3],
      before[1],
      before[2],
    ]);
    expect(await s.offer()?.undo()).toBe(true);
    expect(s.paths(SEQUENCE)).toEqual(before);
    expect(s.lists.content.playing?.row).toBe(0);
  });

  it('在来源列表里松手是挪位置，不添加；落在它在侧栏的那一行、它的页头上都不接', () => {
    const s = setup();
    const move = vi.fn();
    const paths = vi.fn(() => Promise.resolve(NEW_TRACKS));
    s.lift({ from: { guid: MINE, move }, paths });
    expect(s.fire('dragover', 'mine')).toBe(false);
    expect(s.fire('dragover', 'page')).toBe(false);
    s.slots('page', MINE, { list: MINE, before: 2, total: 3 });
    expect(s.fire('dragover', 'page')).toBe(true);
    s.fire('drop', 'page');
    expect(move).toHaveBeenCalledWith(2);
    expect(paths).not.toHaveBeenCalled();
    expect(s.offer()).toBeNull();
  });

  it('只能加入队列的一批：侧栏的列表、「新建」与播放列表页都不接，也不画插入位置；队列接', async () => {
    const s = setup();
    s.slots('page', MINE, { list: MINE, before: 1, total: 3 });
    s.lift({ queueOnly: true });
    for (const id of ['chill', 'new', 'page']) {
      expect(s.fire('dragover', id)).toBe(false);
      expect(s.at(id).hasAttribute('data-drop-over')).toBe(false);
    }
    s.slots('queue', 'queue', { list: SEQUENCE, before: 1, total: 4 });
    expect(s.fire('dragover', 'queue')).toBe(true);
    s.fire('drop', 'queue');
    await vi.waitFor(() => expect(s.offer()).toMatchObject({ kind: 'queued', count: 2 }));
    expect(s.paths(SEQUENCE)[1]).toBe('file://E:/Music/x.flac');
  });

  it('松手后取不到曲目时提示没能加入队列', async () => {
    const s = setup();
    s.slots('queue', 'queue', null);
    s.lift({ queueOnly: true, paths: () => Promise.resolve(null) });
    s.fire('drop', 'queue');
    await vi.waitFor(() =>
      expect(s.notice()).toEqual({ kind: 'failed', message: 'online.queueFailed' }),
    );
  });

  it('拖动结束后清掉这一批，之后的外部文件照常按拖入处理', () => {
    const s = setup();
    s.lift();
    expect(s.store.get(draggedBatchAtom)).not.toBeNull();
    s.at('albums').dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(s.store.get(draggedBatchAtom)).toBeNull();
    expect(s.fire('dragover', 'albums')).toBe(true);
    expect(s.store.get(fileDropTargetAtom)).toBe('queue');
  });
});
