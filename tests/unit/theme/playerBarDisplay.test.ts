// @vitest-environment jsdom
import type { Track } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { en } from '../../../src/i18n/en.ts';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { startExternalLinkGate } from '../../../src/kit/external-link/externalLinkGate.ts';
import { ExternalLinkProvider } from '../../../src/kit/external-link/ExternalLinkProvider.tsx';
import { bindService } from '../../../src/kit/serviceKey.ts';
import { AlbumDropdownTracks } from '../../../src/library/album-wall/dropdown/AlbumDropdownTracks.tsx';
import { audioStreamsKey, startAudioStreams } from '../../../src/playback/audioStreams.ts';
import { QueueRow, QueueStatusMarksContext } from '../../../src/playback/queue/QueueRow.tsx';
import { startTrackInfo } from '../../../src/track/info/trackInfo.ts';
import { TrackInfoPanel } from '../../../src/shell/track-info/TrackInfoPanel.tsx';
import { NO_SOUND } from '../../../src/track/info/trackSound.ts';
import { createTrackInfoTarget } from '../../../src/shell/track-info/trackInfoTarget.ts';
import {
  choosePlayerBarDisplay,
  loadPlayerBarDisplay,
  PLAYER_BAR_DISPLAY_KEY,
  playerBarDisplayAtom,
  resetPlayerBarDisplay,
} from '../../../src/theme/playerBarDisplay.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { albumRow, trackRow } from '../../fixtures/libraryRows.ts';
import { flush } from '../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../fixtures/sceneEnv.ts';
import { startSceneQueue } from '../../fixtures/sceneQueue.ts';
import { answerTrackInfo, INFO_TRACK } from '../../fixtures/trackInfoAnswers.ts';

function storageWith(raw: string | null) {
  const values = new Map<string, string>();
  if (raw !== null) values.set(PLAYER_BAR_DISPLAY_KEY, raw);
  let writes = 0;
  return {
    values,
    writes: () => writes,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes += 1;
      values.set(key, value);
    },
  };
}

function load(raw: string | null) {
  const store = createStore();
  loadPlayerBarDisplay(store, storageWith(raw));
  return store.get(playerBarDisplayAtom);
}

describe('播放栏显示内容', () => {
  it('没有存档时是现状：写总长，评分、滚动、频谱与取色都开着', () => {
    expect(load(null)).toEqual({
      remaining: false,
      rating: true,
      marquee: true,
      spectrum: true,
      tint: true,
    });
  });

  it('认不出的一项只那一项回到缺省，存档读不出时全部缺省', () => {
    expect(load('{"remaining":true,"spectrum":"off","tint":false}')).toEqual({
      remaining: true,
      rating: true,
      marquee: true,
      spectrum: true,
      tint: false,
    });
    expect(load('not json')).toEqual(load(null));
  });

  it('播放栏恢复默认时，在别处也用的评分星保持用户的选择', () => {
    const store = createStore();
    loadPlayerBarDisplay(store, storageWith('{"rating":false,"remaining":true,"tint":false}'));
    resetPlayerBarDisplay(store);
    expect(store.get(playerBarDisplayAtom)).toEqual({ ...load(null), rating: false });
  });

  it('改一项只改那一项，重新载入仍是改后的值；和此刻一样不写存储', () => {
    const storage = storageWith(null);
    const store = createStore();
    loadPlayerBarDisplay(store, storage);
    choosePlayerBarDisplay(store, 'spectrum', false, storage);
    choosePlayerBarDisplay(store, 'remaining', true, storage);
    expect(storage.writes()).toBe(2);
    choosePlayerBarDisplay(store, 'remaining', true, storage);
    expect(storage.writes()).toBe(2);
    const restored = createStore();
    loadPlayerBarDisplay(restored, storage);
    expect(restored.get(playerBarDisplayAtom)).toEqual({
      remaining: true,
      rating: true,
      marquee: true,
      spectrum: false,
      tint: true,
    });
  });
});

describe('评分开关管到播放栏以外的三处', () => {
  const t = createTranslate(en, {});
  const noop = () => {};

  /** 队列、曲目信息与它们要的外链、音轨选择都起真服务；开关的存档写进替身存储 */
  async function places() {
    // jsdom 没有这两个观察器，行的封面与文字适配要用；这里只看星
    for (const name of ['IntersectionObserver', 'ResizeObserver'])
      vi.stubGlobal(
        name,
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const env = await startSceneEnv();
    await startSceneQueue(env);
    answerTrackInfo(env.host);
    // 正在播放的那一首不画星，看的是选中的另一首
    const target = createTrackInfoTarget(env.store, atom<Track | null>(null));
    target.select(INFO_TRACK);
    const info = startTrackInfo(
      env.store,
      { track: target.track, active: atom(true) },
      env.host.fb,
    );
    const streams = startAudioStreams(env.store, env.host.fb);
    const links = startExternalLinkGate(
      env.store,
      env.host.fb,
      createMemoryConfigWriter(env.host.fb),
    );
    onTestFinished(() => {
      links.dispose();
      streams.dispose();
      info.dispose();
    });
    env.bind(bindService(audioStreamsKey, streams));
    await info.ready;
    await flush();
    const storage = storageWith(null);
    loadPlayerBarDisplay(env.store, storage);
    const row = (marks: boolean, track = INFO_TRACK) =>
      createElement(
        QueueStatusMarksContext,
        { value: marks },
        createElement(QueueRow, {
          kind: 'upnext',
          rowKey: 'row',
          track,
          selected: false,
          current: true,
          lifted: false,
          onPointerDown: noop,
          onPlay: noop,
          onMenu: noop,
          onFocus: noop,
        }),
      );
    return {
      env,
      row,
      dropdown: createElement(AlbumDropdownTracks, {
        album: albumRow('Modal Soul', 'Nujabes'),
        memory: null,
        tracks: [trackRow('Modal Soul', 'Feather')],
        failed: false,
        skeleton: false,
        width: 1000,
        height: 600,
        onPlay: noop,
        onMenu: noop,
      }),
      card: createElement(ExternalLinkProvider, {
        service: links,
        children: createElement(TrackInfoPanel, {
          service: info,
          target,
          sound: atom(NO_SOUND),
          t,
          locale: 'en',
        }),
      }),
      hide: () => choosePlayerBarDisplay(env.store, 'rating', false, storage),
    };
  }

  it('沉浸视图队列行常驻的星、专辑下拉行尾的星、曲目信息卡头的星，关掉后都不画', async () => {
    const { env, row, dropdown, card, hide } = await places();
    const queue = env.mount(row(true));
    const list = env.mount(dropdown);
    const info = env.mount(card);
    const shown = () => ({
      queue: queue.querySelector('[data-queue-rating]') !== null,
      dropdown: list.querySelector('[data-dropdown-rating]') !== null,
      info: info.querySelector('.fui-RatingDisplay') !== null,
    });
    expect(shown()).toEqual({ queue: true, dropdown: true, info: true });
    act(hide);
    expect(shown()).toEqual({ queue: false, dropdown: false, info: false });
  });

  it('沉浸视图队列里没评分的行：静止时不画星，焦点进到行里才出', async () => {
    const { env, row } = await places();
    const root = env.mount(row(true, { ...INFO_TRACK, rating: 0 }));
    expect(root.querySelector('[data-queue-rating]')).toBeNull();
    act(() => root.querySelector<HTMLElement>('[data-queue-row]')?.focus());
    expect(root.querySelector('[data-queue-rating]')).not.toBeNull();
  });

  it('右侧卡的队列行：焦点进到行里时出星，关掉后焦点仍在也不出', async () => {
    const { env, row, hide } = await places();
    const root = env.mount(row(false));
    act(() => root.querySelector<HTMLElement>('[data-queue-row]')?.focus());
    expect(root.querySelector('[data-queue-rating]')).not.toBeNull();
    act(hide);
    expect(root.querySelector('[data-queue-rating]')).toBeNull();
  });
});
