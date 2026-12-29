import type { PlaylistGroupRun } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import {
  FACETS_COALESCE_MS,
  MAX_FACET_ROWS,
  startPlaylistFacets,
} from '../../../../src/playlist/filter/playlistFacets.ts';
import { startPlaylistFilter } from '../../../../src/playlist/filter/playlistFilter.ts';
import { PLAYLIST_FACETS } from '../../../../src/playlist/filter/playlistFilterPrefs.ts';
import { startPlaylistRows } from '../../../../src/playlist/playlistRows.ts';
import { startPlaylists } from '../../../../src/playback/playlists.ts';
import { linkedFacetOptions } from '../../../../src/track/filter-pane/linkedFacets.ts';
import { EMPTY_TRACK_FACETS } from '../../../../src/track/trackFacets.ts';
import { createMemoryConfigWriter } from '../../../fixtures/dataWriter.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../../fixtures/fakePlaylists.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost, type UnitHost } from '../../../fixtures/unitHost.ts';

const MAIN = guidOf(0);
const SEP = '\u001f';
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
/** 等过行服务与分面两道合并窗口，外加应答 */
const settled = () => wait(FACETS_COALESCE_MS + 400);

const run = (start: number, count: number, key: string): PlaylistGroupRun => ({
  start,
  count,
  key,
});

const key = (genres: readonly string[], artists: readonly string[], year: string) =>
  [genres.join(SEP), artists.join(SEP), year].join('\u001e');

const RUNS = [
  run(0, 3, key(['Rock', 'Pop'], ['Chia', 'Triodust'], '1998')),
  run(3, 1, key(['Jazz'], ['Chia', 'Triodust'], '1998')),
  run(4, 1, key(['Jazz'], ['Chia', 'Triodust'], '2003')),
  run(5, 1, key(['Rock'], ['Nujabes'], '2003')),
  run(6, 2, key(['Rock'], ['Nujabes'], '')),
  run(8, 2, key([], ['Nujabes'], 'May ')),
];

function answerRuns(host: UnitHost) {
  host.answer('playlist.getGroupRuns', {
    success: true,
    playlist: 0,
    playlistGuid: MAIN,
    total: 10,
    runs: RUNS,
    contentVersion: '0',
  });
}

function setup(host: UnitHost, length = 10) {
  const lists = new FakePlaylists(
    host,
    [makePlaylist(0, 'Main', { isActive: true, trackCount: length })],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(
    MAIN,
    Array.from({ length }, (_, row) => makeRow('Main', row)),
  );
  return lists;
}

async function start(host: UnitHost) {
  const store = createStore();
  const playlists = startPlaylists(store, host.fb);
  const rows = startPlaylistRows(store, { stamp: () => 0, refetch: atom(0) }, host.fb);
  const filter = startPlaylistFilter(
    store,
    { rows, stamp: () => 0 },
    host.fb,
    createMemoryConfigWriter(host.fb),
    null,
  );
  const facets = startPlaylistFacets(store, { rows, filter }, host.fb);
  rows.acquire(MAIN);
  filter.acquire(MAIN);
  await Promise.all([playlists.ready, rows.ready, filter.ready]);
  const release = facets.acquire(MAIN);
  const state = () => store.get(facets.stateOf(MAIN));
  /** 照界面的算法把每行的取值数成清单 */
  const optionsOf = (picks = EMPTY_TRACK_FACETS) =>
    linkedFacetOptions(state().index, picks, state().base, PLAYLIST_FACETS);
  return { filter, release, state, optionsOf };
}

const asked = (host: UnitHost) => host.callsTo('playlist.getGroupRuns');

describe('startPlaylistFacets', () => {
  it('流派与艺人取全部标签值，同一个值的首数相加；年代按年份归档；三栏一次取回', async () => {
    const host = installFakeHost();
    setup(host);
    answerRuns(host);
    const { state, optionsOf } = await start(host);
    await settled();
    expect(state().status).toBe('ready');
    const options = optionsOf();
    expect(options.genre).toStrictEqual([
      { name: 'Rock', count: 6 },
      { name: 'Pop', count: 3 },
      { name: 'Jazz', count: 2 },
    ]);
    // 同数的按名字排
    expect(options.artist).toStrictEqual([
      { name: 'Chia', count: 5 },
      { name: 'Nujabes', count: 5 },
      { name: 'Triodust', count: 5 },
    ]);
    // 新的年代在前，没写日期的「未知」垫底，不以四位数字开头的日期不归任何一档
    expect(options.decade).toStrictEqual([
      { name: '2000s', count: 2 },
      { name: '1990s', count: 4 },
      { name: 'unknown', count: 2 },
    ]);
    expect(asked(host)).toHaveLength(1);
  });

  it('同一行的几栏对得上：选了流派，艺人只剩带着它的', async () => {
    const host = installFakeHost();
    setup(host);
    answerRuns(host);
    const { optionsOf } = await start(host);
    await settled();
    const jazz = optionsOf({ ...EMPTY_TRACK_FACETS, genre: new Set(['Jazz']) });
    expect(jazz.artist).toStrictEqual([
      { name: 'Chia', count: 2 },
      { name: 'Triodust', count: 2 },
    ]);
    expect(jazz.genre).toHaveLength(3);
  });

  it('框里的字与预设收窄首数，勾分面不另问；认不出的高级查询沿用上一份', async () => {
    const host = installFakeHost();
    setup(host);
    answerRuns(host);
    const { filter, state, optionsOf } = await start(host);
    await settled();
    expect(state().base).toBeNull();
    filter.setInput(MAIN, { mode: 'text', text: 'Main 1', advancedText: '' });
    await settled();
    // 「Main 1」与「Main 10」
    expect([...(state().base ?? [])]).toEqual(['0', '9']);
    expect(optionsOf().genre).toStrictEqual([
      { name: 'Pop', count: 1 },
      { name: 'Rock', count: 1 },
    ]);
    const before = host.callsTo('playlist.getMatchingRows').length;
    filter.toggleFacet(MAIN, 'genre', 'Rock');
    await settled();
    // 只有表格自己那一次求值
    expect(host.callsTo('playlist.getMatchingRows')).toHaveLength(before + 1);
    expect([...(state().base ?? [])]).toEqual(['0', '9']);
    filter.setInput(MAIN, { mode: 'advanced', text: '', advancedText: 'oops' });
    await settled();
    expect([...(state().base ?? [])]).toEqual(['0', '9']);
    filter.clear(MAIN);
    await settled();
    expect(state().base).toBeNull();
  });

  it('宿主取不到时不给取值', async () => {
    const host = installFakeHost();
    setup(host);
    host.answer('playlist.getGroupRuns', hostFailure('OPERATION_FAILED'));
    const { state } = await start(host);
    await settled();
    expect(state()).toStrictEqual({ status: 'unavailable', index: [], base: null });
  });

  it('列表太大不取：游程只认相邻的行，不按这一栏排时回包随行数长', async () => {
    const host = installFakeHost();
    setup(host, MAX_FACET_ROWS + 1);
    answerRuns(host);
    const { state } = await start(host);
    await wait(FACETS_COALESCE_MS + 1500);
    expect(state()).toStrictEqual({ status: 'unavailable', index: [], base: null });
    expect(asked(host)).toHaveLength(0);
  });

  it('列表内容变了合并一个窗口后重取；放手后回到空，也不再取', async () => {
    const host = installFakeHost();
    setup(host);
    answerRuns(host);
    const { state, release } = await start(host);
    await settled();
    expect(asked(host)).toHaveLength(1);
    await host.fb.playlist.removeTracks(MAIN, [0]);
    await settled();
    expect(asked(host)).toHaveLength(2);
    release();
    await wait();
    expect(state()).toStrictEqual({ status: 'idle', index: [], base: null });
    await host.fb.playlist.removeTracks(MAIN, [0]);
    await settled();
    expect(asked(host)).toHaveLength(2);
  });
});
