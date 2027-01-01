import type { PlaylistTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RUNS, startPlaylistGroups } from '../../../../src/playlist/groups/playlistGroups.ts';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';
import {
  migratePlaylistGroupsPrefs,
  readGroupsPrefs,
} from '../../../../src/playlist/groups/playlistGroupsPrefs.ts';
import { createDataWriter, DATA_GENERATION_PREFIX } from '../../../../src/kit/dataWrite.ts';
import { startPlaylistRows } from '../../../../src/playlist/playlistRows.ts';
import { startPlaylists } from '../../../../src/playback/playlists.ts';
import {
  DEFAULT_GROUP_MODE,
  GROUP_MODES,
  type GroupModeId,
} from '../../../../src/playlist/sortPatterns.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../../fixtures/fakePlaylists.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost, type UnitHost } from '../../../fixtures/unitHost.ts';

const MAIN = guidOf(0);
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** 等过行服务与分组两道合并窗口，外加应答 */
const coalesced = () => wait(350);

/** 专辑 A 两碟三首、专辑 B 一碟两首 */
function albumRows(): PlaylistTrack[] {
  const spec: [string, number][] = [
    ['A', 1],
    ['A', 1],
    ['A', 2],
    ['B', 1],
    ['B', 1],
  ];
  return spec.map(([album, discNumber], row) =>
    makeRow('Main', row, { album, albumArtist: 'Artist', discNumber }),
  );
}

function memoryStorage(initial: Record<string, string> = {}): PrefStorage & {
  readonly data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function setup(host: UnitHost) {
  const lists = new FakePlaylists(
    host,
    [makePlaylist(0, 'Main', { isActive: true, trackCount: 5 })],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(MAIN, albumRows());
  return lists;
}

async function start(host: UnitHost, storage: PrefStorage | null = memoryStorage()) {
  const store = createStore();
  const playlists = startPlaylists(store, host.fb);
  const rows = startPlaylistRows(store, { stamp: () => 0, refetch: atom(0) }, host.fb);
  const groups = startPlaylistGroups(store, { rows, storage }, host.fb);
  rows.acquire(MAIN);
  const release = groups.acquire(MAIN);
  await Promise.all([playlists.ready, rows.ready, groups.ready]);
  await coalesced();
  const state = () => store.get(groups.stateOf(MAIN));
  return { store, rows, groups, release, state };
}

const keys = (runs: readonly { readonly key: string }[]) => runs.map((run) => run.key);
const modeOf = (id: GroupModeId) => GROUP_MODES.find((mode) => mode.id === id);
const NO_CUSTOM = { primary: '', secondary: '' };
const V2 = 'default-theme.playlist-groups.v2';
const V1 = 'default-theme.playlist-groups.v1';
const runCalls = (host: UnitHost) => host.callsTo('playlist.getGroupRuns');

describe('startPlaylistGroups', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('行取回后按缺省依据取游程，两侧总数一致才落位', async () => {
    const host = installFakeHost();
    setup(host);
    const { state } = await start(host);
    expect(keys(state().runs)).toStrictEqual(['A | Artist', 'B | Artist']);
    expect(state().runs[0]?.sub).toStrictEqual([
      { start: 0, count: 2, key: '1' },
      { start: 2, count: 1, key: '2' },
    ]);
    expect(state()).toMatchObject({ total: 5, loading: false, failure: null });
    expect(runCalls(host)[0]).toMatchObject({
      playlistGuid: MAIN,
      patterns: modeOf(DEFAULT_GROUP_MODE)?.patterns,
    });
  });

  it('挂上就取第一份游程，不等行服务的第一页、也不等合并窗口', async () => {
    const host = installFakeHost();
    setup(host);
    const store = createStore();
    const playlists = startPlaylists(store, host.fb);
    const rows = startPlaylistRows(store, { stamp: () => 0, refetch: atom(0) }, host.fb);
    const groups = startPlaylistGroups(store, { rows, storage: memoryStorage() }, host.fb);
    await Promise.all([playlists.ready, rows.ready, groups.ready]);
    const pages = host.hold('playlist.getTracks');
    rows.acquire(MAIN);
    groups.acquire(MAIN);
    await wait(20);
    expect(store.get(rows.stateOf(MAIN)).status).toBe('loading');
    expect(runCalls(host)).toHaveLength(1);
    expect(store.get(groups.stateOf(MAIN)).loading).toBe(true);
    pages.release();
    await coalesced();
    expect(keys(store.get(groups.stateOf(MAIN)).runs)).toStrictEqual(['A | Artist', 'B | Artist']);
    // 行的第一页到了不算内容变化，不再重取
    expect(runCalls(host)).toHaveLength(1);
  });

  it('合并窗口里的几次内容变化只重取一次', async () => {
    const host = installFakeHost();
    setup(host);
    await start(host);
    const before = runCalls(host).length;
    host.emit('playlist:itemsReordered', {
      playlistGuid: guidOf(0),
      playlist: 0,
      count: 5,
      contentVersion: '1',
    });
    host.emit('playlist:itemsReordered', {
      playlistGuid: guidOf(0),
      playlist: 0,
      count: 5,
      contentVersion: '1',
    });
    await coalesced();
    expect(runCalls(host)).toHaveLength(before + 1);
  });

  it('两侧总数一直对不上：重取两次后退回扁平，不当成错误提示', async () => {
    const host = installFakeHost();
    setup(host);
    host.answer('playlist.getGroupRuns', {
      playlistGuid: guidOf(0),
      success: true,
      playlist: 0,
      total: 99,
      runs: [],
      contentVersion: '1',
    });
    const { state } = await start(host);
    await coalesced();
    expect(runCalls(host)).toHaveLength(3);
    expect(state()).toMatchObject({ runs: [], loading: false, failure: null });
  });

  it('组数超过上限、宿主答失败时退回扁平并说明原因；列表已不在时不提示', async () => {
    const host = installFakeHost();
    const lists = setup(host);
    const count = MAX_RUNS + 1;
    lists.setTracks(
      MAIN,
      Array.from({ length: count }, (_, row) => makeRow('Main', row)),
    );
    lists.content.setRuns(
      MAIN,
      Array.from({ length: count }, (_, at) => ({ start: at, count: 1, key: `${at}` })),
    );
    const { state, groups } = await start(host);
    expect(state()).toMatchObject({ runs: [], failure: 'tooMany' });
    host.answer('playlist.getGroupRuns', hostFailure('INTERNAL_ERROR'));
    groups.retry(MAIN);
    await coalesced();
    expect(state()).toMatchObject({ runs: [], failure: 'unavailable', loading: false });
    host.answer('playlist.getGroupRuns', hostFailure('NOT_FOUND'));
    groups.retry(MAIN);
    await coalesced();
    expect(state().failure).toBeNull();
  });

  it('折叠按组键切换；重取只丢已经不在的键，折叠全部与展开全部只作用在一级组', async () => {
    const host = installFakeHost();
    const lists = setup(host);
    const { groups, state } = await start(host);
    groups.toggleCollapsed(MAIN, 'A | Artist');
    expect([...state().collapsed]).toStrictEqual(['A | Artist']);
    groups.toggleCollapsed(MAIN, 'A | Artist');
    expect(state().collapsed.size).toBe(0);
    groups.collapseAll(MAIN);
    expect([...state().collapsed]).toStrictEqual(['A | Artist', 'B | Artist']);
    // 删掉 B 的两首：B 的键不在了，A 的折叠留着
    await host.fb.playlist.removeTracks(MAIN, [3, 4]);
    await coalesced();
    expect(lists.items[0]?.trackCount).toBe(3);
    expect([...state().collapsed]).toStrictEqual(['A | Artist']);
    groups.expandAll(MAIN);
    expect(state().collapsed.size).toBe(0);
  });

  it('关掉分组一次也不取；再打开取一次；开关与依据落盘，坏的存档按缺省', async () => {
    const host = installFakeHost();
    setup(host);
    const storage = memoryStorage();
    const { groups, state, store } = await start(host, storage);
    const before = runCalls(host).length;
    groups.setEnabled(false);
    expect(state()).toMatchObject({ runs: [], loading: false });
    host.emit('playlist:itemsReordered', {
      playlistGuid: guidOf(0),
      playlist: 0,
      count: 5,
      contentVersion: '1',
    });
    await coalesced();
    expect(runCalls(host)).toHaveLength(before);
    groups.setEnabled(true);
    await coalesced();
    expect(runCalls(host)).toHaveLength(before + 1);
    expect(store.get(groups.prefsAtom)).toStrictEqual({
      enabled: true,
      mode: DEFAULT_GROUP_MODE,
      custom: NO_CUSTOM,
    });
    groups.setEnabled(false);
    expect(readGroupsPrefs(storage)).toStrictEqual({
      enabled: false,
      mode: DEFAULT_GROUP_MODE,
      custom: NO_CUSTOM,
    });
    const fallback = { enabled: true, mode: DEFAULT_GROUP_MODE, custom: NO_CUSTOM };
    expect(readGroupsPrefs(memoryStorage({ [V2]: '{bad' }))).toStrictEqual(fallback);
    expect(
      readGroupsPrefs(memoryStorage({ [V2]: '{"enabled":"no","mode":42,"custom":[]}' })),
    ).toStrictEqual(fallback);
    // 自定义一档没有一级串时按缺省档，留着的二级串不丢
    expect(
      readGroupsPrefs(
        memoryStorage({ [V2]: '{"mode":"custom","custom":{"primary":" ","secondary":"%genre%"}}' }),
      ),
    ).toStrictEqual({ ...fallback, custom: { primary: ' ', secondary: '%genre%' } });
  });

  it('换依据：先按这一档重排宿主列表再取游程，清掉折叠并落盘；重排被拒照样换档重取', async () => {
    const host = installFakeHost();
    setup(host);
    const storage = memoryStorage();
    const { groups, state } = await start(host, storage);
    groups.collapseAll(MAIN);
    await groups.setMode(MAIN, 'albumSimple');
    expect(state().collapsed.size).toBe(0);
    await coalesced();
    const methods = host.calls.map((call) => call.method);
    expect(methods.lastIndexOf('playlist.sort')).toBeLessThan(
      methods.lastIndexOf('playlist.getGroupRuns'),
    );
    expect(host.callsTo('playlist.sort').at(-1)).toMatchObject({
      playlistGuid: MAIN,
      pattern: modeOf('albumSimple')?.sort,
    });
    expect(runCalls(host).at(-1)).toMatchObject({ patterns: ['%album%'] });
    expect(keys(state().runs)).toStrictEqual(['A', 'B']);
    expect(readGroupsPrefs(storage).mode).toBe('albumSimple');
    host.answer('playlist.sort', hostFailure('LOCKED'));
    await groups.setMode(MAIN, 'artist');
    await coalesced();
    expect(runCalls(host).at(-1)).toMatchObject({ patterns: ['%artist%'] });
  });

  it('选中当前这一档也重排：别的列表或新加的曲目让顺序对不上它时，再选一次能排回来', async () => {
    const host = installFakeHost();
    setup(host);
    const storage = memoryStorage();
    const { groups } = await start(host, storage);
    const sorts = host.callsTo('playlist.sort').length;
    const runsBefore = runCalls(host).length;
    await groups.setMode(MAIN, DEFAULT_GROUP_MODE);
    await coalesced();
    expect(host.callsTo('playlist.sort')).toHaveLength(sorts + 1);
    expect(host.callsTo('playlist.sort').at(-1)).toMatchObject({
      playlistGuid: MAIN,
      pattern: modeOf(DEFAULT_GROUP_MODE)?.sort,
    });
    expect(runCalls(host).length).toBeGreaterThan(runsBefore);
    expect(readGroupsPrefs(storage).mode).toBe(DEFAULT_GROUP_MODE);
  });

  it('自定义分组：按一级、二级串重排并取两级游程，二级留空时只有一级；没有一级串时选这一档不变', async () => {
    const host = installFakeHost();
    setup(host);
    const storage = memoryStorage();
    const { groups, store } = await start(host, storage);
    const sorts = host.callsTo('playlist.sort').length;
    await groups.setMode(MAIN, 'custom');
    expect(host.callsTo('playlist.sort')).toHaveLength(sorts);
    expect(store.get(groups.prefsAtom).mode).toBe(DEFAULT_GROUP_MODE);
    await groups.setCustom(MAIN, { primary: '%album%', secondary: '%discnumber%' });
    await coalesced();
    expect(host.callsTo('playlist.sort').at(-1)).toMatchObject({
      playlistGuid: MAIN,
      pattern: expect.stringMatching(/^%album% \| %discnumber% \| %album artist% \| /),
    });
    expect(runCalls(host).at(-1)).toMatchObject({ patterns: ['%album%', '%discnumber%'] });
    expect(readGroupsPrefs(storage)).toMatchObject({
      mode: 'custom',
      custom: { primary: '%album%', secondary: '%discnumber%' },
    });
    await groups.setCustom(MAIN, { primary: '%album%', secondary: ' ' });
    await coalesced();
    expect(runCalls(host).at(-1)).toMatchObject({ patterns: ['%album%'] });
  });

  it('切档或内容变了：在途的旧游程晚到不覆盖新的', async () => {
    const host = installFakeHost();
    setup(host);
    const { groups, state } = await start(host);
    const held = host.hold('playlist.getGroupRuns');
    host.emit('playlist:itemsReordered', {
      playlistGuid: guidOf(0),
      playlist: 0,
      count: 5,
      contentVersion: '1',
    });
    await coalesced();
    expect(held.pending).toHaveLength(1);
    const switching = groups.setMode(MAIN, 'albumSimple');
    await switching;
    await coalesced();
    expect(held.pending.length).toBeGreaterThanOrEqual(2);
    held.respond(0, {
      playlistGuid: guidOf(0),
      success: true,
      playlist: 0,
      total: 5,
      runs: [{ start: 0, count: 5, key: 'stale' }],
      contentVersion: '1',
    });
    await wait();
    expect(keys(state().runs)).toStrictEqual([]);
    held.release();
    await wait();
    expect(keys(state().runs)).toStrictEqual(['A', 'B']);
  });

  it('列表删了收起分组；放手后状态回到空，再要时从头取、折叠不留', async () => {
    const host = installFakeHost();
    const lists = setup(host);
    const { groups, state, release } = await start(host);
    groups.collapseAll(MAIN);
    release();
    await wait();
    expect(state()).toStrictEqual({
      runs: [],
      total: 0,
      loading: false,
      failure: null,
      collapsed: new Set(),
    });
    groups.acquire(MAIN);
    await coalesced();
    expect(state().collapsed.size).toBe(0);
    expect(state().runs).toHaveLength(2);
    await host.fb.playlist.remove(MAIN);
    await coalesced();
    expect(lists.items).toHaveLength(0);
    expect(state()).toMatchObject({ runs: [], failure: null, loading: false });
  });
});

/** 迁移用的存储：`unreadable` 里的键读取时抛错 */
function migrationStorage(seed: Record<string, string>, unreadable: readonly string[] = []) {
  const values = new Map(Object.entries(seed));
  const storage = {
    getItem: async (key: string) => {
      if (unreadable.includes(key)) throw new Error('读取失败');
      return values.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => void values.set(key, value),
    removeItem: async (key: string) => void values.delete(key),
  };
  const writer = createDataWriter({ storage, locks: navigator.locks, now: () => 100 });
  const prefs = { getItem: (key: string) => values.get(key) ?? null, setItem: () => {} };
  return { values, writer, read: () => readGroupsPrefs(prefs) };
}

describe('旧版分组存档的迁移', () => {
  it('v1 的各档下标换成同一档的 id，开关照旧；下标越界或不是数时按缺省档；v1 原样留着', async () => {
    const cases: [unknown, string][] = [
      ...GROUP_MODES.map((mode, index): [unknown, string] => [index, mode.id]),
      [42, DEFAULT_GROUP_MODE],
      ['artist', DEFAULT_GROUP_MODE],
    ];
    for (const [mode, expected] of cases) {
      const old = JSON.stringify({ enabled: false, mode });
      const { values, writer, read } = migrationStorage({ [V1]: old });
      expect((await migratePlaylistGroupsPrefs(writer)).success).toBe(true);
      expect(read()).toStrictEqual({ enabled: false, mode: expected, custom: NO_CUSTOM });
      expect(values.get(V1)).toBe(old);
    }
  });

  it('没有 v1 时不写新键；v1 内容损坏时按缺省迁移', async () => {
    const empty = migrationStorage({});
    expect((await migratePlaylistGroupsPrefs(empty.writer)).success).toBe(true);
    expect(empty.values.has(V2)).toBe(false);
    const broken = migrationStorage({ [V1]: '{bad' });
    await migratePlaylistGroupsPrefs(broken.writer);
    expect(broken.read()).toStrictEqual({
      enabled: true,
      mode: DEFAULT_GROUP_MODE,
      custom: NO_CUSTOM,
    });
  });

  it('v1 读不出时迁移失败，不写缺省值进新键', async () => {
    const { values, writer } = migrationStorage({ [V1]: '{"enabled":false,"mode":0}' }, [V1]);
    expect((await migratePlaylistGroupsPrefs(writer)).success).toBe(false);
    expect(values.has(V2)).toBe(false);
  });

  it('新键较新时不动；回滚的旧版后来写过 v1 时再迁一次，自定义串留着', async () => {
    const v2 = JSON.stringify({
      enabled: true,
      mode: 'custom',
      custom: { primary: '%album%', secondary: '' },
    });
    const { values, writer, read } = migrationStorage({
      [V2]: v2,
      [`${DATA_GENERATION_PREFIX}${V2}`]: '50',
      [V1]: '{"enabled":true,"mode":3}',
    });
    await migratePlaylistGroupsPrefs(writer);
    expect(values.get(V2)).toBe(v2);
    values.set(V1, '{"enabled":true,"mode":4}');
    values.set(`${DATA_GENERATION_PREFIX}${V1}`, '80');
    await migratePlaylistGroupsPrefs(writer);
    expect(read()).toStrictEqual({
      enabled: true,
      mode: 'genre',
      custom: { primary: '%album%', secondary: '' },
    });
  });
});
