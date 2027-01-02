// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ContextMenuEntry } from '../../../../../src/kit/context-menu/contextMenuItems.ts';
import { briefNoticeAtom } from '../../../../../src/kit/briefNotice.ts';
import { bindService } from '../../../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../../../src/kit/useService.ts';
import {
  useArtistSupplement,
  useExtraAlbums,
} from '../../../../../src/library/online/useArtistSupplement.ts';
import { useFindElsewhere } from '../../../../../src/library/search/online/useFindElsewhere.ts';
import {
  useAlbumSupplement,
  useSearchSupplement,
} from '../../../../../src/library/search/online/useSearchSupplement.ts';
import { objectOpenerKey, type ObjectOpener } from '../../../../../src/nav/objectOpener.ts';
import { elsewhereKey, startElsewhere } from '../../../../../src/playback/elsewhere.ts';
import { musicClientKey } from '../../../../../src/playback/musicClient.ts';
import { musicStatusKey } from '../../../../../src/playback/musicStatus.ts';
import type { MusicPlatform, MusicTrack } from '../../../../../src/server/musicObjects.ts';
import { ableSources, noMatches, pageOf, searchClient } from '../../../../fixtures/elsewhere.ts';
import {
  musicAlbum,
  musicArtist,
  musicStatusRead,
  musicTrack,
} from '../../../../fixtures/music.ts';
import { stubObjectOpener } from '../../../../fixtures/objectOpenerStub.ts';

type Answer = Parameters<typeof searchClient>[0];

const QQ_JAY = { platform: 'tx', id: 'q' } as const;
const JAY = [{ ref: null, name: '周杰伦' }];
const song = (platform: MusicPlatform, title: string, patch: Partial<MusicTrack> = {}) =>
  musicTrack(title, {
    title,
    artists: JAY,
    ...patch,
    ref: { platform, id: `${platform}-${title}` },
  });
const FAIL = () => {
  throw new Error('断了');
};

/** 挂一个只调用 `hook` 的组件，`search` 按请求作答；答最近一次渲染的结果 */
async function mount<T>(hook: () => T, search: Answer, pages?: Parameters<typeof searchClient>[1]) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const store = createStore();
  const { client: music, asked } = searchClient(search, pages);
  const status = {
    state: atom(musicStatusRead(ableSources('wy', 'tx', 'am'))),
    refresh: vi.fn(),
    apply: vi.fn(),
    reconnect: () => Promise.resolve(),
    dispose: vi.fn(),
  };
  const opener = { ...stubObjectOpener(), open: vi.fn<ObjectOpener['open']>(async () => 'done') };
  const elsewhere = startElsewhere(store, { client: music, matches: noMatches(), status });
  const latest: { current: T | undefined } = { current: undefined };
  function Probe() {
    latest.current = hook();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  onTestFinished(() => {
    act(() => root.unmount());
    elsewhere.dispose();
  });
  const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 5)));
  act(() =>
    root.render(
      <Provider store={store}>
        <ServicesContext
          value={serviceMap([
            bindService(musicClientKey, music),
            bindService(musicStatusKey, status),
            bindService(elsewhereKey, elsewhere),
            bindService(objectOpenerKey, opener),
          ])}
        >
          <Probe />
        </ServicesContext>
      </Provider>,
    ),
  );
  await settle();
  return { value: () => latest.current!, asked, opener, store, settle };
}

describe('搜索结果里补上别的平台才有的歌', () => {
  const shown = [song('wy', '晴天')];
  const titles = (rows: readonly MusicTrack[]) =>
    rows.map(({ ref, title }) => `${ref.platform}:${title}`);

  it('去掉已经列出的、逐首核对后当前平台其实有的、无版权的与不含查询词的；几家都有时只留第一家', async () => {
    const { value } = await mount(
      () => useSearchSupplement('周杰伦', 'wy', shown, true),
      ({ platform, query }) => {
        if (platform === 'wy') return query.startsWith('稻香') ? [song('wy', '稻香')] : [];
        if (platform === 'tx')
          return [
            song('tx', '晴天'),
            song('tx', '稻香'),
            song('tx', '七里香'),
            song('tx', '夜曲', { access: 'unavailable' }),
            song('tx', '猜你喜欢', { artists: [{ ref: null, name: '别人' }] }),
          ];
        return [song('am', '七里香'), song('am', '夜曲')];
      },
    );
    expect(titles(value())).toEqual(['tx:七里香', 'am:夜曲']);
  });

  it('最多补 5 首；当前平台核对不了时不补', async () => {
    const many: Answer = ({ platform }) =>
      platform === 'tx' ? ['一', '二', '三', '四', '五', '六'].map((name) => song('tx', name)) : [];
    const full = await mount(() => useSearchSupplement('周杰伦', 'wy', shown, true), many);
    expect(full.value()).toHaveLength(5);
    const broken = await mount(
      () => useSearchSupplement('周杰伦', 'wy', shown, true),
      (request) => (request.platform === 'wy' ? FAIL() : many(request)),
    );
    expect(broken.value()).toEqual([]);
  });

  it('还不能补时不向平台发请求', async () => {
    const { asked } = await mount(
      () => useSearchSupplement('周杰伦', 'wy', shown, false),
      () => [],
    );
    expect(asked).toEqual([]);
  });
});

describe('搜索结果里补上别的平台才有的专辑', () => {
  const RD = { platform: 'am', id: 'rd' } as const;
  const LEAF = { platform: 'wy', id: 'leaf' } as const;
  const mine = (title: string) =>
    musicAlbum(title, {
      title,
      ref: { platform: 'am', id: title },
      artists: [{ ref: RD, name: 'RD-Sounds' }],
    });
  const theirs = (title: string) =>
    musicAlbum(title, {
      title,
      ref: { platform: 'wy', id: title },
      // 平台搜专辑时署名不一定带别名
      artists: [{ ref: LEAF, name: '凋叶棕' }],
    });
  const shown = [mine('On Seeking U - Single')];
  /** 两个平台上叫 RD-Sounds 的艺人；`found` 是网易云搜到的专辑，`own` 按查询词答 Apple 搜到的 */
  const answers =
    (found: readonly unknown[], own: (query: string) => readonly unknown[]): Answer =>
    ({ platform, kind, query }) => {
      if (kind === 'artist')
        return platform === 'am'
          ? [musicArtist('rd', { ref: RD, name: 'RD-Sounds' })]
          : platform === 'wy'
            ? [musicArtist('leaf', { ref: LEAF, name: '凋叶棕', aliases: ['RD-Sounds'] })]
            : [];
      if (kind !== 'album') return [];
      return platform === 'wy' ? found : platform === 'am' ? own(query) : [];
    };
  const day = (id: string, releaseDate: string) => ({ ...theirs(id), releaseDate });

  it('查询词是艺人名、两边的专辑对得上时按专辑名单核对，不逐张搜', async () => {
    const all = [
      day('On Seeking U', '2026-02-28'),
      day('化', '2026-08-16'),
      day('慄', '2023-08-11'),
    ];
    const { value, asked } = await mount(
      () => useAlbumSupplement('RD-Sounds', 'am', shown, true),
      answers(all.slice(1), () => []),
      {
        '/music/artist-albums': ({ ref }) =>
          pageOf(ref.platform === 'wy' ? all : [...shown, mine('慄')]),
        '/music/list': ({ ref }) => ({ ...pageOf([]), owner: musicArtist('rd', { ref }) }),
      },
    );
    expect(value().map(({ title }) => title)).toEqual(['化']);
    expect(asked.filter(({ platform, kind }) => platform === 'am' && kind === 'album')).toEqual([]);
  });

  it('按名单核对时，算在别人名下的逐张搜，热门歌曲里有的算已有', async () => {
    const all = [
      day('On Seeking U', '2026-02-28'),
      day('化', '2026-08-16'),
      day('慄', '2023-08-11'),
    ];
    const guest = (title: string) => ({
      ...theirs(title),
      artists: [
        { ref: { platform: 'wy', id: 'lab' } as const, name: '铁痕电台' },
        ...all[0]!.artists,
      ],
    });
    const hot = musicTrack('1', {
      ref: { platform: 'am', id: '1' },
      album: { ref: null, title: '化 - Single' },
    });
    const { value } = await mount(
      () => useAlbumSupplement('RD-Sounds', 'am', shown, true),
      answers([day('化', '2026-08-16'), guest('宜'), guest('游')], (query) =>
        query === '宜 铁痕电台'
          ? [{ ...mine('宜 - EP'), artists: [{ ref: null, name: '铁痕电台' }] }]
          : [],
      ),
      {
        '/music/artist-albums': ({ ref }) =>
          pageOf(ref.platform === 'wy' ? all : [...shown, mine('慄')]),
        '/music/list': ({ ref }) => ({ ...pageOf([hot]), owner: musicArtist('rd', { ref }) }),
      },
    );
    expect(value().map(({ title }) => title)).toEqual(['游']);
  });

  it('对不上时逐张搜，去掉当前平台其实有的', async () => {
    const { value } = await mount(
      () => useAlbumSupplement('RD-Sounds', 'am', shown, true),
      answers([theirs('化'), theirs('慄')], (query) =>
        query === '慄 RD-Sounds' ? [mine('慄')] : [],
      ),
      { '/music/artist-albums': ({ ref }) => pageOf(ref.platform === 'am' ? shown : []) },
    );
    expect(value().map(({ title }) => title)).toEqual(['化']);
  });

  it('同名的翻唱与冒名上传不补：艺人与查询词、当前平台的结果都对不上', async () => {
    const junk = musicAlbum('x', {
      title: 'RD-Sounds 精选',
      ref: { platform: 'wy', id: 'x' },
      artists: [{ ref: { platform: 'wy', id: 'fake' }, name: '小号', aliases: ['RD-Sounds'] }],
    });
    const { value } = await mount(
      () => useAlbumSupplement('RD-Sounds', 'am', shown, true),
      answers([theirs('化'), junk], () => []),
      { '/music/artist-albums': ({ ref }) => pageOf(ref.platform === 'am' ? shown : []) },
    );
    expect(value().map(({ title }) => title)).toEqual(['化']);
  });
});

describe('艺人的热门歌曲补上别的平台才有的歌', () => {
  const artist = musicArtist('jay', { name: '周杰伦' });
  const own = [song('wy', '晴天'), song('wy', '稻香')];
  const mountArtist = (theirs: readonly MusicTrack[], albums: readonly string[] = []) =>
    mount(
      () =>
        useArtistSupplement(artist, own, [
          musicAlbum('1', { title: '范特西', artists: JAY }),
          musicAlbum('2', { title: '叶惠美', artists: JAY }),
        ]),
      ({ platform, kind }) =>
        kind === 'artist' && platform === 'tx'
          ? [musicArtist('q', { name: '周杰伦', ref: QQ_JAY })]
          : [],
      {
        '/music/list': () => ({ ...pageOf(theirs), owner: musicArtist('q', { ref: QQ_JAY }) }),
        '/music/artist-albums': () =>
          pageOf(
            albums.map((title) =>
              musicAlbum(title, { title, artists: JAY, ref: { platform: 'tx', id: title } }),
            ),
          ),
      },
    );
  const ranks = (rows: ReturnType<typeof useArtistSupplement>) =>
    rows.map(({ track, rank }) => [track.title, rank]);

  it('有两首相同就认定是同一位艺人，补上的带它在那边的名次', async () => {
    const theirs = ['晴天', '七里香', '稻香', '夜曲'].map((title) => song('tx', title));
    const { value } = await mountArtist(theirs);
    expect(ranks(value())).toEqual([
      ['七里香', 1],
      ['夜曲', 3],
    ]);
  });

  it('热门歌曲对不上时看专辑；专辑也对不上的是同名的另一位，不补', async () => {
    const theirs = [song('tx', '七里香')];
    expect(ranks((await mountArtist(theirs, ['范特西', '叶惠美'])).value())).toEqual([
      ['七里香', 0],
    ]);
    expect((await mountArtist(theirs, ['另一张'])).value()).toEqual([]);
  });
});

describe('艺人页补上别的平台多出的专辑', () => {
  const NAMES = { am: 'RD-Sounds', wy: '凋叶棕', tx: '凋叶棕 (without leaf)' };
  type Shop = keyof typeof NAMES;
  const refOf = (platform: Shop) => ({ platform, id: 'leaf' });
  const albumOf = (platform: Shop, title: string) =>
    musicAlbum(title, {
      title,
      ref: { platform, id: title },
      artists: [{ ref: refOf(platform), name: NAMES[platform] }],
    });
  const artist = { ref: refOf('am'), name: NAMES.am, tracks: [] };
  const mountAlbums = (shops: Record<Shop, readonly string[]>, broken?: Shop) => {
    const state = {
      phase: 'ready' as const,
      failure: null,
      albums: shops.am.map((title) => albumOf('am', title)),
      total: null,
      cursor: null,
      truncated: false,
      paused: false,
      loadingMore: false,
      moreFailed: false,
    };
    return mount(
      () => useExtraAlbums(artist, state),
      ({ platform, kind, query }) => {
        if (platform === broken) return FAIL();
        if (kind !== 'artist') return [];
        // 网易云按别名收录了 RD-Sounds，QQ 只按凋叶棕收录
        if (platform === 'wy')
          return [musicArtist('leaf', { ref: refOf('wy'), name: NAMES.wy, aliases: [NAMES.am] })];
        return platform === 'tx' && query === NAMES.wy
          ? [musicArtist('leaf', { ref: refOf('tx'), name: NAMES.tx })]
          : [];
      },
      {
        '/music/list': ({ ref }) => ({
          ...pageOf([]),
          owner: musicArtist('leaf', { ref, name: NAMES[ref.platform as Shop] }),
        }),
        '/music/artist-albums': ({ ref }) =>
          pageOf(shops[ref.platform as Shop].map((title) => albumOf(ref.platform as Shop, title))),
      },
    );
  };
  const titles = (rows: ReturnType<typeof useExtraAlbums>) =>
    rows.map(({ ref, title }) => `${ref.platform}:${title}`);

  it('按平台次序合并，后一家只补前面都没有的；前一家认出的名字也拿去下一家找', async () => {
    const { value, asked } = await mountAlbums({
      am: ['徒', '辿'],
      wy: ['徒', '辿', '薦'],
      tx: ['徒', '辿', '薦', '改'],
    });
    expect(titles(value())).toEqual(['wy:薦', 'tx:改']);
    expect(asked.filter(({ platform }) => platform === 'tx').map(({ query }) => query)).toEqual([
      NAMES.am,
      NAMES.wy,
    ]);
  });

  it('一家查找失败时照样补别家的', async () => {
    const shops = { am: ['徒', '辿'], wy: ['徒', '辿', '薦'], tx: [] };
    expect(titles((await mountAlbums(shops, 'tx')).value())).toEqual(['wy:薦']);
  });
});

describe('在其他平台查找', () => {
  const choose = (entries: readonly ContextMenuEntry[], id: string) => {
    const [branch] = entries;
    const item = branch?.kind === 'submenu' && branch.items.find((entry) => entry.id === id);
    if (item && item.kind === 'command') item.onSelect();
  };

  it('找到后打开那边的页面；没找到与查找失败分别提示', async () => {
    const { value, opener, store, settle } = await mount(useFindElsewhere, ({ platform, kind }) => {
      if (platform === 'am') return FAIL();
      return kind === 'artist' ? [musicArtist('q', { name: '周杰伦', ref: QQ_JAY })] : [];
    });
    const find = async (item: Parameters<ReturnType<typeof useFindElsewhere>>[0], id: string) => {
      act(() => choose(value()(item), id));
      await settle();
    };
    await find(musicArtist('jay', { name: '周杰伦' }), 'find-on:tx');
    expect(opener.open).toHaveBeenCalledWith({
      kind: 'onlineList',
      list: { kind: 'artist', ref: QQ_JAY, title: '周杰伦' },
    });
    await find(musicAlbum('1', { title: '范特西' }), 'find-on:tx');
    expect(store.get(briefNoticeAtom)?.text).toBe('online.notFoundOn');
    await find(song('wy', '晴天'), 'find-on:am');
    expect(store.get(briefNoticeAtom)?.text).toBe('online.searchFailed');
    expect(opener.open).toHaveBeenCalledTimes(1);
  });
});
