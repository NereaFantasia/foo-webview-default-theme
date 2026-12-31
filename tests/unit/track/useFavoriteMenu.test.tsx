// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateAtom } from '../../../src/i18n/locale.ts';
import type { ContextMenuEntry } from '../../../src/kit/context-menu/contextMenuItems.ts';
import { bindService } from '../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import { objectFavoriteEntries } from '../../../src/library/search/online/objectFavorite.ts';
import { accountFavoritesKey } from '../../../src/playback/accountFavorites.ts';
import { appleMusicKey, startAppleMusic } from '../../../src/playback/appleMusic.ts';
import type { MusicClient } from '../../../src/playback/musicClient.ts';
import { onlineFavoritesKey, startOnlineFavorites } from '../../../src/playback/onlineFavorites.ts';
import {
  FAVORITE_KINDS,
  type AccountFavoriteKeys,
  type FavoriteKeys,
} from '../../../src/server/musicFavorites.ts';
import { mvTrackRef } from '../../../src/server/musicObjects.ts';
import { useFavoriteMenu } from '../../../src/track/useFavoriteMenu.ts';
import {
  appleStatusSources,
  musicAlbum,
  musicArtist,
  musicPlaylist,
  musicStatusSources,
  musicTrack,
  startTestAccountFavorites,
  startTestAppleMusic,
} from '../../fixtures/music.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

let host: HTMLDivElement;
let root: Root;

const EMPTY: FavoriteKeys = { track: [], album: [], artist: [], playlist: [] };
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

/**
 * 真的本地收藏与账号收藏服务，答回的后端替身记下写入。`local` 是本地收藏里收着的；
 * 给了 `account` 时网易云登录着、四类都能写回，`account` 是账号里收着的
 */
async function mount(options: {
  readonly local?: FavoriteKeys;
  readonly account?: AccountFavoriteKeys;
  /** 给了时登录着的是 Apple 账号（`account` 是账号里喜爱的），这里是资料库里的目录 ID */
  readonly library?: readonly string[];
  /** 平台能写自建歌单 */
  readonly playlists?: true;
}) {
  const store = createStore();
  const addFavorites = vi.fn<MusicClient['addFavorites']>(async (input) =>
    input.items.map((item) => ({ ref: item.ref, addedAt: 9 })),
  );
  const removeFavorites = vi.fn<MusicClient['removeFavorites']>(async (input) => input.refs.length);
  const local = startOnlineFavorites(store, {
    favoriteKeys: async () => options.local ?? EMPTY,
    favoriteList: async () => ({ items: [], nextCursor: null, total: 0 }),
    addFavorites,
    removeFavorites,
  });
  const setAccountFavorite = vi.fn<MusicClient['setAccountFavorite']>(async () => {});
  const { account } = options;
  const accountFavorites = account
    ? startTestAccountFavorites(
        store,
        options.library
          ? appleStatusSources()
          : musicStatusSources(['wy'], { nickname: '听众', vip: false }).map((source) => ({
              ...source,
              capabilities: {
                ...source.capabilities,
                favoriteWrites: FAVORITE_KINDS,
                ...(options.playlists ? { playlists: { nameLimit: 40 } } : {}),
              },
            })),
        { accountFavoriteKeys: async () => account, setAccountFavorite },
      )
    : startTestAccountFavorites(store);
  // 不给 `library` 时没装 Apple Music 模块：不发请求，菜单里也不出资料库那一项
  const apple = options.library ? startTestAppleMusic(store, options.library) : null;
  const appleMusic =
    apple?.service ??
    startAppleMusic(store, {
      client: { apple: async () => Promise.reject(new Error('unused')) },
      components: { state: atom({ status: 'unknown' as const }), refresh: () => {} },
      port: atom(null),
    });
  let menu: ReturnType<typeof useFavoriteMenu> | null = null;
  function Probe() {
    menu = useFavoriteMenu();
    return null;
  }
  act(() =>
    root.render(
      <Provider store={store}>
        <ServicesContext
          value={serviceMap([
            bindService(onlineFavoritesKey, local),
            bindService(accountFavoritesKey, accountFavorites),
            bindService(appleMusicKey, appleMusic),
          ])}
        >
          <Probe />
        </ServicesContext>
      </Provider>,
    ),
  );
  await flush();
  const entries = (): ReturnType<typeof useFavoriteMenu> => {
    if (!menu) throw new Error('菜单还没渲染');
    return menu;
  };
  return {
    entries,
    t: store.get(translateAtom),
    accountFavorites,
    addFavorites,
    removeFavorites,
    setAccountFavorite,
    libraryWrites: apple?.writes ?? [],
  };
}

function command(entries: readonly ContextMenuEntry[], id: string) {
  const found = entries
    .flatMap((entry) =>
      entry.kind === 'command' ? [entry, ...(entry.branch?.items ?? [])] : [entry],
    )
    .find((entry) => entry.id === id);
  if (found?.kind !== 'command') throw new Error(`菜单里没有命令 ${id}`);
  return found;
}

const track = (id: string) => ({ ref: musicTrack(id).ref, item: musicTrack(id) });

describe('收藏菜单', () => {
  beforeEach(() => {
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('没登录时只有「收藏」，写本地收藏', async () => {
    const m = await mount({});
    const entries = m.entries()('track', [track('1')]);
    expect(entries.map((entry) => entry.id)).toEqual(['favorite']);
    expect(command(entries, 'favorite').branch).toBeUndefined();
    command(entries, 'favorite').onSelect();
    await flush();
    expect(m.addFavorites).toHaveBeenCalledTimes(1);
  });

  it('账号自己建的歌单：收藏保存到账号时不出收藏项，别人的歌单照常', async () => {
    const m = await mount({
      account: { track: [], album: [], artist: [], playlist: [], created: ['7'] },
    });
    const playlist = (id: string) => ({ ref: musicPlaylist(id).ref, item: musicPlaylist(id) });
    expect(m.entries()('playlist', [playlist('7')])).toEqual([]);
    const other = m.entries()('playlist', [playlist('8')]);
    expect(other.map((entry) => entry.id)).toEqual(['favorite']);
    expect(command(other, 'favorite').branch?.id).toBe('favorite-in');
  });

  it('平台能写自建歌单时，曲目另出一项打开对话框，不展开「收藏到」；MV 与专辑仍是展开', async () => {
    const m = await mount({
      playlists: true,
      account: { track: [], album: [], artist: [], playlist: [] },
    });
    const entries = m.entries()('track', [track('1'), track('2')]);
    expect(entries.map((entry) => entry.id)).toEqual(['favorite', 'favorite-to']);
    expect(command(entries, 'favorite').branch).toBeUndefined();
    const mv = musicTrack('3', { ref: mvTrackRef({ platform: 'wy', id: '3' }) });
    expect(command(m.entries()('track', [{ ref: mv.ref, item: mv }]), 'favorite').branch?.id).toBe(
      'favorite-in',
    );
    const album = musicAlbum('4');
    expect(
      command(m.entries()('album', [{ ref: album.ref, item: album }]), 'favorite').branch?.id,
    ).toBe('favorite-in');
  });

  it('收藏保存到账号时「收藏」管账号；「收藏到」标出两处各收没收，点了只动那一处', async () => {
    const m = await mount({
      local: { ...EMPTY, track: [['wy', '1', 3]] },
      account: { track: ['1'], album: [], artist: [], playlist: [] },
    });
    const entries = m.entries()('track', [track('1')]);
    expect(command(entries, 'favorite').label).toBe(m.t('favorite.remove'));
    expect(command(entries, 'favorite-in-local').checked).toBe(true);
    expect(command(entries, 'favorite-in-account').checked).toBe(true);
    command(entries, 'favorite').onSelect();
    await flush();
    expect(m.setAccountFavorite).toHaveBeenCalledWith('wy', { kind: 'track', id: '1', on: false });
    expect(m.removeFavorites).not.toHaveBeenCalled();
    command(m.entries()('track', [track('1')]), 'favorite-in-local').onSelect();
    await flush();
    expect(m.removeFavorites).toHaveBeenCalledTimes(1);
    expect(m.setAccountFavorite).toHaveBeenCalledTimes(1);
  });

  it('设置选了本地收藏，或菜单固定在本地时，「收藏」管本地收藏', async () => {
    const m = await mount({ account: { track: ['1'], album: [], artist: [], playlist: [] } });
    expect(command(m.entries()('track', [track('1')], 'local'), 'favorite').label).toBe(
      m.t('favorite.add'),
    );
    m.accountFavorites.setPlace('wy', 'local');
    command(m.entries()('track', [track('1')]), 'favorite').onSelect();
    await flush();
    expect(m.addFavorites).toHaveBeenCalledTimes(1);
    expect(m.setAccountFavorite).not.toHaveBeenCalled();
  });

  it('Apple 账号：叫喜爱与资料库；开菜单时查资料库，从资料库删除时同时撤销喜爱', async () => {
    const m = await mount({
      account: { track: [], album: ['5'], artist: [], playlist: [] },
      library: ['5'],
    });
    const album = musicAlbum('5', { ref: { platform: 'am', id: '5' } });
    // 第一次开菜单时还没查过资料库
    objectFavoriteEntries(m.entries(), album);
    await flush();
    const entries = objectFavoriteEntries(m.entries(), album);
    expect(command(entries, 'favorite').label).toBe(m.t('appleFavorite.remove'));
    expect(command(entries, 'apple-library').label).toBe(m.t('appleLibrary.remove'));
    command(entries, 'apple-library').onSelect();
    await flush();
    expect(m.libraryWrites).toEqual([{ kind: 'albums', id: '5', on: false }]);
    expect(m.setAccountFavorite).toHaveBeenCalledWith('am', { kind: 'album', id: '5', on: false });
  });

  it('专辑、歌单与艺人按种类走对应的一类，艺人写关注与关注到', async () => {
    const m = await mount({ account: { track: [], album: [], artist: ['3'], playlist: [] } });
    const artist = objectFavoriteEntries(m.entries(), musicArtist('3'));
    expect(command(artist, 'favorite').label).toBe(m.t('favorite.unfollow'));
    expect(command(artist, 'favorite').branch?.label).toBe(m.t('favorite.followIn'));
    command(objectFavoriteEntries(m.entries(), musicPlaylist('4')), 'favorite').onSelect();
    await flush();
    expect(m.setAccountFavorite).toHaveBeenCalledWith('wy', {
      kind: 'playlist',
      id: '4',
      on: true,
    });
  });
});
