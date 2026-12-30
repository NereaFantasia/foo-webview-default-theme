import { FluentProvider, webDarkTheme } from '@fluentui/react-components';
import { Provider } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { onTestFinished } from 'vitest';
import { trackPathOf } from '../../src/host/libraryContract.ts';
import { playHandleNow } from '../../src/host/queueCommands.ts';
import { bindService, type ServiceBinding } from '../../src/kit/serviceKey.ts';
import { browserPanelKey } from '../../src/nav/browserPanel.ts';
import { startCommandRegistry } from '../../src/nav/commandRegistry.ts';
import { historyKey, startNavHistory } from '../../src/nav/navHistory.ts';
import { objectOpenerKey } from '../../src/nav/objectOpener.ts';
import { CommandsContext } from '../../src/nav/useCommand.ts';
import { startNowPlaying } from '../../src/playback/now-playing/nowPlaying.ts';
import {
  nowPlayingMenuKey,
  startNowPlayingMenu,
} from '../../src/playback/now-playing/nowPlayingMenu.ts';
import { accountFavoritesKey } from '../../src/playback/accountFavorites.ts';
import type { MusicComponentsState } from '../../src/playback/musicComponents.ts';
import { appleMusicKey, startAppleMusic } from '../../src/playback/appleMusic.ts';
import { musicStatusKey } from '../../src/playback/musicStatus.ts';
import { onlineFavoritesKey, startOnlineFavorites } from '../../src/playback/onlineFavorites.ts';
import { onlinePlaybackKey, startOnlinePlayback } from '../../src/playback/onlinePlayback.ts';
import { onlineRadioKey, startOnlineRadio } from '../../src/playback/onlineRadio.ts';
import { onlineTracksKey, startOnlineTracks } from '../../src/playback/onlineTracks.ts';
import { onlineQualityKey, startOnlineQuality } from '../../src/playback/onlineQuality.ts';
import { positionClockKey, startPositionClock } from '../../src/playback/positionClock.ts';
import { playbackKey } from '../../src/playback/playbackContract.ts';
import { queueKey, type QueueServices } from '../../src/playback/queue/queueServices.ts';
import { sleepTimerKey, startSleepTimer } from '../../src/playback/sleepTimer.ts';
import { downloadsKey } from '../../src/track/download/service.ts';
import { albumInfoEntryKey } from '../../src/track/albumInfoEntry.ts';
import { startTrackActions, trackActionsKey } from '../../src/track/trackActions.ts';
import { ratingsKey, startTrackRatings } from '../../src/track/trackRatings.ts';
import { serviceMap, ServicesContext } from '../../src/kit/useService.ts';
import { stubBrowserPanel } from './browserPanelStub.ts';
import { musicStatusRead, musicStatusSources, startTestAccountFavorites } from './music.ts';
import { createMemoryConfigWriter } from './dataWriter.ts';
import { flush, startPlayingTrack, type PlayingTrack } from './playingTrack.ts';
import { stubObjectOpener } from './objectOpenerStub.ts';
import { hostArtwork } from './trackArtwork.ts';
import type { UnitHostOptions } from './unitHost.ts';

// 沉浸视图各元素的单测都要同一套真服务：宿主替身、播放、当前曲目菜单、评分、正在播放的格式读数
// 元素只在服务端画成静态标记，量得到的版式与动效留给浏览器测试

export interface SceneEnv extends PlayingTrack {
  /** 再绑几项服务：元素要的服务不在这套里时由测试自己起好交进来 */
  bind(...bindings: readonly ServiceBinding[]): void;
  /** 把元素放进这套服务与深色主题里画成 HTML */
  render(element: ReactNode): string;
  /** 把元素挂进 jsdom 的真 DOM（同一套服务与主题），要点击、看浮层的测试用；测试结束时卸掉 */
  mount(element: ReactNode): HTMLElement;
}

export async function startSceneEnv(options: UnitHostOptions = {}): Promise<SceneEnv> {
  const env = await startPlayingTrack(options);
  const ratings = startTrackRatings(env.store, env.host.fb);
  const menu = startNowPlayingMenu(env.store, { pathOf: trackPathOf }, env.host.fb);
  const actions = startTrackActions(env.store, { record: () => {} }, env.host.fb);
  const online = startOnlinePlayback(env.store, atom(null), env.playback, env.host.fb);
  const quality = startOnlineQuality(env.store, createMemoryConfigWriter(env.host.fb), env.host.fb);
  const onlineTracks = startOnlineTracks(env.store, { tracks: async () => [] });
  // 沉浸视图的元素不管收藏：没有后端，收藏一直读不到，菜单里不出收藏项
  const noBackend = () => Promise.reject(new Error('单测没有后端'));
  const favorites = startOnlineFavorites(env.store, {
    favoriteKeys: noBackend,
    favoriteList: noBackend,
    addFavorites: noBackend,
    removeFavorites: noBackend,
  });
  const accountFavorites = startTestAccountFavorites(env.store);
  // 电台同样没有后端，起播不了，菜单里不出「恢复原队列」
  const radio = startOnlineRadio(env.store, {
    client: { personal: noBackend, search: noBackend },
    player: {
      play: async () => false,
      playAfter: async () => false,
      queue: async () => false,
      path: () => null,
    },
    status: { state: atom(musicStatusRead(musicStatusSources(['wy']))) },
    actions,
    host: env.host.fb,
    target: new EventTarget(),
  });
  // 没有装 Apple Music 模块：收藏项照别的平台出
  const appleMusic = startAppleMusic(env.store, {
    client: { apple: noBackend },
    components: { state: atom<MusicComponentsState>({ status: 'unknown' }), refresh: noBackend },
    port: atom(null),
  });
  const clock = startPositionClock();
  const sleepTimer = startSleepTimer(env.store, env.host.fb);
  const commands = startCommandRegistry(null);
  const nowPlaying = startNowPlaying(env.store, hostArtwork(env.store, env.host.fb), env.host.fb);
  onTestFinished(() => {
    nowPlaying.dispose();
    commands.dispose();
    clock.dispose();
    sleepTimer.dispose();
    favorites.dispose();
    radio.dispose();
    accountFavorites.dispose();
    appleMusic.dispose();
    onlineTracks.dispose();
    quality.dispose();
    online.dispose();
    actions.dispose();
    menu.dispose();
    ratings.dispose();
    env.playback.dispose();
  });
  const services = new Map(
    serviceMap([
      bindService(playbackKey, env.playback),
      bindService(positionClockKey, clock),
      bindService(sleepTimerKey, sleepTimer),
      bindService(ratingsKey, ratings),
      bindService(nowPlayingMenuKey, menu),
      bindService(trackActionsKey, actions),
      bindService(downloadsKey, {} as never),
      bindService(musicStatusKey, {
        state: atom(musicStatusRead(musicStatusSources(['wy']))),
        refresh() {},
        apply() {},
        reconnect: () => Promise.resolve(),
        dispose() {},
      }),
      bindService(onlinePlaybackKey, online),
      bindService(onlineQualityKey, quality),
      bindService(onlineTracksKey, onlineTracks),
      bindService(onlineFavoritesKey, favorites),
      bindService(accountFavoritesKey, accountFavorites),
      bindService(appleMusicKey, appleMusic),
      bindService(onlineRadioKey, radio),
      // 这里没有媒体库清单，菜单不出「补全专辑信息」
      bindService(albumInfoEntryKey, { albumsOf: () => [], open: () => {} }),
      bindService(objectOpenerKey, stubObjectOpener()),
      bindService(historyKey, startNavHistory(env.store)),
      // 菜单只在起播时用到队列；要真队列的测试由 `startSceneQueue` 换上
      bindService(queueKey, {
        commands: { playHandle: (handle: string) => playHandleNow(env.host.fb, handle) },
      } as QueueServices),
      bindService(browserPanelKey, stubBrowserPanel().service),
    ]),
  );
  await flush();
  const tree = (element: ReactNode) =>
    createElement(
      Provider,
      { store: env.store },
      createElement(
        CommandsContext,
        { value: commands },
        createElement(
          ServicesContext,
          { value: services },
          createElement(FluentProvider, { theme: webDarkTheme }, element),
        ),
      ),
    );
  return {
    ...env,
    bind: (...bindings) => {
      for (const binding of bindings) services.set(binding.key, binding.value);
    },
    render: (element) => withoutStyles(renderToStaticMarkup(tree(element))),
    mount: (element) => {
      Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
      const container = document.createElement('div');
      document.body.append(container);
      const root = createRoot(container);
      act(() => root.render(tree(element)));
      onTestFinished(() => {
        act(() => root.unmount());
        container.remove();
      });
      return container;
    },
  };
}

/** Fluent 提供者写在前面的那一大段样式表对断言没用，失败时还会把输出淹掉 */
function withoutStyles(html: string): string {
  return html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
}
