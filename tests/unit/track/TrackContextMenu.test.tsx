// @vitest-environment jsdom
import { atom } from 'jotai/vanilla';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_CONTEXT_TREE } from '../../../src/host/contextMenu.ts';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { bindService } from '../../../src/kit/serviceKey.ts';
import { historyAtom } from '../../../src/nav/navHistory.ts';
import { onlineFavoritesKey, startOnlineFavorites } from '../../../src/playback/onlineFavorites.ts';
import { onlineRadioKey, type OnlineRadioService } from '../../../src/playback/onlineRadio.ts';
import { onlineTracksKey, startOnlineTracks } from '../../../src/playback/onlineTracks.ts';
import { QueueMenu } from '../../../src/playback/queue/QueueMenu.tsx';
import { TrackContextMenu } from '../../../src/track/TrackContextMenu.tsx';
import { albumInfoEntryKey } from '../../../src/track/albumInfoEntry.ts';
import { trackRatingEntries } from '../../../src/track/trackMenuEntries.ts';
import { installFakeQueue } from '../../fixtures/fakeQueue.ts';
import { musicTrack } from '../../fixtures/music.ts';
import { startSceneEnv } from '../../fixtures/sceneEnv.ts';
import { startSceneQueue } from '../../fixtures/sceneQueue.ts';
import { albumRow } from '../../fixtures/libraryRows.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

// jsdom 没有这几个接口：浮层定位与动效要用。动画当即结束
beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({ finished: Promise.resolve(), cancel: () => {}, addEventListener: () => {} }),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

// 音频流里没写标题标签时，宿主报的标题是空串；在线曲目的曲名在展示信息里
it('电台推荐的歌曲没有标题标签时，菜单里照样有「创建电台」与「恢复原队列」', async () => {
  const env = await startSceneEnv();
  const online = startOnlineTracks(env.store, { tracks: async () => [] });
  online.remember([musicTrack('1')]);
  const createStation = vi.fn(() => Promise.resolve(true));
  const returnBack = vi.fn(() => Promise.resolve(true));
  const radio: Pick<
    OnlineRadioService,
    'platforms' | 'canReturn' | 'createStation' | 'returnBack'
  > = {
    platforms: atom({ ready: ['wy' as const], declared: ['wy' as const] }),
    canReturn: atom(true),
    createStation,
    returnBack,
  };
  env.bind(
    bindService(onlineTracksKey, online),
    bindService(onlineRadioKey, radio as OnlineRadioService),
  );
  const track = makeTrack({
    path: 'http://127.0.0.1:8123/music/stream/wy/1.mp3?q=320k',
    title: '',
    artist: '',
  });
  const noop = () => {};
  env.mount(
    <TrackContextMenu
      at={{ x: 10, y: 10 }}
      targetKey="1"
      title="曲目 1"
      groups={{ play: ['play', 'create-station'] }}
      usable
      targets={[]}
      handlers={{ play: noop, next: noop, enqueue: noop, sendTo: noop, sendToNew: noop }}
      anchor={track}
      tree={EMPTY_CONTEXT_TREE}
      runCommand={noop}
      onClose={noop}
    />,
  );
  const t = env.store.get(translateAtom);
  const item = (name: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) =>
      element.textContent?.includes(name),
    );
  expect(item(t('home.createStation'))).toBeDefined();
  act(() => item(t('home.radioReturn'))?.click());
  expect(returnBack).toHaveBeenCalledOnce();
  online.dispose();
});

it('带 MV 的在线歌曲有「播放 MV」：立即播放它并进视频页，排着的曲目不变；没有 MV 的不出这一项', async () => {
  const env = await startSceneEnv();
  const queue = installFakeQueue(env.host, [makeTrack({ title: '排着的一首' })]);
  await startSceneQueue(env);
  const online = startOnlineTracks(env.store, { tracks: async () => [] });
  online.remember([musicTrack('1', { mv: { platform: 'wy', id: '7001' } }), musicTrack('2')]);
  const played: string[] = [];
  env.host.fb.on('playback:trackChanged', (track) => played.push(track.path));
  const noop = () => {};
  const open = (id: string) =>
    env.mount(
      <TrackContextMenu
        at={{ x: 10, y: 10 }}
        targetKey={id}
        title={`曲目 ${id}`}
        groups={{ play: ['play', 'play-mv'] }}
        usable
        targets={[]}
        handlers={{ play: noop, next: noop, enqueue: noop, sendTo: noop, sendToNew: noop }}
        anchor={makeTrack({ path: `http://127.0.0.1:8123/music/stream/wy/${id}.mp3?q=320k` })}
        tree={EMPTY_CONTEXT_TREE}
        runCommand={noop}
        onClose={noop}
      />,
    );
  const name = env.store.get(translateAtom)('online.playMv');
  const items = () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((element) =>
      element.textContent?.includes(name),
    );
  open('2');
  expect(document.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(0);
  expect(items()).toHaveLength(0);
  open('1');
  const [item] = items();
  expect(items()).toHaveLength(1);
  act(() => item?.click());
  await vi.waitFor(() => expect(env.store.get(historyAtom).place.id).toBe('video'));
  expect(played).toEqual([expect.stringContaining('/wy/mv_7001.m4a?q=320k')]);
  expect(queue.titles()).toEqual(['排着的一首']);
  online.dispose();
});

const menuItem = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent === name,
  );

it('队列菜单：在线曲目能从菜单收藏，本地曲目没有这一项', async () => {
  const env = await startSceneEnv();
  await startSceneQueue(env);
  const online = startOnlineTracks(env.store, { tracks: async () => [] });
  online.remember([musicTrack('1')]);
  const add = vi.fn(async () => []);
  const favorites = startOnlineFavorites(env.store, {
    favoriteKeys: async () => ({ track: [], album: [], artist: [], playlist: [] }),
    favoriteList: async () => ({ items: [], nextCursor: null, total: 0 }),
    addFavorites: add,
    removeFavorites: async () => 0,
  });
  env.bind(bindService(onlineTracksKey, online), bindService(onlineFavoritesKey, favorites));
  await vi.waitFor(() => expect(favorites.isReady()).toBe(true));
  const open = (path: string) => {
    const row = {
      key: path,
      kind: 'upnext' as const,
      number: 1,
      row: 0,
      track: makeTrack({ path }),
    };
    env.mount(
      <QueueMenu
        target={{ at: { x: 10, y: 10 }, rows: [row], anchor: row }}
        isCurrent={() => true}
        perform={() => {}}
        onClose={() => {}}
      />,
    );
  };
  const name = env.store.get(translateAtom)('favorite.add');
  open('file://E:/Music/a.flac');
  expect(menuItem(name)).toBeUndefined();
  open('http://127.0.0.1:8123/music/stream/wy/1.mp3?q=320k');
  act(() => menuItem(name)?.click());
  await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
  online.dispose();
  favorites.dispose();
});

it('来自播放列表的在线曲目照常能「发送到」，不出评分，另有「复制标题」', async () => {
  const env = await startSceneEnv();
  const online = startOnlineTracks(env.store, { tracks: async () => [] });
  env.bind(bindService(onlineTracksKey, online));
  const t = env.store.get(translateAtom);
  const noop = () => {};
  env.mount(
    <TrackContextMenu
      at={{ x: 10, y: 10 }}
      targetKey="1"
      title="曲目 1"
      groups={{ play: [], keep: ['send-to', 'rating'] }}
      objects={{
        paths: ['http://127.0.0.1:8123/music/stream/wy/1.mp3?q=320k'],
        titles: ['曲目 1'],
        keepSend: true,
      }}
      rating={trackRatingEntries(t, 0, noop, false)}
      usable
      targets={[]}
      handlers={{ play: noop, next: noop, enqueue: noop, sendTo: noop, sendToNew: noop }}
      tree={EMPTY_CONTEXT_TREE}
      runCommand={noop}
      onClose={noop}
    />,
  );
  expect(menuItem(t('album.sendTo'))).toBeDefined();
  expect(menuItem(t('trackMenu.rating'))).toBeUndefined();
  expect(menuItem(t('online.copyTitle'))).toBeDefined();
  online.dispose();
});

it('作用的曲目在媒体库里有专辑时，菜单统一出「补全专辑信息」；没有专辑的不出', async () => {
  const env = await startSceneEnv();
  const album = albumRow('Alpha', 'FELT');
  const open = vi.fn();
  env.bind(
    bindService(albumInfoEntryKey, {
      albumsOf: (tracks) => (tracks.some((track) => track.album === 'Alpha') ? [album] : []),
      open,
    }),
  );
  const noop = () => {};
  const mount = (tracks: readonly ReturnType<typeof makeTrack>[]) =>
    env.mount(
      <TrackContextMenu
        at={{ x: 10, y: 10 }}
        targetKey={String(tracks.length)}
        title="曲目"
        groups={{ play: ['play'] }}
        usable
        targets={[]}
        handlers={{ play: noop, next: noop, enqueue: noop, sendTo: noop, sendToNew: noop }}
        anchor={makeTrack({ album: '' })}
        tracks={tracks}
        tree={EMPTY_CONTEXT_TREE}
        runCommand={noop}
        onClose={noop}
      />,
    );
  const name = env.store.get(translateAtom)('albumInfo.title');
  const items = () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((element) =>
      element.textContent?.includes(name),
    );
  mount([makeTrack({ album: '' })]);
  expect(items()).toHaveLength(0);
  mount([makeTrack({ album: '' }), makeTrack({ album: 'Alpha' })]);
  act(() => items()[0]?.click());
  expect(open).toHaveBeenCalledWith([album]);
});
