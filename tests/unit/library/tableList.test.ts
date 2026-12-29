import { createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  startTableList,
  tableRowHandlers,
  TABLE_LIST_MIN,
  type TableRows,
} from '../../../src/library/tableList.ts';
import { exclusive, LIBRARY_VIEW_PLAYLIST } from '../../../src/playback/libraryView.ts';
import { LIBRARY_SOURCE, type PlaybackSource } from '../../../src/playback/playbackSource.ts';
import { startTrackActions, trackActionsNoticeAtom } from '../../../src/track/trackActions.ts';
import { libraryLists } from '../../fixtures/hostAnswers.ts';
import { playlistGuid, playlistRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const VIEW = 3;
const NEW_GUID = '{00000000-0000-0000-0000-000000000001}';
const QUERY = 'genre IS "Jazz"';
const handle = (at: number) => `E:\\t${at}`;
/** 宿主按库序给的整份结果 */
const LIBRARY = Array.from({ length: TABLE_LIST_MIN + 500 }, (_, at) => handle(at));

/** 表格降序显示，选中前 `count` 行：表格次序是库序反过来 */
const picked = (count: number, generation = 1): TableRows => ({
  generation,
  query: QUERY,
  handles: [...LIBRARY].reverse().slice(0, count),
});

function setup() {
  const host = installFakeHost();
  const playlists = [playlistRow(0, 'Mix'), playlistRow(VIEW, LIBRARY_VIEW_PLAYLIST)];
  host.answer('playlist.getAll', { success: true, playlists, count: playlists.length });
  const added: string[][] = [];
  const lists = libraryLists(
    () => LIBRARY,
    (handles) => added.push([...handles]),
  );
  host.answerAll({ library: lists.answers });
  const store = createStore();
  const recorded: PlaybackSource[] = [];
  const actions = startTrackActions(store, { record: (source) => recorded.push(source) }, host.fb);
  const list = startTableList(store, host.fb, () => true);
  onTestFinished(() => {
    list.dispose();
    actions.dispose();
  });
  return {
    host,
    store,
    list,
    actions,
    added,
    recorded,
    held: lists.held,
    notice: () => store.get(trackActionsNoticeAtom),
  };
}

describe('选中的行按表格的列表加入', () => {
  it(`选中不少于 ${TABLE_LIST_MIN} 行时发送按位置；建表不排序，位置按 handle 换算；行少时照旧按路径`, async () => {
    const { host, list, actions, added } = setup();
    const rows = picked(TABLE_LIST_MIN);
    tableRowHandlers(actions, list, rows, '选中的曲目')?.sendToNew();
    await vi.waitFor(() => expect(added).toHaveLength(1));
    expect(host.callsTo('library.createList')).toEqual([{ query: QUERY, sort: '' }]);
    expect(host.callsTo('playlist.create')).toEqual([{ name: '选中的曲目' }]);
    const [call] = host.callsTo('library.addListToPlaylist');
    expect(call).toMatchObject({ playlistGuid: NEW_GUID });
    expect(call?.['indices']).toEqual(rows.handles.map((item) => LIBRARY.indexOf(item)));
    expect(added[0]).toEqual(rows.handles);
    expect(host.callsTo('library.addToPlaylist')).toEqual([]);

    expect(tableRowHandlers(actions, list, picked(TABLE_LIST_MIN - 1), '少')).toBeNull();
    expect(tableRowHandlers(actions, list, null, '没答过')).toBeNull();
  });

  it('播放所选：整份换进专用列表从第一首起，记下零散曲目的来源；专用列表正忙时不跑', async () => {
    const { host, store, list, actions, added, recorded, notice } = setup();
    const handlers = tableRowHandlers(actions, list, picked(TABLE_LIST_MIN), '选中的曲目');
    handlers?.play();
    await vi.waitFor(() => expect(host.callsTo('playlist.playTrack')).toHaveLength(1));
    expect(host.callsTo('playlist.playTrack')).toEqual([
      { playlistGuid: playlistGuid(VIEW), index: 0 },
    ]);
    expect(added[0]).toHaveLength(TABLE_LIST_MIN);
    await vi.waitFor(() => expect(recorded).toEqual([LIBRARY_SOURCE]));

    let release = () => {};
    const busy = exclusive(
      store,
      () => new Promise<boolean>((done) => (release = () => done(true))),
    );
    handlers?.play();
    await vi.waitFor(() => expect(notice()).toBe('album.busy'));
    release();
    await busy;
    expect(host.callsTo('playlist.playTrack')).toHaveLength(1);
  });

  it('同一份结果只建一次表；结果换了就释放旧表重建，页面释放时不再持有', async () => {
    const { host, list, held } = setup();
    expect(await list.send(picked(10), playlistGuid(0), 'a')).toBe(true);
    expect(await list.send(picked(20), playlistGuid(0), 'b')).toBe(true);
    expect(host.callsTo('library.createList')).toHaveLength(1);
    expect(held()).toHaveLength(1);
    const [first] = held();

    expect(await list.send(picked(10, 2), playlistGuid(0), 'c')).toBe(true);
    expect(host.callsTo('library.createList')).toHaveLength(2);
    await vi.waitFor(() => expect(held()).not.toContain(first));
    expect(held()).toHaveLength(1);

    list.dispose();
    await vi.waitFor(() => expect(held()).toEqual([]));
    expect(await list.send(picked(10, 2), playlistGuid(0), 'd')).toBe(false);
  });

  it('有一首不在列表里（库刚变过）：不发送', async () => {
    const { host, list } = setup();
    const rows = { ...picked(5), handles: [...picked(5).handles, 'E:\\gone'] };
    expect(await list.send(rows, playlistGuid(0), 'x')).toBe(false);
    expect(host.callsTo('library.addListToPlaylist')).toEqual([]);
  });

  it('读回 handle 途中页面释放：不发送，建好的列表随即释放', async () => {
    const { host, list, held } = setup();
    const reading = host.hold('library.getListTracks');
    const pending = list.send(picked(10), playlistGuid(0), 'x');
    await vi.waitFor(() => expect(reading.pending).toHaveLength(1));
    list.dispose();
    reading.release();
    expect(await pending).toBe(false);
    await vi.waitFor(() => expect(held()).toEqual([]));
    expect(host.callsTo('library.addListToPlaylist')).toEqual([]);
  });
});
