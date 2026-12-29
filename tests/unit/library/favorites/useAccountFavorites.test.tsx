// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { startWindowActivity, WINDOW_AWAY_MS } from '../../../../src/host/windowActivity.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../../src/kit/useService.ts';
import { useAccountFavorites } from '../../../../src/library/favorites/useAccountFavorites.ts';
import { accountFavoritesKey } from '../../../../src/playback/accountFavorites.ts';
import {
  FAVORITE_KINDS,
  readAccountFavoriteList,
  type FavoriteKind,
} from '../../../../src/server/musicFavorites.ts';
import {
  musicAlbum,
  musicPlaylist,
  musicStatusSources,
  musicTrack,
  startTestAccountFavorites,
} from '../../../fixtures/music.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

let host: HTMLDivElement;
let root: Root;

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

describe('收藏页的账号收藏', () => {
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

  /**
   * 网易云登录着、四类都能写回，账号里收着专辑 9 与歌单 8，歌单 7 是自己建的、不在身份表里；
   * `kinds` 是这一家能读的种类，答回的请求记在 `asked`，读媒体库的记成 `library:<种类>`。
   * `library` 为真时看的是媒体库
   */
  async function mount(kind: FavoriteKind, kinds: readonly FavoriteKind[], library = false) {
    const store = createStore();
    const asked: string[] = [];
    const source = { platform: 'wy', kinds, library } as const;
    const service = startTestAccountFavorites(
      store,
      musicStatusSources(['wy'], { nickname: '听众', vip: false }).map((source) => ({
        ...source,
        capabilities: { ...source.capabilities, favoriteWrites: FAVORITE_KINDS },
      })),
      {
        accountFavoriteKeys: async () => ({ track: [], album: ['9'], artist: [], playlist: ['8'] }),
        accountFavorites: async <K extends FavoriteKind>(input: {
          readonly kind: K;
          readonly library?: true;
        }) => {
          asked.push(input.library ? `library:${input.kind}` : input.kind);
          const items =
            input.kind === 'track' && input.library
              ? ['1', '2'].map((id) => ({
                  kind: 'track',
                  item: musicTrack(id),
                  addedAt: 1,
                }))
              : input.kind === 'album'
                ? [{ kind: 'album', item: musicAlbum('9'), addedAt: 1 }]
                : input.kind === 'playlist'
                  ? [
                      { kind: 'playlist', item: musicPlaylist('7'), addedAt: null, created: true },
                      { kind: 'playlist', item: musicPlaylist('8'), addedAt: null },
                    ]
                  : [];
          const list = readAccountFavoriteList(
            { items, nextCursor: null, total: items.length },
            input.kind,
          );
          if (!list) throw new Error('应答的种类与请求不符');
          return list;
        },
        setAccountFavorite: async () => {},
      },
    );
    let result: ReturnType<typeof useAccountFavorites> = null;
    function Probe() {
      result = useAccountFavorites(source, kind);
      return null;
    }
    act(() =>
      root.render(
        <Provider store={store}>
          <ServicesContext value={serviceMap([bindService(accountFavoritesKey, service)])}>
            <Probe />
          </ServicesContext>
        </Provider>,
      ),
    );
    await flush();
    const current = (): NonNullable<ReturnType<typeof useAccountFavorites>> => {
      if (!result) throw new Error('还没读到');
      return result;
    };
    return { store, service, asked, current };
  }

  it('取消收藏的专辑还列着，记成已取消（图块变淡），收回来就不算', async () => {
    const { service, current } = await mount('album', FAVORITE_KINDS);
    expect(current().reads.album.entries).toHaveLength(1);
    expect([...current().removed]).toEqual([]);
    await act(() => service.set('album', musicAlbum('9').ref, null, false));
    expect(current().reads.album.entries).toHaveLength(1);
    expect([...current().removed]).toEqual(['9']);
    await act(() => service.set('album', musicAlbum('9').ref, musicAlbum('9'), true));
    expect([...current().removed]).toEqual([]);
  });

  it('离开窗口一阵再回来时重读，读完前照旧显示原来的', async () => {
    const { store, asked, current } = await mount('album', ['album']);
    vi.useFakeTimers({ toFake: ['Date'] });
    let focused = true;
    const page = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => focused });
    const view = new EventTarget();
    const activity = startWindowActivity(
      store,
      { refreshState: async () => {} },
      { document: page, window: view },
    );
    onTestFinished(() => {
      activity.dispose();
      vi.useRealTimers();
    });
    const focus = (value: boolean) => {
      focused = value;
      view.dispatchEvent(new Event(value ? 'focus' : 'blur'));
    };
    const before = asked.length;
    act(() => focus(false));
    vi.setSystemTime(Date.now() + WINDOW_AWAY_MS);
    act(() => focus(true));
    expect(current().reads.album.entries).toHaveLength(1);
    await flush();
    expect(asked.slice(before)).toEqual(['album']);
  });

  it('自己建的歌单不在身份表里也不算已取消（图块不变淡）；收藏的歌单取消后才算', async () => {
    const { service, current } = await mount('playlist', FAVORITE_KINDS);
    expect(current().reads.playlist.entries).toHaveLength(2);
    expect([...current().removed]).toEqual([]);
    await act(() => service.set('playlist', musicPlaylist('8').ref, null, false));
    expect([...current().removed]).toEqual(['8']);
  });

  it('一打开就读这一家能读的各类，每个页签都有个数；不能读的不去要', async () => {
    const { asked, current } = await mount('album', FAVORITE_KINDS);
    expect(asked).toEqual([...FAVORITE_KINDS]);
    expect(FAVORITE_KINDS.map((kind) => current().reads[kind].total)).toEqual([0, 1, 0, 2]);
    expect((await mount('playlist', ['playlist'])).asked).toEqual(['playlist']);
  });

  it('看媒体库时各类取自媒体库，不标已取消', async () => {
    const { asked, current } = await mount('track', ['track', 'artist'], true);
    expect(asked).toEqual(['library:track', 'library:artist']);
    expect(current().reads.track.entries.map((entry) => entry.item.ref.id)).toEqual(['1', '2']);
    expect([...current().removed]).toEqual([]);
  });
});
