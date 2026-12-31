import { createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { startLocale } from '../../../src/i18n/locale.ts';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { briefNoticeAtom } from '../../../src/kit/briefNotice.ts';
import type { AccountPlaylistWrite } from '../../../src/server/musicFavorites.ts';
import { addToPlaylists, removeFromPlaylist } from '../../../src/track/playlistWrites.ts';
import { musicPlaylist } from '../../fixtures/music.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 歌单 `a`、`b` 与它们里面的歌；`broken` 里的歌单写不进去 */
function setup(broken = new Set<string>()) {
  const store = createStore();
  startLocale(store, undefined, 'zh-CN').dispose();
  const held = new Map([
    ['a', new Set<string>()],
    ['b', new Set(['1'])],
  ]);
  const changed = vi.fn();
  const deps = {
    store,
    lists: { changed },
    accounts: {
      async writePlaylist(_platform: string, input: AccountPlaylistWrite) {
        if (input.op === 'create') {
          held.set('new', new Set());
          return { changed: [], created: musicPlaylist('new', { title: input.name }) };
        }
        if (broken.has(input.id)) throw new Error('写不进去');
        const songs = held.get(input.id) ?? new Set();
        if (input.op === 'delete') {
          held.delete(input.id);
          return { changed: [] };
        }
        const adding = input.op === 'add';
        const ids = input.tracks.filter((id) => songs.has(id) !== adding);
        for (const id of ids)
          if (adding) songs.add(id);
          else songs.delete(id);
        return { changed: ids };
      },
    },
  };
  const notice = () => {
    const shown = store.get(briefNoticeAtom);
    return shown && store.get(translateAtom)(shown.text, shown.params);
  };
  const act = async () => {
    store.get(briefNoticeAtom)?.action?.run();
    await settle();
  };
  const songs = () => Object.fromEntries([...held].map(([id, ids]) => [id, [...ids]]));
  return { deps, notice, act, songs, changed, broken };
}

const A = { id: 'a', title: '工作专注' };
const B = { id: 'b', title: '日语' };

describe('加进自建歌单', () => {
  it('写明加进了哪张、哪张里已有；撤销只去掉这次加的', async () => {
    const { deps, notice, act, songs } = setup();
    await addToPlaylists(deps, 'wy', ['1'], [A, B]);
    expect(notice()).toBe('已加入「工作专注」，「日语」中已有这首歌曲');
    expect(songs()).toEqual({ a: ['1'], b: ['1'] });
    await act();
    expect(songs()).toEqual({ a: [], b: ['1'] });
  });

  it('几首里有一部分已在歌单里时补上其余的，算作加入；撤销不动原有的', async () => {
    const { deps, notice, act, songs } = setup();
    await addToPlaylists(deps, 'wy', ['1', '2'], [B]);
    expect(notice()).toBe('已加入「日语」');
    expect(songs().b).toEqual(['1', '2']);
    await act();
    expect(songs().b).toEqual(['1']);
  });

  it('都已有时只说明，不给撤销', async () => {
    const { deps, notice } = setup();
    await addToPlaylists(deps, 'wy', ['1'], [B]);
    expect(notice()).toBe('「日语」中已有这首歌曲');
    expect(deps.store.get(briefNoticeAtom)?.action).toBeUndefined();
  });

  it('新建的歌单先建再加，撤销时连歌单一起删掉；多于两张时只写张数', async () => {
    const { deps, notice, act, songs } = setup();
    await addToPlaylists(deps, 'wy', ['2'], [{ id: null, title: '夜航' }, A, B]);
    expect(notice()).toBe('已加入 3 个歌单');
    expect(songs()).toEqual({ a: ['2'], b: ['1', '2'], new: ['2'] });
    await act();
    expect(songs()).toEqual({ a: [], b: ['1'] });
  });

  it('有一张失败时写明，重试只写失败的那张', async () => {
    const { deps, notice, act, songs, broken } = setup(new Set(['b']));
    await addToPlaylists(deps, 'wy', ['2'], [A, B]);
    expect(notice()).toBe('已加入「工作专注」，无法加入「日语」');
    broken.clear();
    await act();
    expect(notice()).toBe('已加入「日语」');
    expect(songs()).toEqual({ a: ['2'], b: ['1', '2'] });
  });
});

describe('从自建歌单里移除', () => {
  it('打开着的歌单去掉这几行，撤销时加回来并重取', async () => {
    const { deps, notice, act, songs, changed } = setup();
    const ref = { platform: 'wy', id: 'b' } as const;
    await removeFromPlaylist(deps, ref, ['1']);
    expect(songs().b).toEqual([]);
    expect(notice()).toBe('已移除 1 首');
    expect(changed).toHaveBeenLastCalledWith({ kind: 'playlist', ref }, new Set(['1']));
    await act();
    expect(songs().b).toEqual(['1']);
    expect(changed).toHaveBeenLastCalledWith({ kind: 'playlist', ref });
  });

  it('失败时写明，页面上的行不动', async () => {
    const { deps, notice, changed } = setup(new Set(['b']));
    await removeFromPlaylist(deps, { platform: 'wy', id: 'b' }, ['1']);
    expect(notice()).toBe('无法从歌单中移除歌曲');
    expect(changed).not.toHaveBeenCalled();
  });
});
