import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { LIBRARY_VIEW_PLAYLIST } from '../../../../src/playback/libraryView.ts';
import { createQueueActions, queueUndoAtom } from '../../../../src/playback/queue/queueActions.ts';
import { queueViewAtom, startQueueState } from '../../../../src/playback/queue/queueState.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../../fixtures/fakePlaylists.ts';
import { installFakeQueue, queueTracks } from '../../../fixtures/fakeQueue.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

async function setup(...titles: string[]) {
  const host = installFakeHost();
  const tracks = queueTracks(...titles);
  const queue = installFakeQueue(host, tracks);
  const store = createStore();
  const state = startQueueState(store, host.fb);
  await state.ready;
  const actions = createQueueActions(store, state, host.fb);
  const keyOf = (title: string) =>
    store.get(queueViewAtom).entries.find((entry) => entry.track.title === title)?.key ?? '';
  return { host, queue, store, state, actions, keyOf };
}

describe('createQueueActions', () => {
  it('立即播放：排在它前面的跳过，它被取走，后面的留着', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    expect(await actions.playNow(keyOf('c'))).toBe(true);
    expect(queue.titles()).toEqual(['d']);
  });

  it('移到队首、移除、只留这一首', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c');
    await actions.moveToTop(keyOf('c'));
    expect(queue.titles()).toEqual(['c', 'a', 'b']);
    await actions.remove([keyOf('a')]);
    expect(queue.titles()).toEqual(['c', 'b']);
    await actions.keepOnly(keyOf('b'));
    expect(queue.titles()).toEqual(['b']);
  });

  it('拖动：选中的几首按队列里的先后挪到落点前面，挪到队尾', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    await actions.move([keyOf('d'), keyOf('b')], keyOf('a'));
    expect(queue.titles()).toEqual(['b', 'd', 'a', 'c']);
    await actions.move([keyOf('b')], null);
    expect(queue.titles()).toEqual(['d', 'a', 'c', 'b']);
  });

  it('Alt+↑ / Alt+↓：挨着的一起走，到边上的不动', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    await actions.shift([keyOf('b'), keyOf('c')], -1);
    expect(queue.titles()).toEqual(['b', 'c', 'a', 'd']);
    await actions.shift([keyOf('b'), keyOf('c')], -1);
    expect(queue.titles()).toEqual(['b', 'c', 'a', 'd']);
    await actions.shift([keyOf('c')], 1);
    expect(queue.titles()).toEqual(['b', 'a', 'c', 'd']);
  });

  it('全部移除能撤销：整份按原来的顺序补回，不出提示；重做再移除', async () => {
    const { queue, store, actions, keyOf } = await setup('a', 'b', 'c');
    await actions.remove(['a', 'b', 'c'].map(keyOf));
    expect(queue.titles()).toEqual([]);
    expect(store.get(queueUndoAtom)).toEqual({
      canUndo: true,
      canRedo: false,
      scope: 'queue',
      notice: null,
    });
    expect(await actions.undo()).toBe(true);
    expect(queue.titles()).toEqual(['a', 'b', 'c']);
    expect(store.get(queueUndoAtom)).toEqual({
      canUndo: false,
      canRedo: true,
      scope: 'queue',
      notice: null,
    });
    expect(await actions.redo()).toBe(true);
    expect(queue.titles()).toEqual([]);
  });

  it('移除后期间又播掉了队首：撤销时播掉的不放回，其余回到原位', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    await actions.remove([keyOf('c')]);
    queue.advance();
    expect(await actions.undo()).toBe(true);
    expect(queue.titles()).toEqual(['b', 'c', 'd']);
  });

  it('撤销前已播放队首：反复重做与撤销都不再放回它', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    await actions.remove([keyOf('c')]);
    queue.advance();
    expect(await actions.undo()).toBe(true);
    expect(queue.titles()).toEqual(['b', 'c', 'd']);
    expect(await actions.redo()).toBe(true);
    expect(queue.titles()).toEqual(['b', 'd']);
    expect(await actions.undo()).toBe(true);
    expect(queue.titles()).toEqual(['b', 'c', 'd']);
  });

  it('撤销后才播放队首：重做再撤销也不放回它', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    await actions.remove([keyOf('c')]);
    await actions.undo();
    queue.advance();
    expect(await actions.redo()).toBe(true);
    expect(queue.titles()).toEqual(['b', 'd']);
    expect(await actions.undo()).toBe(true);
    expect(queue.titles()).toEqual(['b', 'c', 'd']);
  });

  it('移到队首后已播放：撤销与重做都只调整剩余曲目', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    await actions.moveToTop(keyOf('d'));
    queue.advance();
    expect(await actions.undo()).toBe(true);
    expect(queue.titles()).toEqual(['a', 'b', 'c']);
    expect(await actions.redo()).toBe(true);
    expect(queue.titles()).toEqual(['a', 'b', 'c']);
  });

  it.each(['remove', 'moveToTop', 'playNow'] as const)(
    '换曲后宿主仍报旧队首：%s 不按显示下标修改，通知到达后可重试',
    async (command) => {
      const { host, queue, state, actions, keyOf } = await setup('a', 'b', 'c');
      const first = queue.items[0]?.track;
      if (!first) throw new Error('缺曲目');
      host.emit('playback:trackChanged', first);
      const key = keyOf('c');
      const run = () => (command === 'remove' ? actions.remove([key]) : actions[command](key));
      expect(await run()).toBe(false);
      expect(queue.titles()).toEqual(['a', 'b', 'c']);
      expect(host.callsTo(`queue.${command}`)).toEqual([]);
      queue.advance();
      await state.refresh();
      expect(await run()).toBe(true);
      expect(queue.titles()).toEqual(
        command === 'remove' ? ['b'] : command === 'moveToTop' ? ['c', 'b'] : [],
      );
    },
  );

  it('调顺序能撤销', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c');
    await actions.move([keyOf('c')], keyOf('a'));
    await actions.undo();
    expect(queue.titles()).toEqual(['a', 'b', 'c']);
  });

  it('队列在别处被改过：这一步作废，撤销不动队列，也不当失败报', async () => {
    const { queue, store, actions, keyOf, state } = await setup('a', 'b', 'c');
    await actions.remove([keyOf('b')]);
    queue.set(queueTracks('x', 'y'));
    await state.refresh();
    expect(await actions.undo()).toBe(true);
    expect(queue.titles()).toEqual(['x', 'y']);
    expect(store.get(queueUndoAtom).canUndo).toBe(false);
  });

  it('找不到的行（已经播掉）不算：移除答 false、不动队列', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b');
    const gone = keyOf('a');
    queue.advance();
    expect(await actions.remove([gone])).toBe(false);
    expect(queue.titles()).toEqual(['b']);
  });

  it('两条命令同时发出：一条跑完再跑下一条，后一条按跑完之后的队列对下标', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c');
    const first = actions.remove([keyOf('a')]);
    const second = actions.remove([keyOf('c')]);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(queue.titles()).toEqual(['b']);
  });

  it('选中里含着落点那一首（多选里有队首时移到队首）：落到它后面第一首不挪的前面', async () => {
    const { queue, actions, keyOf } = await setup('a', 'b', 'c', 'd');
    await actions.move([keyOf('a'), keyOf('c')], keyOf('a'));
    expect(queue.titles()).toEqual(['a', 'c', 'b', 'd']);
  });
});

const SEQUENCE = guidOf(1);

/** 播放序列是 `titles` 这几首，正在播第 0 行；插播队列是空的 */
async function setupSequence(...titles: string[]) {
  const host = installFakeHost();
  installFakeQueue(host, []);
  const lists = new FakePlaylists(
    host,
    [makePlaylist(0, LIBRARY_VIEW_PLAYLIST, { guid: SEQUENCE, isActive: true, trackCount: 0 })],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(
    SEQUENCE,
    titles.map((title) => makeRow('Sequence', 0, { title, path: `file://E:/Music/${title}.flac` })),
  );
  const store = createStore();
  const state = startQueueState(store, host.fb);
  await state.ready;
  const actions = createQueueActions(store, state, host.fb);
  const tracks = () => {
    const list = lists.items.find((item) => item.guid === SEQUENCE);
    return list ? lists.tracksOf(list) : [];
  };
  // 插回的行替身不知道标题，按路径认
  const titlesNow = () => tracks().map((track) => track.path.replace(/^.*\/|\.flac$/g, ''));
  /** 界面上这几首所在的行，按此刻的列表 */
  const rows = (...wanted: string[]) =>
    wanted.map((title) => {
      const row = titlesNow().indexOf(title);
      return { row, track: { handle: tracks()[row]?.handle ?? '' } };
    });
  return { host, store, actions, titlesNow, rows };
}

describe('「接下来」的编辑（改播放序列）', () => {
  it('移除：删掉选中的几行，提示移除了几首；撤销插回原位，重做再删', async () => {
    const { store, actions, titlesNow, rows } = await setupSequence('a', 'b', 'c', 'd', 'e');
    expect(await actions.removeUpNext(SEQUENCE, rows('b', 'd'))).toBe(true);
    expect(titlesNow()).toEqual(['a', 'c', 'e']);
    expect(store.get(queueUndoAtom)).toEqual({
      canUndo: true,
      canRedo: false,
      scope: 'upnext',
      notice: { count: 2 },
    });
    expect(await actions.undo()).toBe(true);
    expect(titlesNow()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(await actions.redo()).toBe(true);
    expect(titlesNow()).toEqual(['a', 'c', 'e']);
  });

  it('拖动：几行按原来的先后挪成一块放到落点前面，可撤销；落点自己也在挪时落到它后面第一行不挪的前面', async () => {
    const { actions, titlesNow, rows } = await setupSequence('a', 'b', 'c', 'd', 'e');
    expect(await actions.moveUpNext(SEQUENCE, rows('d', 'b'), rows('c')[0]?.row ?? 0)).toBe(true);
    expect(titlesNow()).toEqual(['a', 'b', 'd', 'c', 'e']);
    expect(await actions.undo()).toBe(true);
    expect(titlesNow()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(await actions.moveUpNext(SEQUENCE, rows('b'), null)).toBe(true);
    expect(titlesNow()).toEqual(['a', 'c', 'd', 'e', 'b']);
    expect(await actions.moveUpNext(SEQUENCE, rows('c', 'e'), rows('c')[0]?.row ?? 0)).toBe(true);
    expect(titlesNow()).toEqual(['a', 'c', 'e', 'd', 'b']);
  });

  it('Alt+↑ / Alt+↓：挨着的一起走，不越过「接下来」的第一行，到末尾的不动', async () => {
    const { actions, titlesNow, rows } = await setupSequence('a', 'b', 'c', 'd');
    await actions.shiftUpNext(SEQUENCE, rows('b'), -1, 1);
    expect(titlesNow()).toEqual(['a', 'b', 'c', 'd']);
    await actions.shiftUpNext(SEQUENCE, rows('c', 'd'), -1, 1);
    expect(titlesNow()).toEqual(['a', 'c', 'd', 'b']);
    await actions.shiftUpNext(SEQUENCE, rows('b'), 1, 1);
    expect(titlesNow()).toEqual(['a', 'c', 'd', 'b']);
  });

  it('行已不是读到时的那一首（列表在别处变了）：不改，答 false', async () => {
    const { actions, titlesNow } = await setupSequence('a', 'b', 'c');
    expect(await actions.removeUpNext(SEQUENCE, [{ row: 1, track: { handle: 'gone' } }])).toBe(
      false,
    );
    expect(titlesNow()).toEqual(['a', 'b', 'c']);
  });

  it('撤销前播放序列在别处改过：这一步作废，不动列表，也不当失败报', async () => {
    const { host, store, actions, titlesNow, rows } = await setupSequence('a', 'b', 'c');
    await actions.removeUpNext(SEQUENCE, rows('b'));
    await host.fb.playlist.insertTracks(SEQUENCE, 3, ['file://E:/Music/x.flac']);
    expect(await actions.undo()).toBe(true);
    expect(titlesNow()).toEqual(['a', 'c', 'x']);
    expect(store.get(queueUndoAtom).canUndo).toBe(false);
  });
});
