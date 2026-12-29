// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindService } from '../../../src/kit/serviceKey.ts';
import type { MusicClient } from '../../../src/playback/musicClient.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import {
  FavoriteAlbumKey,
  FavoritePlaylistKey,
  FollowHeroKey,
  FollowKey,
} from '../../../src/library/detail/FavoriteObjectKeys.tsx';
import { FavoriteCell } from '../../../src/library/search/online/FavoriteCell.tsx';
import { onlineFavoritesKey, startOnlineFavorites } from '../../../src/playback/onlineFavorites.ts';
import { startOnlineTracks } from '../../../src/playback/onlineTracks.ts';
import { NowPlayingFavorite } from '../../../src/playback/now-playing/NowPlayingFavorite.tsx';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { appleMusicKey } from '../../../src/playback/appleMusic.ts';
import { FavoriteStarMark } from '../../../src/track/TitleMarks.tsx';
import { accountFavoritesKey } from '../../../src/playback/accountFavorites.ts';
import {
  FAVORITE_KINDS,
  type AccountFavoriteKeys,
  type FavoriteKeys,
} from '../../../src/server/musicFavorites.ts';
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
 * 真的收藏服务配一个记调用的后端替身；`keys` 是本地收藏里已经收着的。
 * 给了 `account` 时网易云登录着、四类都能写回，`account` 是账号里收着的
 */
async function mount(
  ui: (path: string) => React.ReactNode,
  options: {
    readonly keys?: FavoriteKeys;
    readonly path?: string;
    readonly offline?: boolean;
    readonly account?: AccountFavoriteKeys;
    /** 给了时登录着的是 Apple 账号（`account` 是账号里喜爱的），这里是资料库里的目录 ID */
    readonly library?: readonly string[];
  } = {},
) {
  const addFavorites = vi.fn<MusicClient['addFavorites']>(async (input) =>
    input.items.map((item) => ({ ref: item.ref, addedAt: 9 })),
  );
  const removeFavorites = vi.fn<MusicClient['removeFavorites']>(async (input) => input.refs.length);
  const store = createStore();
  const favorites = startOnlineFavorites(store, {
    favoriteKeys: async () => {
      if (options.offline) throw new Error('本地后端尚未连接');
      return options.keys ?? EMPTY;
    },
    favoriteList: async () => ({ items: [], nextCursor: null, total: 0 }),
    addFavorites,
    removeFavorites,
  });
  const tracks = startOnlineTracks(store, { tracks: async () => [] });
  const setAccountFavorite = vi.fn<MusicClient['setAccountFavorite']>(async () => {});
  const { account } = options;
  const accountFavorites = account
    ? startTestAccountFavorites(
        store,
        options.library
          ? appleStatusSources()
          : musicStatusSources(['wy'], { nickname: '听众', vip: false }).map((source) => ({
              ...source,
              capabilities: { ...source.capabilities, favoriteWrites: FAVORITE_KINDS },
            })),
        { accountFavoriteKeys: async () => account, setAccountFavorite },
      )
    : startTestAccountFavorites(store);
  const apple = options.library ? startTestAppleMusic(store, options.library) : null;
  const table = serviceMap([
    bindService(onlineFavoritesKey, favorites),
    bindService(accountFavoritesKey, accountFavorites),
    ...(apple ? [bindService(appleMusicKey, apple.service)] : []),
  ]);
  act(() =>
    root.render(
      <Provider store={store}>
        <ServicesContext value={table}>{ui(options.path ?? '')}</ServicesContext>
      </Provider>,
    ),
  );
  await flush();
  const libraryWrites = apple?.writes ?? [];
  return {
    store,
    favorites,
    tracks,
    addFavorites,
    removeFavorites,
    setAccountFavorite,
    libraryWrites,
    table,
  };
}

const button = (selector = 'button') => host.querySelector<HTMLButtonElement>(selector);

describe('收藏键', () => {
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

  it('播放栏的键：本地曲目与还没读到收藏时不画键', async () => {
    await mount(() => <NowPlayingFavorite path="E:\\音乐\\a.flac" />);
    expect(button()).toBeNull();
    await mount(
      () => <NowPlayingFavorite path={onlineAddress(50123, musicTrack('7').ref, '320k') ?? ''} />,
      { offline: true },
    );
    expect(button()).toBeNull();
  });

  it('播放栏的键：在线曲目有展示信息就能收，点一下收，已收藏的再点取消', async () => {
    const track = musicTrack('7');
    const path = onlineAddress(50123, track.ref, '320k') ?? '';
    const t = await mount(() => <NowPlayingFavorite path={path} />);
    act(() => t.tracks.remember([track]));
    expect(button()?.disabled).toBe(false);
    expect(button()?.hasAttribute('data-favorite')).toBe(false);
    act(() => button()?.click());
    await flush();
    expect(t.addFavorites).toHaveBeenCalledWith(
      { kind: 'track', items: [track] },
      expect.anything(),
    );
    expect(button()?.hasAttribute('data-favorite')).toBe(true);
    act(() => button()?.click());
    await flush();
    expect(t.removeFavorites).toHaveBeenCalledWith(
      { kind: 'track', refs: [track.ref] },
      expect.anything(),
    );
    expect(button()?.hasAttribute('data-favorite')).toBe(false);
  });

  it('播放栏的键：没取到展示信息的收不了（置灰），已收藏的随时能取消', async () => {
    const track = musicTrack('7');
    const path = onlineAddress(50123, track.ref, '320k') ?? '';
    await mount(() => <NowPlayingFavorite path={path} />);
    expect(button()?.disabled).toBe(true);
    const on = await mount(() => <NowPlayingFavorite path={path} />, {
      keys: { ...EMPTY, track: [['wy', '7', 3]] },
    });
    expect(button()?.disabled).toBe(false);
    act(() => button()?.click());
    await flush();
    expect(on.removeFavorites).toHaveBeenCalledTimes(1);
  });

  it('曲目表里的键：点它只收藏，不带动整行的点击', async () => {
    const track = musicTrack('1000');
    const rowClick = vi.fn();
    const t = await mount(() => (
      <div role="option" aria-selected="false" onClick={rowClick}>
        <FavoriteCell track={track} />
      </div>
    ));
    act(() => button()?.click());
    await flush();
    expect(rowClick).not.toHaveBeenCalled();
    expect(t.addFavorites).toHaveBeenCalledTimes(1);
    expect(button()?.hasAttribute('data-favorite')).toBe(true);
  });

  it('专辑页头的键与艺人名字旁的键：各收各的一类，艺人是加号与勾', async () => {
    const album = musicAlbum('9');
    const artist = musicArtist('3');
    const t = await mount(() => (
      <>
        <FavoriteAlbumKey album={album} className="header" />
        <FollowKey artist={artist} />
      </>
    ));
    const [heart, follow] = host.querySelectorAll('button');
    act(() => heart?.click());
    await flush();
    expect(t.addFavorites).toHaveBeenLastCalledWith(
      { kind: 'album', items: [album] },
      expect.anything(),
    );
    expect(follow?.hasAttribute('data-followed')).toBe(false);
    act(() => follow?.click());
    await flush();
    expect(t.addFavorites).toHaveBeenLastCalledWith(
      { kind: 'artist', items: [artist] },
      expect.anything(),
    );
    expect(host.querySelectorAll('button')[1]?.hasAttribute('data-followed')).toBe(true);
    expect(host.querySelectorAll('button')[0]?.hasAttribute('data-favorite')).toBe(true);
  });

  it('收藏保存到网易云账号时：心形显示账号里的状态，点了写账号，不动本地收藏', async () => {
    const t = await mount(
      () => (
        <>
          <FavoriteCell track={musicTrack('1')} />
          <FavoriteCell track={musicTrack('2')} />
        </>
      ),
      {
        keys: { ...EMPTY, track: [['wy', '2', 3]] },
        account: { track: ['1'], album: [], artist: [], playlist: [] },
      },
    );
    const [first, second] = host.querySelectorAll('button');
    expect(first?.hasAttribute('data-favorite')).toBe(true);
    expect(second?.hasAttribute('data-favorite')).toBe(false);
    act(() => first?.click());
    await flush();
    expect(t.setAccountFavorite).toHaveBeenCalledWith('wy', { kind: 'track', id: '1', on: false });
    expect(host.querySelector('button')?.hasAttribute('data-favorite')).toBe(false);
    expect(t.removeFavorites).not.toHaveBeenCalled();
  });

  it('Apple 专辑页头只有资料库键；喜爱过的在名字后标星，别的平台不标；艺人页头只画星', async () => {
    const am = musicAlbum('9', { ref: { platform: 'am', id: '9' } });
    const artist = musicArtist('3', { ref: { platform: 'am', id: '3' } });
    const t = await mount(
      () => (
        <>
          <FavoriteAlbumKey album={am} className="header" />
          <FavoriteStarMark kind="album" target={am.ref} />
          <FavoriteStarMark kind="album" target={musicAlbum('9').ref} />
          <FollowHeroKey artist={artist} labelled />
        </>
      ),
      {
        keys: { ...EMPTY, album: [['wy', '9', 3]] },
        account: { track: [], album: ['9'], artist: [], playlist: [] },
        library: [],
      },
    );
    const words = t.store.get(translateAtom);
    const buttons = [...host.querySelectorAll('button')];
    expect(buttons.map((key) => [key.getAttribute('aria-label'), key.textContent])).toEqual([
      [words('appleLibrary.add'), ''],
      [words('appleFavorite.add'), ''],
    ]);
    const stars = [...host.querySelectorAll('[data-favorite-mark]')];
    expect(stars.map((star) => star.getAttribute('aria-label'))).toEqual([
      words('appleFavorite.on'),
    ]);
    act(() => buttons[0]?.click());
    await flush();
    expect(t.libraryWrites).toEqual([{ kind: 'albums', id: '9', on: true }]);
  });

  it('Apple 曲目行：资料库记号在前，喜爱键是星', async () => {
    const track = musicTrack('12', { ref: { platform: 'am', id: '12' } });
    const t = await mount(() => <FavoriteCell track={track} />, {
      account: { track: ['12'], album: [], artist: [], playlist: [] },
      library: ['12'],
    });
    const words = t.store.get(translateAtom);
    const added = host.querySelector('[role="img"]');
    expect(added?.getAttribute('aria-label')).toBe(words('appleLibrary.added'));
    expect(button()?.getAttribute('aria-label')).toBe(words('appleFavorite.remove'));
    expect(added?.compareDocumentPosition(button() as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('收藏保存到网易云账号时：账号自己建的歌单页头不画心形，别人的歌单照常', async () => {
    await mount(
      () => (
        <>
          <FavoritePlaylistKey playlist={musicPlaylist('7')} className="header" />
          <FavoritePlaylistKey playlist={musicPlaylist('8')} className="header" />
        </>
      ),
      { account: { track: [], album: [], artist: [], playlist: ['8'], created: ['7'] } },
    );
    const hearts = host.querySelectorAll('button');
    expect(hearts).toHaveLength(1);
    expect(hearts[0]?.hasAttribute('data-favorite')).toBe(true);
  });
});
