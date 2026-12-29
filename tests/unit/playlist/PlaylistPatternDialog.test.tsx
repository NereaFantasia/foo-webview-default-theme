// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import { startPlaylists } from '../../../src/playback/playlists.ts';
import { PlaylistPatternDialog } from '../../../src/playlist/PlaylistPatternDialog.tsx';
import {
  playlistPageKey,
  startPlaylistPageServices,
} from '../../../src/playlist/playlistPageServices.ts';
import { playlistRowsKey, startPlaylistRows } from '../../../src/playlist/playlistRows.ts';
import { PAGE_SIZE } from '../../../src/playlist/rowPages.ts';
import { FakePlaylists, guidOf, makePlaylist } from '../../fixtures/fakePlaylists.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

/** jsdom 没有 ResizeObserver 与 IntersectionObserver，对话框与参考栏挂上时要用 */
class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const MAIN = guidOf(0);
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  installPrefStorage(null);
  vi.unstubAllGlobals();
});

it('串对话框的示例是列表开头几首，开关对话框不挪表格的视口：列表变了先重取的仍是眼前那一页', async () => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', NoObserver);
  vi.stubGlobal('IntersectionObserver', NoObserver);
  // jsdom 没有 matchMedia 与 Element.animate：对话框的出入场动画立即播完
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      finished: Promise.resolve(),
      currentTime: 0,
      playState: 'finished',
      cancel() {},
      pause() {},
      play() {},
      finish() {},
      persist() {},
      commitStyles() {},
      updatePlaybackRate() {},
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  cleanups.push(() => Reflect.deleteProperty(Element.prototype, 'animate'));
  // 打开时填好上次用过的串，示例才会求值
  const saved = new Map([['default-theme.playlist-sort-pattern.v1', '{"pattern":"%title%"}']]);
  installPrefStorage({
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  });
  // 替身把全局 window 换成只有原生桥的对象；对话框要 jsdom 的 window，把原生桥挂回 jsdom 的 window 上
  const dom = window;
  const host = installFakeHost();
  Reflect.set(dom, 'fb2k', Reflect.get(window, 'fb2k'));
  Object.defineProperty(globalThis, 'window', { value: dom, configurable: true, writable: true });
  cleanups.push(() => Reflect.deleteProperty(dom, 'fb2k'));
  new FakePlaylists(
    host,
    [makePlaylist(0, 'Main', { isActive: true, trackCount: 2000 })],
    (event, payload) => host.emit(event, payload),
  );
  const store = createStore();
  const playlists = startPlaylists(store, host.fb);
  const rows = startPlaylistRows(store, { stamp: () => 0, refetch: atom(0) }, host.fb);
  const page = startPlaylistPageServices(store, {
    rows,
    places: { open: vi.fn() },
    stamp: () => 0,
    playingKey: atom(''),
    artwork: { urlOf: (...args) => host.fb.artwork.getFb2kUrlByPath(...args) },
  });
  cleanups.push(() => {
    page.dispose();
    rows.dispose();
    playlists.dispose();
  });
  await Promise.all([playlists.ready, rows.ready]);
  cleanups.push(rows.acquire(MAIN));
  rows.want(MAIN, [{ start: 1500, end: 1530 }]);
  await vi.waitFor(() => expect(rows.rowAt(MAIN, 1500)).toBeDefined());

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  cleanups.push(() => container.remove());
  const services = serviceMap([
    { key: playlistPageKey, value: page },
    { key: playlistRowsKey, value: rows },
  ]);
  act(() => {
    root.render(
      createElement(
        Provider,
        { store },
        createElement(
          ServicesContext,
          { value: services },
          createElement(PlaylistPatternDialog, {
            guid: MAIN,
            kind: 'sort',
            playcountMissing: false,
            onReordered: () => {},
            onClosed: () => {},
          }),
        ),
      ),
    );
  });
  await vi.waitFor(() =>
    expect(
      [...document.querySelectorAll('[data-pattern-sample] dt')].map((node) => node.textContent),
    ).toStrictEqual(['Main 1', 'Main 2', 'Main 3', 'Main 4', 'Main 5']),
  );
  act(() => root.unmount());

  const before = host.callsTo('playlist.getTracks').length;
  host.emit('playlist:itemsReordered', {
    playlistGuid: MAIN,
    playlist: 0,
    count: 2000,
    contentVersion: '1',
  });
  await vi.waitFor(() => expect(host.callsTo('playlist.getTracks').length).toBeGreaterThan(before));
  const viewport = Math.floor(1500 / PAGE_SIZE) * PAGE_SIZE;
  expect(host.callsTo('playlist.getTracks')[before]).toMatchObject({
    playlistGuid: MAIN,
    start: viewport,
  });
});
