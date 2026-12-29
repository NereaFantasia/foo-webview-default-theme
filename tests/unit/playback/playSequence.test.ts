import type { Track } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { entries, resetEventLog } from '../../../src/diagnostics/eventLog.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../../../src/playback/libraryView.ts';
import {
  insertInSequence,
  placeInSequence,
  revertInsert,
  rowsOfTrack,
} from '../../../src/playback/playSequence.ts';
import { startResumePoint } from '../../../src/playback/resumePoint.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../fixtures/fakePlaylists.ts';
import { installFakeQueue } from '../../fixtures/fakeQueue.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const SEQUENCE = guidOf(1);

const track = (title: string, subsong = 0) =>
  makeRow('Sequence', 0, { title, path: `file://E:/Music/${title}.flac`, subsong });
/** 交给命令的样子：原样路径，分轨带后缀 */
const handleOf = (title: string, subsong = 0) =>
  subsong > 0
    ? `file://E:/Music/${title}.flac|subsong:${subsong}`
    : `file://E:/Music/${title}.flac`;

/** 播放序列是 `titles` 这几首，正在播第 `playing` 行 */
function setup(titles: readonly string[], playing: number) {
  const host = installFakeHost();
  const lists = new FakePlaylists(
    host,
    [
      makePlaylist(0, 'Mine', { isActive: true, trackCount: 0 }),
      makePlaylist(1, LIBRARY_VIEW_PLAYLIST, { guid: SEQUENCE, trackCount: 0 }),
    ],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(
    SEQUENCE,
    titles.map((title) => track(title)),
  );
  const sequence = lists.items[1];
  if (!sequence) throw new Error('没有播放序列');
  lists.content.played(sequence, playing);
  host.answer('playback.getState', {
    success: true,
    state: 'playing',
    canSeek: true,
    canPause: true,
  });
  const queue = installFakeQueue(host);
  const store = createStore();
  const titlesNow = () => {
    const list = lists.items.find((item) => item.guid === SEQUENCE);
    return list ? lists.tracksOf(list).map((row) => row.path?.replace(/^.*\/|\.flac$/g, '')) : [];
  };
  const playingRow = () => lists.content.playing?.row;
  return { host, lists, queue, store, titlesNow, playingRow };
}

/**
 * 照宿主：停止时，或在播的是按路径起播的 `beside` 时，报不出行号，仍答播放序列是在播的列表。`row` 是最后放过的一行
 */
async function loseRow(
  { host, lists, store }: ReturnType<typeof setup>,
  row: number,
  beside: Track | null,
) {
  const state = atom({ track: null, state: 'stopped' as const, position: 0, canSeek: false });
  const point = startResumePoint(store, { state, addressed: Promise.resolve() }, host.fb);
  onTestFinished(point.dispose);
  await point.ready;
  const sequence = lists.items.find((item) => item.guid === SEQUENCE);
  const last = sequence && lists.tracksOf(sequence)[row];
  if (!last) throw new Error('没有这一行');
  lists.items = lists.items.map((item) => ({ ...item, isPlaying: item.guid === SEQUENCE }));
  host.emit('playback:trackChanged', { ...last, playlist: 1, playlistGuid: SEQUENCE, index: row });
  host.answer('playback.getCurrentTrackIndex', {
    success: true,
    found: false,
    playlist: null,
    playlistGuid: null,
    index: null,
  });
  if (beside)
    host.answer('playback.getCurrentTrack', { success: true, found: true, track: beside });
  else {
    host.answer('playback.getCurrentTrack', { success: true, found: false });
    host.answer('playback.getState', {
      success: true,
      state: 'stopped',
      canSeek: false,
      canPause: false,
    });
  }
}

it('下一首播放：不在序列里的曲目插到当前曲目紧后', async () => {
  const { host, store, titlesNow, playingRow } = setup(['a', 'b', 'c'], 1);
  expect(await placeInSequence(store, host.fb, [handleOf('x')], 'next')).toBe(true);
  expect(titlesNow()).toEqual(['a', 'b', 'x', 'c']);
  expect(playingRow()).toBe(1);
});

it('下一首播放：已在序列里的（含已播过的）挪到当前曲目紧后，不复制；一批按给出的顺序成一块', async () => {
  const { host, store, titlesNow, playingRow } = setup(['a', 'b', 'c', 'd', 'e'], 2);
  expect(await placeInSequence(store, host.fb, [handleOf('e'), handleOf('a')], 'next')).toBe(true);
  expect(titlesNow()).toEqual(['b', 'c', 'e', 'a', 'd']);
  expect(playingRow()).toBe(1);
});

it('连续执行下一首播放：后放的先播', async () => {
  const { host, store, titlesNow } = setup(['now', 'tail'], 0);
  await placeInSequence(store, host.fb, [handleOf('A')], 'next');
  await placeInSequence(store, host.fb, [handleOf('B'), handleOf('C')], 'next');
  expect(titlesNow()).toEqual(['now', 'B', 'C', 'A', 'tail']);
});

it('对正在播的这首执行两个命令都不做任何事', async () => {
  const { host, store, titlesNow } = setup(['a', 'b', 'c'], 1);
  expect(await placeInSequence(store, host.fb, [handleOf('b')], 'next')).toBe(true);
  expect(await placeInSequence(store, host.fb, [handleOf('b')], 'last')).toBe(true);
  expect(titlesNow()).toEqual(['a', 'b', 'c']);
  expect(host.callsTo('playlist.insertTracks')).toEqual([]);
});

it('同一首在序列里出现多次时只挪一行：当前曲目之后最近的一次，之后没有就取之前最近的一次', async () => {
  const later = setup(['x', 'a', 'now', 'b', 'x', 'c', 'x'], 2);
  await placeInSequence(later.store, later.host.fb, [handleOf('x')], 'next');
  expect(later.titlesNow()).toEqual(['x', 'a', 'now', 'x', 'b', 'c', 'x']);

  const earlier = setup(['x', 'a', 'x', 'now', 'b'], 3);
  await placeInSequence(earlier.store, earlier.host.fb, [handleOf('x')], 'last');
  expect(earlier.titlesNow()).toEqual(['x', 'a', 'now', 'b', 'x']);
});

it('一次放很多首时规则不变：已有的挪过去、没有的插入，按给出的顺序成一块', async () => {
  const titles = Array.from({ length: 30 }, (_, at) => `t${at}`);
  const { host, store, titlesNow } = setup(titles, 0);
  const fresh = Array.from({ length: 20 }, (_, at) => `x${at}`);
  const batch = ['t29', ...fresh, 't5'];
  expect(
    await placeInSequence(
      store,
      host.fb,
      batch.map((title) => handleOf(title)),
      'next',
    ),
  ).toBe(true);
  const rest = titles.slice(1).filter((title) => title !== 't29' && title !== 't5');
  expect(titlesNow()).toEqual(['t0', ...batch, ...rest]);
});

it('加入队列：不在的追加到末尾，已在的挪到末尾，先放的先播', async () => {
  const { host, store, titlesNow, playingRow } = setup(['a', 'b', 'c', 'd'], 2);
  await placeInSequence(store, host.fb, [handleOf('a'), handleOf('x')], 'last');
  await placeInSequence(store, host.fb, [handleOf('y')], 'last');
  expect(titlesNow()).toEqual(['b', 'c', 'd', 'a', 'x', 'y']);
  expect(playingRow()).toBe(1);
});

describe('宿主报不出行号，在播的列表仍是播放序列', () => {
  it('停止时：下一首播放排在续播那一行后面，加入队列接在末尾，都不写插播队列', async () => {
    const env = setup(['a', 'b', 'c'], 1);
    await loseRow(env, 1, null);
    const { host, store, queue, titlesNow } = env;
    expect(await placeInSequence(store, host.fb, [handleOf('x')], 'next')).toBe(true);
    expect(await placeInSequence(store, host.fb, [handleOf('y')], 'last')).toBe(true);
    expect(titlesNow()).toEqual(['a', 'b', 'x', 'c', 'y']);
    expect(queue.items).toEqual([]);
  });

  it('在播的是序列外的曲目时：接在最后放过的那一行后面，前面的行挪走后仍认得它', async () => {
    const env = setup(['a', 'b', 'c', 'd'], 1);
    await loseRow(env, 1, track('outside'));
    const { host, store, queue, titlesNow } = env;
    await placeInSequence(store, host.fb, [handleOf('a')], 'next');
    expect(titlesNow()).toEqual(['b', 'a', 'c', 'd']);
    await placeInSequence(store, host.fb, [handleOf('x')], 'next');
    await placeInSequence(store, host.fb, [handleOf('c')], 'last');
    expect(titlesNow()).toEqual(['b', 'x', 'a', 'd', 'c']);
    expect(queue.items).toEqual([]);
  });

  it('在播的是序列外的曲目时：对它不做任何事；最后放过的那一首留在原处，另插一行', async () => {
    const env = setup(['a', 'b', 'c'], 1);
    await loseRow(env, 1, track('outside'));
    const { host, store, titlesNow } = env;
    expect(await placeInSequence(store, host.fb, [handleOf('outside')], 'last')).toBe(true);
    expect(titlesNow()).toEqual(['a', 'b', 'c']);
    await placeInSequence(store, host.fb, [handleOf('b')], 'next');
    expect(titlesNow()).toEqual(['a', 'b', 'b', 'c']);
  });

  it('在线曲目换过音质后仍是同一首，对它不做任何事', async () => {
    const address = (id: string, quality: '320k' | 'flac') =>
      onlineAddress(1024, { platform: 'wy', id }, quality) ?? '';
    const online = (id: string, quality: '320k' | 'flac' = '320k') =>
      makeRow('Sequence', 0, { title: id, path: address(id, quality) });
    const env = setup([], 0);
    env.lists.setTracks(SEQUENCE, [online('1'), online('2'), online('3')]);
    await loseRow(env, 1, online('2', 'flac'));
    const { host, store } = env;
    await placeInSequence(store, host.fb, [address('2', '320k')], 'next');
    await placeInSequence(store, host.fb, [address('2', 'flac')], 'last');
    expect(host.callsTo('playlist.insertTracks')).toEqual([]);
    await placeInSequence(store, host.fb, [address('9', '320k')], 'next');
    expect(host.callsTo('playlist.insertTracks')).toMatchObject([{ position: 2 }]);
  });
});

it('分轨按子曲目号区分，曲目句柄（绝对路径）也认得', async () => {
  const { host, lists, store, titlesNow } = setup([], 0);
  lists.setTracks(SEQUENCE, [track('now'), track('cue', 1), track('cue', 2), track('tail')]);
  const cue2 = track('cue', 2).handle;
  await placeInSequence(store, host.fb, [cue2], 'last');
  const list = lists.items.find((item) => item.guid === SEQUENCE);
  const rows = list ? lists.tracksOf(list).map((row) => `${row.path}#${row.subsong}`) : [];
  expect(rows.at(-1)).toBe('file://E:/Music/cue.flac#2');
  expect(titlesNow()).toHaveLength(4);
});

it('路径含引号的曲目也找得到', async () => {
  const { host, lists, store } = setup([], 0);
  const quoted = makeRow('Sequence', 0, { title: 'q', path: 'http://host/a.mp3?name="Q"' });
  lists.setTracks(SEQUENCE, [track('now'), quoted, track('tail')]);
  const list = lists.items.find((item) => item.guid === SEQUENCE);
  expect(list && (await rowsOfTrack(host.fb, list.guid, quoted.path))).toEqual([1]);
  await placeInSequence(store, host.fb, [quoted.path], 'last');
  expect(list && lists.tracksOf(list).map((row) => row.path)).toEqual([
    'file://E:/Music/now.flac',
    'file://E:/Music/tail.flac',
    quoted.path,
  ]);
});

it('在播的是别的列表时退回写插播队列，列表不动，原因记进运行日志', async () => {
  resetEventLog();
  const { host, lists, queue, store, titlesNow } = setup(['a', 'b'], 0);
  const mine = lists.items[0];
  if (!mine) throw new Error('没有列表');
  lists.content.played(mine, 0);
  lists.setTracks(mine.guid, [track('m')]);
  expect(await placeInSequence(store, host.fb, [handleOf('x')], 'next')).toBe(true);
  expect(queue.items).toHaveLength(1);
  expect(titlesNow()).toEqual(['a', 'b']);
  expect(entries()).toMatchObject([{ event: 'queue.fallback', fields: { reason: 'other-list' } }]);
});

it('最后放过的那一首已不在播放序列里时退回写插播队列，原因记进运行日志', async () => {
  const env = setup(['a', 'b', 'c'], 1);
  await loseRow(env, 1, track('outside'));
  env.lists.setTracks(SEQUENCE, [track('a'), track('c')]);
  resetEventLog();
  expect(await placeInSequence(env.store, env.host.fb, [handleOf('x')], 'next')).toBe(true);
  expect(env.queue.items).toHaveLength(1);
  expect(env.titlesNow()).toEqual(['a', 'c']);
  expect(entries()).toMatchObject([{ event: 'queue.fallback', fields: { reason: 'no-row' } }]);
});

it('挪动已在序列里的曲目时插入被拒：原来的行还在', async () => {
  const { host, store, titlesNow } = setup(['a', 'b', 'c', 'd'], 1);
  host.answer('playlist.insertTracks', hostFailure('PERMISSION_DENIED'));
  expect(await placeInSequence(store, host.fb, [handleOf('d')], 'next')).toBe(false);
  expect(titlesNow()).toEqual(['a', 'b', 'c', 'd']);
});

it('挪动途中调用方已经失效：这一首照样挪完，不丢也不重复', async () => {
  const { host, store, titlesNow } = setup(['a', 'b', 'c', 'd'], 1);
  let valid = true;
  const held = host.hold('playlist.removeTracks');
  const pending = placeInSequence(store, host.fb, [handleOf('d')], 'next', () => valid);
  await vi.waitFor(() => expect(held.pending).toHaveLength(1));
  valid = false;
  held.release();
  await pending;
  expect(titlesNow()).toEqual(['a', 'b', 'd', 'c']);
});

it('找行之后列表被改过，整批作罢，不按旧行号删行', async () => {
  const { host, lists, store, titlesNow } = setup(['a', 'b', 'c', 'd'], 1);
  const held = host.hold('playlist.getTracksAt');
  const pending = placeInSequence(store, host.fb, [handleOf('d')], 'next');
  await vi.waitFor(() => expect(held.pending).toHaveLength(1));
  lists.setTracks(SEQUENCE, [track('a'), track('b'), track('z'), track('c'), track('d')]);
  held.release();
  expect(await pending).toBe(false);
  expect(titlesNow()).toEqual(['a', 'b', 'z', 'c', 'd']);
});

it('按位置放：前后都有的几首挪过来成一块，撤销后各回原来的行', async () => {
  const { host, lists, store, titlesNow, playingRow } = setup(['a', 'b', 'c', 'd', 'e'], 1);
  const spot = { list: SEQUENCE, before: 3, total: 5 };
  const handles = [handleOf('e'), handleOf('x'), handleOf('a'), handleOf('b')];
  const placed = await insertInSequence(store, host.fb, handles, spot);
  // 正在播的 b 留在原处
  expect(titlesNow()).toEqual(['b', 'c', 'e', 'x', 'a', 'd']);
  expect(playingRow()).toBe(0);
  if (!placed || placed === 'busy') throw new Error('没有放成');
  expect(placed).toMatchObject({ guid: SEQUENCE, start: 2, count: 3 });
  const done = await revertInsert(host.fb, placed, lists.versionOf(SEQUENCE));
  expect(done.success).toBe(true);
  expect(titlesNow()).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(playingRow()).toBe(1);
});

it('按位置放：定下位置之后序列变过时放到末尾；位置在插播队列里时插进插播队列', async () => {
  const { host, queue, store, titlesNow } = setup(['a', 'b', 'c'], 0);
  await insertInSequence(store, host.fb, [handleOf('x')], {
    list: SEQUENCE,
    before: 1,
    total: 2,
  });
  expect(titlesNow()).toEqual(['a', 'b', 'c', 'x']);
  queue.set([track('p'), track('q')]);
  const placed = await insertInSequence(store, host.fb, [handleOf('y')], {
    list: null,
    before: 1,
    total: 2,
  });
  expect(placed).toMatchObject({ guid: null, count: 1 });
  expect(titlesNow()).toHaveLength(4);
  expect(queue.titles()).toHaveLength(3);
  expect(queue.titles()[0]).toBe('p');
  expect(queue.titles()[2]).toBe('q');
});
