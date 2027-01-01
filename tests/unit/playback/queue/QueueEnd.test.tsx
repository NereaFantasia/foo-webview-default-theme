// @vitest-environment jsdom
import { atom } from 'jotai/vanilla';
import { act } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { onlineListSubject } from '../../../../src/nav/places.ts';
import { AUTOPLAY } from '../../../../src/playback/autoplay.ts';
import { setAutoplayKeys } from '../../../../src/playback/autoplayTail.ts';
import { trackKeyOf } from '../../../../src/playback/playbackContract.ts';
import { startMusicClient } from '../../../../src/playback/musicClient.ts';
import { platformName } from '../../../../src/playback/musicPlatforms.ts';
import { onlineListsKey, startOnlineLists } from '../../../../src/playback/onlineLists.ts';
import { onlineRadioKey, type OnlineRadioService } from '../../../../src/playback/onlineRadio.ts';
import type { PlaybackSource } from '../../../../src/playback/playbackSource.ts';
import { QueueAutoplay } from '../../../../src/playback/queue/QueueAutoplay.tsx';
import { QueueEnd } from '../../../../src/playback/queue/QueueEnd.tsx';
import { QueueList } from '../../../../src/playback/queue/QueueList.tsx';
import { QueueTools } from '../../../../src/playback/queue/QueueTools.tsx';
import type { AnswerTable, HostParams } from '../../../fixtures/fakeHost.ts';
import { numberParam } from '../../../fixtures/hostAnswers.ts';
import { musicPlaylist, musicTrack } from '../../../fixtures/music.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneQueue } from '../../../fixtures/sceneQueue.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const GUID = '{11111111-1111-1111-1111-111111111111}';
const TITLES = ['第一首', '第二首', '第三首'];

/** 在播的是三首的列表里第 `at` 行 */
const listAnswers = (at: number, name = '夜晚'): AnswerTable => ({
  playback: {
    getCurrentTrackIndex: {
      success: true,
      found: true,
      playlist: 0,
      playlistGuid: GUID,
      index: at,
    },
  },
  config: { getPlaybackFollowCursor: { success: true, enabled: false, value: false } },
  playlist: {
    getAll: {
      success: true,
      count: 1,
      playlists: [
        {
          index: 0,
          guid: GUID,
          name,
          trackCount: TITLES.length,
          isActive: true,
          isPlaying: true,
          isLocked: false,
          canReorder: true,
          isAutoplaylist: false,
        },
      ],
    },
    getTracks: (params: HostParams) => {
      const start = numberParam(params, 'start') ?? 0;
      const tracks = TITLES.slice(start, start + (numberParam(params, 'count') ?? TITLES.length));
      return {
        success: true,
        playlist: 0,
        start,
        count: tracks.length,
        total: TITLES.length,
        tracks: tracks.map((title) => makeTrack({ path: `file://E:/Music/${title}.flac`, title })),
      };
    },
  },
});

/** 没有后端的电台：平台与登录状态由用例给，记下以哪一首创建 */
function radioStub(ready: boolean, createStation = vi.fn(() => Promise.resolve(true))) {
  const radio: Pick<OnlineRadioService, 'platforms' | 'canReturn' | 'createStation'> = {
    platforms: atom({ ready: ready ? ['wy' as const] : [], declared: ['wy' as const] }),
    canReturn: atom(false),
    createStation,
  };
  return { createStation, binding: bindService(onlineRadioKey, radio as OnlineRadioService) };
}

it.each(['random', 'repeat-track'])('%s 时列出整个队列，不写「播放队列为空」', async (order) => {
  const env = await startSceneEnv({ answers: listAnswers(1) });
  const t = env.store.get(translateAtom);
  await startSceneQueue(env, { order: atom(order) });
  const html = env.render(<QueueList />);
  expect(html).toContain(t('queue.whole'));
  expect(html).not.toContain(t('queue.upNext'));
  expect(html).not.toContain(t('queue.empty'));
});

it('放到最后一首时写「已是最后一首」，不写「播放队列为空」', async () => {
  const env = await startSceneEnv({ answers: listAnswers(2) });
  const t = env.store.get(translateAtom);
  await startSceneQueue(env, { order: atom('default') });
  const html = env.render(<QueueList />);
  expect(html).toContain(t('queue.last'));
  expect(html).not.toContain(t('queue.empty'));
});

/** jsdom 没有这两样，挂载队列时要量视口、查入场动画 */
function stubLayout() {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.assign(Element.prototype, { getAnimations: () => [] });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'getAnimations');
  });
}

it('起播时「接下来」还没刷新完，节头不拿上一轮的行拼图', async () => {
  stubLayout();
  const env = await startSceneEnv({ answers: listAnswers(0, '主题队列') });
  const album = (name: string): PlaybackSource => ({ kind: 'album', subject: name, name });
  const source = atom(album('旧专辑'));
  await startSceneQueue(env, { order: atom('default'), source });
  const reading = env.host.hold('playlist.getTracks');
  const view = env.mount(<QueueList />);
  const tiles = () => view.querySelector('[data-tiles]');
  await act(() => flush());
  await act(async () => {
    env.host.emit('playlist:itemsReplaced', {
      playlist: 0,
      playlistGuid: GUID,
      count: TITLES.length,
      contentVersion: '2',
    });
    await flush();
  });
  await act(async () => env.store.set(source, album('新专辑')));
  expect(tiles()).toBeNull();
  await act(async () => {
    reading.release();
    await flush();
  });
  expect(tiles()).not.toBeNull();
});

it('从电台起播时节头画电台封面，加载失败时退回按曲目拼图', async () => {
  stubLayout();
  const env = await startSceneEnv({ answers: listAnswers(0, '主题队列') });
  const artwork = 'https://example.test/station.jpg';
  await startSceneQueue(env, {
    order: atom('default'),
    source: atom<PlaybackSource>({ kind: 'radio', subject: 'am:ra.1', name: '电台', artwork }),
  });
  const view = env.mount(<QueueList />);
  await act(() => flush());
  const head = view.querySelector('[data-queue-head="upnext"]');
  const cover = () => head?.querySelector('img');
  expect(cover()?.getAttribute('src')).toBe(artwork);
  act(() => void cover()?.dispatchEvent(new Event('error')));
  expect(head?.querySelector('[data-tiles]')).not.toBeNull();
  expect(cover()?.getAttribute('src')).not.toBe(artwork);
});

it.each([
  ['https://example.test/playlist.jpg', 'https://example.test/playlist.jpg'],
  [null, undefined],
])('从在线歌单起播时节头画歌单封面，歌单没有封面时画法不变', async (cover, drawn) => {
  stubLayout();
  const env = await startSceneEnv({ answers: listAnswers(0, '主题队列') });
  const page = {
    owner: musicPlaylist('9', { cover }),
    items: [musicTrack('1')],
    nextCursor: null,
    total: 1,
    discardedCount: 0,
  };
  const client = startMusicClient({
    request: () => Promise.resolve({ protocol: 1, success: true, data: [page] }),
  });
  const lists = startOnlineLists(env.store, client);
  onTestFinished(() => {
    lists.dispose();
    client.dispose();
  });
  env.bind(bindService(onlineListsKey, lists));
  const subject = onlineListSubject({ kind: 'playlist', ref: page.owner.ref, title: '热歌' });
  await startSceneQueue(env, {
    order: atom('default'),
    source: atom<PlaybackSource>({ kind: 'onlinePlaylist', subject, name: '热歌' }),
  });
  const view = env.mount(<QueueList />);
  await act(() => flush());
  const head = view.querySelector('[data-queue-head="upnext"]');
  expect(head?.querySelector('img')?.getAttribute('src')).toBe(drawn);
  // 没有封面时照旧按曲目拼图
  expect(head?.querySelector('[data-tiles]') !== null).toBe(cover === null);
});

it('「创建电台」以正在播放的这一首为种子，创建期间不能再点', async () => {
  const env = await startSceneEnv();
  await startSceneQueue(env);
  let finish: (played: boolean) => void = () => {};
  const { createStation, binding } = radioStub(
    true,
    vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve))),
  );
  env.bind(binding);
  const track = makeTrack({ path: 'file://E:/Music/末曲.flac', title: '末曲' });
  const button = env.mount(<QueueEnd track={track} />).querySelector('button');
  act(() => button?.click());
  act(() => button?.click());
  expect(createStation).toHaveBeenCalledOnce();
  expect(createStation).toHaveBeenCalledWith(expect.objectContaining({ title: '末曲' }));
  await act(async () => finish(false));
  expect(button?.getAttribute('aria-disabled')).not.toBe('true');
});

it('平台没登录时「创建电台」置灰；正在播放电台时整块不出现', async () => {
  const env = await startSceneEnv();
  const source = atom<PlaybackSource | null>(null);
  await startSceneQueue(env, { source });
  env.bind(radioStub(false).binding);
  const root = env.mount(<QueueEnd track={makeTrack({ title: '末曲' })} />);
  expect(root.querySelector('button')?.getAttribute('aria-disabled')).toBe('true');
  act(() => env.store.set(source, { kind: 'radio', subject: 'wy:fm', name: '私人 FM' }));
  expect(root.querySelector('[data-queue-end]')).toBeNull();
});

describe('自动播放接上的曲目', () => {
  async function mountQueue(added: readonly string[]) {
    stubLayout();
    const env = await startSceneEnv({ answers: listAnswers(0, '主题队列') });
    await startSceneQueue(env, { order: atom('default') });
    setAutoplayKeys(
      env.store,
      added.map((title) => trackKeyOf({ path: `file://E:/Music/${title}.flac`, subsong: 0 })),
    );
    const view = env.mount(<QueueList />);
    await act(() => flush());
    const head = (name: string) => view.querySelector(`[data-queue-head="${name}"]`)?.textContent;
    return { t: env.store.get(translateAtom), head };
  }

  it('在末尾另成一段，「接下来」的首数不含它们', async () => {
    const { t, head } = await mountQueue(['第三首']);
    const one = t('queue.countOne', { count: 1 });
    expect(head('upnext')).toContain(t('queue.upNext'));
    expect(head('upnext')).toContain(one);
    expect(head('autoplay')).toBe(`${t('queue.autoplay')}${one}`);
  });

  it('前面没有别的曲目时节头写「自动播放」，不写来源', async () => {
    const { t, head } = await mountQueue(['第二首', '第三首']);
    expect(head('upnext')).toBe(`${t('queue.autoplay')}${t('queue.count', { count: 2 })}`);
    expect(head('autoplay')).toBeUndefined();
  });
});

describe('「自动播放」开关', () => {
  /** 在播的是播放序列（名字见 `startSceneQueue`）里还没到末尾的一首 */
  async function mountSwitch(name = '主题队列', ready = true) {
    const answers = listAnswers(1);
    const list = answers.playlist?.getAll;
    if (!list || typeof list === 'function' || !('playlists' in list)) throw new Error('没有列表');
    const env = await startSceneEnv({
      answers: {
        ...answers,
        playlist: {
          ...answers.playlist,
          getAll: { ...list, playlists: list.playlists.map((item) => ({ ...item, name })) },
        },
      },
    });
    const source = atom<PlaybackSource | null>(null);
    const order = atom<string | null>('default');
    await startSceneQueue(env, { source, order });
    env.bind(radioStub(ready).binding);
    const root = env.mount(
      <>
        <QueueAutoplay />
        <QueueTools onHistory={() => {}} />
      </>,
    );
    const foot = () => root.querySelector('[data-queue-foot]');
    const key = () => root.querySelector('[data-key-tray] [aria-pressed]');
    return { env, source, order, foot, key, box: () => foot()?.querySelector('button') };
  }

  it('右上角的键与末尾的开关是同一个状态；放电台时键还在，置灰并写原因', async () => {
    const { env, source, key, box } = await mountSwitch();
    act(() => box()?.click());
    expect(key()?.getAttribute('aria-pressed')).toBe('true');
    expect(key()?.getAttribute('aria-description')).toBeNull();
    act(() => env.store.set(source, { kind: 'radio', subject: 'wy', name: '私人 FM' }));
    const t = env.store.get(translateAtom);
    expect(key()?.getAttribute('aria-disabled')).toBe('true');
    expect(key()?.getAttribute('aria-description')).toBe(t('queue.autoplayRadio'));
  });

  it('没有平台能取相似歌曲、在播的又不是播放序列时，只有播放历史的键，点了打开它', async () => {
    const env = await startSceneEnv();
    await startSceneQueue(env);
    const radio: Pick<OnlineRadioService, 'platforms' | 'canReturn'> = {
      platforms: atom({ ready: [], declared: [] }),
      canReturn: atom(false),
    };
    env.bind(bindService(onlineRadioKey, radio as OnlineRadioService));
    const open = vi.fn();
    const tray = env.mount(<QueueTools onHistory={open} />);
    expect(tray.querySelectorAll('button')).toHaveLength(1);
    act(() => tray.querySelector<HTMLElement>('[data-queue-history-key]')?.click());
    expect(open).toHaveBeenCalledOnce();
  });

  it('没放到末尾时也在；打开后写进偏好，此刻不会触发时写明原因', async () => {
    const { env, order, foot, box } = await mountSwitch();
    const t = env.store.get(translateAtom);
    act(() => env.store.set(order, 'repeat-playlist'));
    expect(foot()?.textContent).toBe(t('queue.autoplay'));
    act(() => box()?.click());
    expect(env.store.get(AUTOPLAY.atom)).toBe(true);
    expect(foot()?.textContent).toContain(t('queue.autoplayOrder'));
    act(() => env.store.set(order, 'default'));
    expect(foot()?.textContent).toBe(t('queue.autoplay'));
  });

  it('平台没登录时写明登录哪家；正在放电台时不出现', async () => {
    const { env, source, foot, box } = await mountSwitch(undefined, false);
    act(() => box()?.click());
    const t = env.store.get(translateAtom);
    const reason = t('home.stationSignIn', { platform: platformName(t, 'wy') });
    expect(foot()?.textContent).toContain(reason);
    act(() => env.store.set(source, { kind: 'radio', subject: 'wy', name: '私人 FM' }));
    expect(foot()).toBeNull();
  });

  it('在播的不是播放序列时不出现', async () => {
    const { foot } = await mountSwitch('夜晚');
    expect(foot()).toBeNull();
  });
});
