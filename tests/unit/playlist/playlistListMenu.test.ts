import { describe, expect, it, vi } from 'vitest';
import { playlistListMenu } from '../../../src/playlist/playlistListMenu.ts';
import { NO_GROUPS } from '../../../src/playlist/groups/playlistGroups.ts';
import { GROUP_MODES, type GroupChoice } from '../../../src/playlist/sortPatterns.ts';

const GUID = '{00000000-0000-0000-0000-000000000001}';
const RUNS = [{ start: 0, count: 3, key: 'A' }];

function setup(
  options: {
    enabled?: boolean;
    mode?: GroupChoice;
    primary?: string;
    runs?: boolean;
    ok?: boolean;
    locked?: boolean;
  } = {},
) {
  const ok = options.ok ?? true;
  const tracks = {
    shuffle: vi.fn(async () => ok),
    reverse: vi.fn(async () => ok),
  };
  const groups = {
    setEnabled: vi.fn(),
    setMode: vi.fn(async () => {}),
    collapseAll: vi.fn(),
    expandAll: vi.fn(),
  };
  const onReordered = vi.fn();
  const openPattern = vi.fn();
  const menu = playlistListMenu({
    guid: GUID,
    prefs: {
      enabled: options.enabled ?? true,
      mode: options.mode ?? 'albumArtistAlbumDisc',
      custom: { primary: options.primary ?? '', secondary: '' },
    },
    groupsState: { ...NO_GROUPS, runs: options.runs === false ? [] : RUNS },
    groups,
    tracks,
    ...(options.locked === undefined ? {} : { locked: options.locked }),
    onReordered,
    openPattern,
  });
  return { menu, tracks, groups, onReordered, openPattern };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('playlistListMenu', () => {
  it('随机与反向交给曲目命令，宿主办成了才收列头的排序记号', async () => {
    const { menu, tracks, onReordered } = setup();
    menu.reorder?.shuffle();
    menu.reorder?.reverse();
    await flush();
    expect(tracks.shuffle).toHaveBeenCalledWith(GUID);
    expect(tracks.reverse).toHaveBeenCalledWith(GUID);
    expect(onReordered).toHaveBeenCalledTimes(2);
  });

  it('宿主没排成时不收列头的排序记号', async () => {
    const { menu, onReordered } = setup({ ok: false });
    menu.reorder?.shuffle();
    menu.reorder?.reverse();
    await flush();
    expect(onReordered).not.toHaveBeenCalled();
  });

  it('按自定义字符串排序打开排序串对话框；锁定列表的重排置灰，也不执行', () => {
    const open = setup();
    open.menu.reorder?.sortByPattern();
    expect(open.openPattern).toHaveBeenCalledWith('sort');
    const { menu, tracks, openPattern } = setup({ locked: true });
    expect(menu.reorder?.disabled).toBe(true);
    menu.reorder?.shuffle();
    menu.reorder?.reverse();
    menu.reorder?.sortByPattern();
    expect(tracks.shuffle).not.toHaveBeenCalled();
    expect(tracks.reverse).not.toHaveBeenCalled();
    expect(openPattern).not.toHaveBeenCalled();
  });

  it('分组段：六档之后是自定义字符串，选一档交给分组服务；分组关着时一并打开', () => {
    const { menu, groups } = setup({ mode: 'artist', enabled: false });
    expect(menu.groups?.mode).toBe('artist');
    expect(menu.groups?.modes.map((mode) => mode.id)).toStrictEqual([
      ...GROUP_MODES.map((mode) => mode.id),
      'custom',
    ]);
    expect(menu.groups?.edit).toBeUndefined();
    menu.groups?.setMode('genre');
    expect(groups.setEnabled).toHaveBeenCalledWith(true);
    expect(groups.setMode).toHaveBeenCalledWith(GUID, 'genre');
    menu.groups?.setMode('no-such-mode');
    expect(groups.setMode).toHaveBeenCalledTimes(1);
    menu.groups?.setEnabled(false);
    expect(groups.setEnabled).toHaveBeenLastCalledWith(false);
    menu.groups?.collapseAll();
    menu.groups?.expandAll();
    expect(groups.collapseAll).toHaveBeenCalledWith(GUID);
    expect(groups.expandAll).toHaveBeenCalledWith(GUID);
  });

  it('自定义字符串一档：还没有一级串时选它只打开对话框，有串时照常切换，当前是它时有编辑键', () => {
    const unset = setup({ enabled: false });
    unset.menu.groups?.setMode('custom');
    expect(unset.openPattern).toHaveBeenCalledWith('group');
    expect(unset.groups.setMode).not.toHaveBeenCalled();
    expect(unset.groups.setEnabled).not.toHaveBeenCalled();
    const set = setup({ primary: '%album%' });
    set.menu.groups?.setMode('custom');
    expect(set.groups.setMode).toHaveBeenCalledWith(GUID, 'custom');
    const current = setup({ mode: 'custom', primary: '%album%' });
    current.menu.groups?.edit?.();
    expect(current.openPattern).toHaveBeenCalledWith('group');
  });

  it('分组关着、或游程还没到时，全部折叠与展开置灰', () => {
    expect(setup().menu.groups?.canCollapse).toBe(true);
    expect(setup({ enabled: false }).menu.groups?.canCollapse).toBe(false);
    expect(setup({ runs: false }).menu.groups?.canCollapse).toBe(false);
  });
});
