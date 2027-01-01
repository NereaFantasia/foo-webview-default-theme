// @vitest-environment jsdom
import { useAtomValue } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { startLocale } from '../../../../src/i18n/locale.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { PageEntryContext } from '../../../../src/nav/usePageSnapshot.ts';
import { motionCoversKey, startMotionCovers } from '../../../../src/covers/motionCover.ts';
import { FavoritesPage } from '../../../../src/library/favorites/FavoritesPage.tsx';
import { HomeContext } from '../../../../src/library/home/homeContext.ts';
import { OnlineListPage } from '../../../../src/library/online/OnlineListPage.tsx';
import { idleElsewhere } from '../../../fixtures/elsewhere.ts';
import { onlinePlayKey } from '../../../../src/library/search/online/onlinePlay.ts';
import { placeOf } from '../../../../src/nav/objectRef.ts';
import { objectOpenerKey } from '../../../../src/nav/objectOpener.ts';
import { onlineListSubject } from '../../../../src/nav/places.ts';
import { historyAtom, historyKey, startNavHistory } from '../../../../src/nav/navHistory.ts';
import { accountFavoritesKey } from '../../../../src/playback/accountFavorites.ts';
import { appleMusicKey } from '../../../../src/playback/appleMusic.ts';
import { musicClientKey } from '../../../../src/playback/musicClient.ts';
import { musicStatusKey } from '../../../../src/playback/musicStatus.ts';
import { onlineListsKey, startOnlineLists } from '../../../../src/playback/onlineLists.ts';
import { FAVORITE_KINDS, type FavoriteKind } from '../../../../src/server/musicFavorites.ts';
import type { MusicTrack } from '../../../../src/server/musicObjects.ts';
import { briefNoticeAtom } from '../../../../src/kit/briefNotice.ts';
import { AppleLibraryRemovalHost } from '../../../../src/track/AppleLibraryRemovalHost.tsx';
import { DOWNLOAD_PREFS } from '../../../../src/track/download/prefs.ts';
import { dropsKey } from '../../../../src/track/drop/drops.ts';
import {
  appleStatusSources,
  musicAlbum,
  musicArtist,
  musicPlaylist,
  musicStatusRead,
  musicTrack,
  startTestAccountFavorites,
  startTestAppleMusic,
} from '../../../fixtures/music.ts';
import { stubObjectOpener } from '../../../fixtures/objectOpenerStub.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';

const ref = (id: string) => ({ platform: 'am', id }) as const;
const ALBUM_IDS = ['旧专辑', '新专辑', '别处的专辑', '推荐专辑'];
/** 专辑的目录 ID，只有数字的才能进出资料库 */
const albumRef = (title: string) => ref(String(11 + ALBUM_IDS.indexOf(title)));
const track = (id: string, album: string) =>
  musicTrack(id, {
    ref: ref(id),
    title: `歌曲 ${id}`,
    album: { ref: albumRef(album), title: album },
    artwork: `https://example.test/${id}.jpg`,
  });
const album = (title: string) => musicAlbum(title, { ref: albumRef(title), title });
const playlist = (id: string) => musicPlaylist(id, { ref: ref(id), title: id });

/** 资料库里的条目，与各自的添加时间；专辑另有一张读不出，平台报的总数比条目多 */
const LIBRARY = {
  track: [track('1', '旧专辑'), track('2', '旧专辑'), track('3', '新专辑')].map((item) => ({
    item,
    addedAt: null,
  })),
  album: [
    { item: album('旧专辑'), addedAt: 1 },
    { item: album('新专辑'), addedAt: 3 },
  ],
  artist: [{ item: musicArtist('艺人', { ref: ref('艺人') }), addedAt: null }],
  playlist: [
    { item: playlist('歌单'), addedAt: 2, created: true },
    // 平台自带的那张：资料库里的 ID，不是账号建的，不报首数
    {
      item: musicPlaylist('p.liked', {
        ref: ref('p.liked'),
        title: '喜爱歌曲',
        cover: 'https://example.test/liked.jpg',
        trackCount: null,
      }),
      addedAt: 0,
    },
  ],
};
/** 喜爱的歌曲里有一首不在资料库 */
const LIKED = {
  track: [track('3', '新专辑'), track('9', '别处的专辑')].map((item) => ({ item, addedAt: null })),
  album: [LIBRARY.album[0]!],
  artist: [],
  playlist: [],
};

/** `refused` 是从资料库删除时写失败的目录 ID，`saved` 是资料库里的，`mixesPending` 让专属歌单停在读取中 */
async function open({
  refused = [],
  saved = ['1', '2', '3'],
  mixesPending = false,
}: {
  readonly refused?: readonly string[];
  readonly saved?: readonly string[];
  readonly mixesPending?: boolean;
} = {}) {
  const env = await startSceneEnv();
  env.host.answer('system.getLocale', {
    success: true,
    locale: 'zh-CN',
    language: 'zh',
    country: 'CN',
  });
  const locale = startLocale(env.store, env.host.fb, 'en');
  onTestFinished(() => locale.dispose());
  await locale.ready;
  const history = startNavHistory(env.store);
  const sources = appleStatusSources().map((source) => ({
    ...source,
    capabilities: { ...source.capabilities, favorites: FAVORITE_KINDS, library: FAVORITE_KINDS },
  }));
  const unliked: string[] = [];
  const account = startTestAccountFavorites(env.store, sources, {
    accountFavoriteKeys: async () => ({
      track: ['3', '9'],
      album: [albumRef('旧专辑').id],
      artist: [],
      playlist: [],
    }),
    accountFavorites: async <K extends FavoriteKind>(input: {
      readonly kind: K;
      readonly library?: true;
    }) => {
      const rows = (input.library ? LIBRARY : LIKED)[input.kind];
      return {
        items: rows.map((row) => ({ ...row, kind: input.kind })),
        nextCursor: null,
        total: rows.length + (input.library && input.kind === 'album' ? 1 : 0),
      } as never;
    },
    setAccountFavorite: async (_, input) => void unliked.push(input.id),
  });
  const apple = startTestAppleMusic(env.store, saved, refused);
  const played: string[][] = [];
  env.bind(
    bindService(historyKey, history),
    bindService(accountFavoritesKey, account),
    bindService(appleMusicKey, apple.service),
    bindService(musicStatusKey, {
      state: atom(musicStatusRead(sources)),
      refresh() {},
      apply() {},
      reconnect: () => Promise.resolve(),
      dispose() {},
    }),
    bindService(onlinePlayKey, {
      play: async (tracks: readonly MusicTrack[]) => {
        played.push(tracks.map((item) => item.ref.id));
        return true;
      },
    } as never),
    // 拖动、列表与后端客户端这里用不到，只要在场
    bindService(dropsKey, {} as never),
    bindService(
      motionCoversKey,
      startMotionCovers(env.store, { lists: { lists: atom(new Map()), want: () => () => {} } }),
    ),
    bindService(
      onlineListsKey,
      startOnlineLists(env.store, {
        savedList: async () => null,
        // 目录里的旧专辑有三首，比资料库里的多一首
        list: async () =>
          ({
            owner: { ...album('旧专辑'), trackCount: 3 },
            items: ['1', '2', '8'].map((id) => track(id, '旧专辑')),
            nextCursor: null,
            discardedCount: 0,
          }) as never,
      }),
    ),
    bindService(objectOpenerKey, {
      ...stubObjectOpener(),
      open: async (target) => {
        const place = placeOf(target);
        if (place) history.navigate(place);
        return 'done';
      },
    }),
    bindService(musicClientKey, {} as never),
    idleElsewhere(),
  );
  const cards = [
    { kind: 'playlist', playlist: playlist('pl.pm-1'), reason: null, artists: '甲、乙' },
    { kind: 'playlist', playlist: playlist('pl.other'), reason: '推荐' },
    { kind: 'album', album: album('推荐专辑'), reason: null },
  ];
  const home = {
    busy: atom(false),
    online: { forYouOf: () => forYou, loadForYou() {} },
  };
  const ready = { status: 'ready', items: cards };
  const forYou = atom(mixesPending ? { status: 'loading', items: [] } : ready);
  function Page() {
    const { place, entry } = useAtomValue(historyAtom);
    return (
      <PageEntryContext value={entry}>
        {place.id === 'favorites' && <FavoritesPage place={place} />}
        {place.id === 'onlineList' && <OnlineListPage place={place} />}
      </PageEntryContext>
    );
  }
  history.navigate({ id: 'favorites' });
  const view = env.mount(
    <HomeContext value={home as never}>
      <Page />
      <AppleLibraryRemovalHost />
    </HomeContext>,
  );
  await act(() => flush());
  const press = async (target: Element | null | undefined) => {
    if (!(target instanceof HTMLElement)) throw new Error('没有这个键');
    act(() => target.click());
    await act(() => flush());
  };
  const button = (name: string) =>
    [...view.querySelectorAll('button')].find(
      (item) => (item.getAttribute('aria-label') ?? item.textContent) === name,
    );
  return {
    ...env,
    history,
    view,
    played,
    apple,
    unliked,
    press,
    button,
    deliverMixes: () =>
      act(async () => {
        env.store.set(forYou, ready);
        await flush();
      }),
    title: () => view.querySelector('h1')?.textContent,
    onHome: () => view.querySelector('[data-library-home]') !== null,
    entries: () => [...view.querySelectorAll('nav button')].map((item) => item.textContent),
  };
}

describe('收藏页里的 Apple Music 资料库', () => {
  beforeEach(() => {
    // 竖卡一排量到宽度才画。jsdom 不排版，两种量法都给同一个宽度
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 800, 600),
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly report: (entries: unknown[]) => void) {}
        observe() {
          // 真的观察器也是排版之后才报
          queueMicrotask(() =>
            act(() => this.report([{ contentRect: { width: 800, height: 600 } }])),
          );
        }
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    Element.prototype.scrollTo = () => {};
    // jsdom 没有动画：换类的过渡与菜单的进退场给一个立刻播完的
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: () => ({
        finished: Promise.resolve(),
        onfinish: null,
        playState: 'finished',
        cancel() {},
        finish() {},
        pause() {},
        play() {},
        persist() {},
        commitStyles() {},
        addEventListener() {},
        removeEventListener() {},
      }),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, 'animate');
    Reflect.deleteProperty(Element.prototype, 'scrollTo');
  });

  it('首页列出各类的实际条数，专辑与歌单按添加时间混排，自带与专属的歌单照平台的名称与封面', async () => {
    const { view, title, entries } = await open();
    expect(title()).toBe('收藏');
    // 平台报 3 张专辑，读得出 2 张
    expect(entries()).toEqual(['歌曲3', '专辑2', '艺人1', '歌单2']);
    const tiles = [...view.querySelectorAll('[data-online-tile]')].map((item) => item.textContent);
    expect(tiles.map((text) => text?.match(/^(新专辑|歌单|旧专辑|喜爱歌曲)/)?.[0])).toEqual([
      '新专辑',
      '歌单',
      '旧专辑',
      '喜爱歌曲',
    ]);
    expect(tiles[2]).toContain('2 首');
    const cards = [...view.querySelectorAll('[data-library-home] [data-home-item]')];
    expect(cards.map((item) => item.getAttribute('data-home-item'))).toEqual([
      'p.liked',
      'pl.pm-1',
    ]);
    // 首数是账号里喜爱的歌曲数，含不在资料库里的
    expect(cards[0]?.textContent).toContain('喜爱歌曲2 首');
    expect(
      new Set([...(cards[0]?.querySelectorAll('img') ?? [])].map((image) => image.src)).size,
    ).toBe(1);
  });

  it('专属歌单还没读到时，「喜爱歌曲」后面留着占位，读到后换成歌单卡', async () => {
    const { view, deliverMixes } = await open({ mixesPending: true });
    const rail = '[data-library-home] [data-home-rail="library-cards"]';
    const cells = () => view.querySelectorAll(`${rail} [role="listitem"]`);
    const cards = () =>
      [...view.querySelectorAll(`${rail} [data-home-item]`)].map((item) =>
        item.getAttribute('data-home-item'),
      );
    expect(cards()).toEqual(['p.liked']);
    expect(cells()).toHaveLength(5);
    await deliverMixes();
    expect(cards()).toEqual(['p.liked', 'pl.pm-1']);
    expect(cells()).toHaveLength(2);
  });

  it('「仅喜爱」列出全部喜爱的歌曲，含不在资料库里的；后退回首页，再进别的类看全部', async () => {
    const { view, history, played, press, button, title, onHome } = await open();
    await press(view.querySelectorAll('nav button')[0]);
    expect(title()).toBe('收藏歌曲3');
    await press(button('播放全部'));
    expect(played.at(-1)).toEqual(['1', '2', '3']);

    await press(button('仅喜爱'));
    expect(title()).toBe('收藏歌曲2');
    expect(button('仅喜爱')?.getAttribute('aria-pressed')).toBe('true');
    await press(button('播放全部'));
    expect(played.at(-1)).toEqual(['3', '9']);

    act(() => void history.back());
    await act(() => flush());
    expect(onHome()).toBe(true);
    await press(view.querySelectorAll('nav button')[1]);
    expect(title()).toBe('收藏专辑2');
    expect(button('仅喜爱')?.getAttribute('aria-pressed')).toBe('false');
    // 标题的前半回首页
    await press(view.querySelector('h1 button'));
    expect(onHome()).toBe(true);
  });

  /** 曲目表按视口渲染，jsdom 量出的宽高都是 0 */
  function showRows() {
    for (const [target, name] of [
      [HTMLElement.prototype, 'offsetWidth'],
      [HTMLElement.prototype, 'offsetHeight'],
      [Element.prototype, 'clientWidth'],
      [Element.prototype, 'clientHeight'],
    ] as const)
      vi.spyOn(target as HTMLElement, name, 'get').mockReturnValue(800);
  }
  /** 在歌曲页选中全部三首，按下选区操作里的「从资料库删除」 */
  async function removeAll(page: Awaited<ReturnType<typeof open>>) {
    showRows();
    await page.press(page.view.querySelectorAll('nav button')[0]);
    const rows = [...page.view.querySelectorAll('[role="option"]')];
    expect(rows).toHaveLength(3);
    for (const row of rows)
      act(() => {
        for (const type of ['mousedown', 'mouseup', 'click'])
          row.dispatchEvent(
            new MouseEvent(type, { bubbles: true, cancelable: true, ctrlKey: true }),
          );
      });
    await page.press(page.button('从资料库删除'));
  }
  const dialogButton = (name: string) =>
    [...document.querySelectorAll('[role="alertdialog"] button')].find(
      (item) => item.textContent === name,
    );

  it('批量从资料库删除先确认；确认后逐首删除，喜爱过的一并撤销，行留在页里', async () => {
    const page = await open();
    await removeAll(page);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      '从资料库删除 3 首歌曲？',
    );
    await page.press(dialogButton('取消'));
    expect(page.apple.writes).toEqual([]);
    await page.press(page.button('从资料库删除'));
    await page.press(dialogButton('从资料库删除'));
    expect(page.apple.writes).toEqual(
      ['1', '2', '3'].map((id) => ({ kind: 'songs', id, on: false })),
    );
    expect(page.unliked).toEqual(['3']);
    expect(page.view.querySelectorAll('[role="option"]')).toHaveLength(3);
    expect(page.view.querySelectorAll('[aria-label="添加到资料库"]')).toHaveLength(3);
  });

  it('批量删除中途失败时停下，已删的保持删除，提示其余未删除', async () => {
    const page = await open({ refused: ['2'] });
    await removeAll(page);
    await page.press(dialogButton('从资料库删除'));
    expect(page.apple.writes).toHaveLength(2);
    expect(page.view.querySelectorAll('[aria-label="添加到资料库"]')).toHaveLength(1);
    expect(page.store.get(briefNoticeAtom)?.text).toBe('appleLibrary.removeStopped');
    expect(page.store.get(page.apple.service.library.failed)).toBe(false);
  });

  it('从资料库删除的专辑留在首页与专辑页，图块变淡，加回来后恢复', async () => {
    const { view, apple, press } = await open();
    const faded = () =>
      [...view.querySelectorAll('[data-removed] [data-online-tile]')].map(
        (item) => item.textContent?.match(/^(新专辑|旧专辑)/)?.[0],
      );
    const set = (on: boolean) =>
      act(async () => void (await apple.service.library.set('albums', albumRef('旧专辑').id, on)));
    // 只收了一部分的专辑，平台也答不在资料库
    apple.service.library.want('albums', albumRef('新专辑').id);
    await act(() => flush());
    expect(faded()).toEqual([]);
    await set(false);
    expect(faded()).toEqual(['旧专辑']);
    await press(view.querySelectorAll('nav button')[1]);
    expect(faded()).toEqual(['旧专辑']);
    await set(true);
    expect(faded()).toEqual([]);
  });

  it('从资料库打开只收了一部分的专辑：标出没收的曲目，写收了几首，加进去后恢复；从别处打开照旧', async () => {
    const { view, history, press } = await open({ saved: ['1', '2'] });
    showRows();
    const muted = () =>
      [...view.querySelectorAll('[data-muted] [data-detail-track-title]')].map(
        (item) => item.textContent,
      );
    const count = () => view.querySelector('[data-detail-facts]')?.textContent;
    // 专辑页的行不画勾，加号只出在没收的曲目上
    const rowKeys = (label: string) =>
      view.querySelectorAll(`[role="option"] [aria-label="${label}"]`).length;
    await press(view.querySelectorAll('nav button')[1]);
    const tile = [...view.querySelectorAll('[data-online-tile]')].find((item) =>
      item.textContent?.startsWith('旧专辑'),
    );
    await press(tile?.querySelector('button'));
    expect(muted()).toEqual(['歌曲 8']);
    expect(count()).toContain('资料库中有 2 首，共 3 首');
    expect([rowKeys('添加到资料库'), rowKeys('已在资料库中')]).toEqual([1, 0]);

    act(() =>
      history.navigate({
        id: 'onlineList',
        subject: onlineListSubject({ kind: 'album', ref: albumRef('旧专辑'), title: '旧专辑' }),
      }),
    );
    await act(() => flush());
    expect(muted()).toEqual([]);
    expect(count()).not.toContain('资料库');
    expect([rowKeys('添加到资料库'), rowKeys('已在资料库中')]).toEqual([0, 0]);

    act(() => void history.back());
    await act(() => flush());
    expect(muted()).toEqual(['歌曲 8']);
    await press(view.querySelector('[data-muted] [aria-label="添加到资料库"]'));
    expect(muted()).toEqual([]);
    expect(count()).not.toContain('资料库');
  });

  it('下载功能开着才有「已下载」，进去只列已下载的歌曲，关掉后列出全部', async () => {
    const { store, view, press, button, entries, title } = await open();
    expect(entries()).toHaveLength(4);
    act(() => void DOWNLOAD_PREFS.set(store, { ...store.get(DOWNLOAD_PREFS.atom), enabled: true }));
    expect(entries().at(-1)).toBe('已下载0');
    await press([...view.querySelectorAll('nav button')].at(-1));
    expect(title()).toBe('收藏歌曲3');
    expect(view.textContent).toContain('没有匹配的内容');
    await press(button('已下载'));
    expect(view.textContent).not.toContain('没有匹配的内容');
  });
});
