import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { AUTOPLAY, startAutoplay, type AutoplaySources } from '../../../src/playback/autoplay.ts';
import { sourceOfTrack } from '../../../src/playback/autoplayTail.ts';
import { exclusive, LIBRARY_VIEW_PLAYLIST } from '../../../src/playback/libraryView.ts';
import type { OnlineRadioService } from '../../../src/playback/onlineRadio.ts';
import type { PlaybackState } from '../../../src/playback/playbackContract.ts';
import type { OrderName } from '../../../src/playback/playbackOrder.ts';
import type { PlaybackSource } from '../../../src/playback/playbackSource.ts';
import { placeInSequence } from '../../../src/playback/playSequence.ts';
import type { QueueUndoState } from '../../../src/playback/queue/queueActions.ts';
import { EMPTY_UP_NEXT, type UpNextView } from '../../../src/playback/queue/upNextModel.ts';
import type { StationPlatforms, StationSeed } from '../../../src/playback/radioSeed.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import type { MusicTrack } from '../../../src/server/musicObjects.ts';
import { FakePlaylists, guidOf, makePlaylist, makeRow } from '../../fixtures/fakePlaylists.ts';
import { musicTrack } from '../../fixtures/music.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const SEQUENCE = guidOf(1);
const ALBUM: PlaybackSource = { kind: 'album', subject: 'x', name: '专辑' };
const local = (title: string) => ({ title, path: `file://E:/Music/${title}.flac`, subsong: 0 });
const pathOf = (track: MusicTrack) => onlineAddress(5000, track.ref, '320k') ?? '';
type State = Pick<PlaybackState, 'track' | 'state' | 'position' | 'canSeek'>;

/** 开关开着，播放序列是 `titles` 这几首，正在播第 `row` 行。每个种子的相似歌曲由 `similar` 给，缺省各给三首 */
function setup({
  titles = ['a', 'b'],
  row = 0,
  name = LIBRARY_VIEW_PLAYLIST,
  enabled = true,
  similar = (id: string) => [1, 2, 3].map((at) => musicTrack(`${id}${at}`)),
}: {
  titles?: readonly string[];
  row?: number;
  name?: string;
  enabled?: boolean;
  similar?: (id: string) => readonly MusicTrack[];
} = {}) {
  const store = createStore();
  const host = installFakeHost();
  const lists = new FakePlaylists(
    host,
    [
      makePlaylist(0, '我的列表', { trackCount: 0 }),
      makePlaylist(1, name, { guid: SEQUENCE, trackCount: 0 }),
    ],
    (event, payload) => host.emit(event, payload),
  );
  lists.setTracks(
    SEQUENCE,
    titles.map((title) => makeRow('Sequence', 0, local(title))),
  );
  host.answer('playback.getState', {
    success: true,
    state: 'playing',
    canSeek: true,
    canPause: true,
  });
  const sequence = () => {
    const list = lists.items.find((item) => item.guid === SEQUENCE);
    if (!list) throw new Error('没有播放序列');
    return { list, rows: lists.tracksOf(list) };
  };
  const viewAt = (playing: number): UpNextView => {
    const { list, rows } = sequence();
    const after = rows.slice(playing + 1);
    return {
      ...EMPTY_UP_NEXT,
      list: { guid: list.guid, index: 1, name },
      sourceCount: rows.length,
      total: after.length,
      rows: after.map((track, offset) => ({
        key: String(offset),
        row: playing + 1 + offset,
        offset,
        track: makeTrack(track),
      })),
    };
  };
  const stateAt = (playing: number): State => ({
    track: makeTrack(sequence().rows[playing]),
    state: 'playing',
    position: 0,
    canSeek: true,
  });
  lists.content.played(sequence().list, row);
  let playing = row;
  const upNext = atom<UpNextView>(viewAt(row));
  const sources = {
    source: atom<PlaybackSource | null>(ALBUM),
    state: atom<State>(stateAt(row)),
    order: atom<OrderName | null>('default'),
    upNext,
    undo: atom<Pick<QueueUndoState, 'notice'>>({ notice: null }),
    online: atom<ReadonlyMap<string, null>>(new Map()),
  } satisfies AutoplaySources;
  const platforms = atom<StationPlatforms>({ ready: ['wy'], declared: ['wy'] });
  const similarTo = vi.fn<OnlineRadioService['similarTo']>(async (seed: StationSeed) => {
    const found = seed.track ?? musicTrack(seed.title);
    const tracks = similar(found.ref.id);
    return tracks.length
      ? { found, tracks, kept: tracks }
      : { kind: 'no-similar', name: seed.title };
  });
  const notify = vi.fn();
  let saved: string | null = null;
  const start = () => {
    const target = new EventTarget();
    const service = startAutoplay(
      store,
      {
        radio: { platforms, similarTo, notify },
        player: { paths: (tracks) => tracks.map(pathOf) },
        host: host.fb,
        record: { take: () => saved, put: (text) => (saved = text) },
        target,
        gapMs: 0,
        undoHoldMs: 200,
      },
      sources,
    );
    onTestFinished(() => service.dispose());
    return () => {
      target.dispatchEvent(new Event('pagehide'));
      service.dispose();
    };
  };
  const unload = start();
  AUTOPLAY.set(store, enabled, null);
  /** 等在途的取数与改动做完，页面上的「接下来」随之读回 */
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      store.set(upNext, viewAt(playing));
    }
  };
  /** 换到第 `next` 行 */
  const play = (next: number) => {
    playing = next;
    lists.content.played(sequence().list, next);
    store.set(sources.state, stateAt(next));
    store.set(upNext, viewAt(next));
  };
  const titlesNow = () =>
    sequence().rows.map(({ path = '' }) => /([^/]+)\.\w+(\?|$)/.exec(path)?.[1]);
  const seedsAsked = () => similarTo.mock.calls.map(([seed]) => seed.title);
  return {
    ...{ store, host, lists, sources, platforms, similarTo, notify, start, unload },
    ...{ settle, play, titlesNow, seedsAsked, rows: () => sequence().rows },
  };
}

it('后面不到六首时，以末尾那一首为种子接上，不够再按离它的远近换种子；来源不变', async () => {
  const { store, sources, settle, titlesNow, seedsAsked } = setup();
  await settle();
  expect(titlesNow()).toEqual(['a', 'b', 'b1', 'b2', 'b3', 'b11', 'b12', 'b13']);
  expect(seedsAsked()).toEqual(['b', '曲目 b1']);
  expect(store.get(sources.source)).toBe(ALBUM);
});

it('播到接上的曲目后继续接，按离种子的远近往下换，不重复', async () => {
  const { settle, play, titlesNow, seedsAsked } = setup();
  await settle();
  play(3);
  await settle();
  expect(seedsAsked()).toEqual(['b', '曲目 b1', '曲目 b2']);
  expect(titlesNow().slice(-3)).toEqual(['b21', 'b22', 'b23']);
  expect(new Set(titlesNow()).size).toBe(titlesNow().length);
});

it.each([
  ['开关关着', { enabled: false }],
  ['在播的不是播放序列', { name: '我的另一张列表' }],
  ['后面还有六首', { titles: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }],
])('%s时不接', async (_, given) => {
  const { similarTo, settle } = setup(given);
  await settle();
  expect(similarTo).not.toHaveBeenCalled();
});

it('循环或随机、正在放电台、没登录、暂停时不接，恢复后补上', async () => {
  const { store, sources, platforms, similarTo, settle } = setup({ enabled: false });
  const playing = store.get(sources.state);
  store.set(sources.order, 'repeat-playlist');
  store.set(sources.source, { kind: 'radio', subject: 'wy', name: '私人 FM' });
  store.set(platforms, { ready: [], declared: ['wy'] });
  store.set(sources.state, { ...playing, state: 'paused' });
  AUTOPLAY.set(store, true, null);
  const restore = [
    () => store.set(sources.order, 'default'),
    () => store.set(sources.source, ALBUM),
    () => store.set(platforms, { ready: ['wy'], declared: ['wy'] }),
  ];
  for (const step of restore) {
    step();
    await settle();
    expect(similarTo).not.toHaveBeenCalled();
  }
  store.set(sources.state, playing);
  await settle();
  expect(similarTo).toHaveBeenCalled();
});

it('没有相似歌曲时同一首不反复试；后面没有曲目了才提示，换了曲目再试', async () => {
  const { similarTo, notify, settle, play } = setup({ similar: () => [] });
  await settle();
  expect(similarTo).toHaveBeenCalledTimes(1);
  expect(notify).not.toHaveBeenCalled();
  play(1);
  await settle();
  expect(similarTo).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledExactlyOnceWith({ kind: 'no-similar', name: 'b' });
});

it('取的途中起播了新的队列：这一批作废，不接进去', async () => {
  const { store, sources, similarTo, settle, titlesNow } = setup({ enabled: false });
  const late = [musicTrack('late')];
  let answer = () => {};
  similarTo.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = () => resolve({ found: musicTrack('b'), tracks: late, kept: late });
      }),
  );
  AUTOPLAY.set(store, true, null);
  await settle();
  expect(similarTo).toHaveBeenCalledTimes(1);
  similarTo.mockResolvedValue(null);
  store.set(sources.source, { ...ALBUM });
  answer();
  await settle();
  expect(titlesNow()).toEqual(['a', 'b']);
});

it('移除曲目的撤销提示显示期间不接，收起后再接；提示一直不收时到时间也接', async () => {
  const { store, sources, similarTo, settle } = setup({ enabled: false });
  store.set(sources.undo, { notice: { count: 1 } });
  AUTOPLAY.set(store, true, null);
  await settle();
  expect(similarTo).not.toHaveBeenCalled();
  store.set(sources.undo, { notice: null });
  await vi.waitFor(() => expect(similarTo).toHaveBeenCalled());

  const stuck = setup({ enabled: false });
  stuck.store.set(stuck.sources.undo, { notice: { count: 1 } });
  AUTOPLAY.set(stuck.store, true, null);
  await vi.waitFor(() => expect(stuck.similarTo).toHaveBeenCalled());
});

it('播放序列正忙时等它做完再接，不丢掉取到的这一批', async () => {
  const { store, similarTo, settle, titlesNow } = setup({ enabled: false });
  let release = () => {};
  const running = exclusive(store, () => new Promise<void>((resolve) => (release = resolve)));
  AUTOPLAY.set(store, true, null);
  await settle();
  expect(titlesNow()).toEqual(['a', 'b']);
  release();
  await running;
  await vi.waitFor(() => expect(titlesNow().slice(0, 3)).toEqual(['a', 'b', 'b1']));
  expect(similarTo.mock.calls[0]?.[0].title).toBe('b');
});

describe('撤下', () => {
  it.each([
    ['关掉开关', (env: ReturnType<typeof setup>) => AUTOPLAY.set(env.store, false, null)],
    [
      '换成列表循环',
      (env: ReturnType<typeof setup>) => env.store.set(env.sources.order, 'repeat-playlist'),
    ],
  ])('%s时撤下还没播的，正在播的这一首留着', async (_, stop) => {
    const env = setup();
    await env.settle();
    env.play(2);
    await env.settle();
    stop(env);
    await env.settle();
    expect(env.titlesNow()).toEqual(['a', 'b', 'b1']);
  });

  it('播放序列正忙时等它做完再撤', async () => {
    const { store, settle, titlesNow } = setup();
    await settle();
    let release = () => {};
    const running = exclusive(store, () => new Promise<void>((resolve) => (release = resolve)));
    AUTOPLAY.set(store, false, null);
    await settle();
    expect(titlesNow().length).toBeGreaterThan(2);
    release();
    await running;
    await vi.waitFor(() => expect(titlesNow()).toEqual(['a', 'b']));
  });

  it('重新载入页面后仍认得接上的曲目', async () => {
    const { store, unload, start, settle, titlesNow } = setup();
    await settle();
    unload();
    start();
    AUTOPLAY.set(store, false, null);
    await settle();
    expect(titlesNow()).toEqual(['a', 'b']);
  });
});

describe('与用户的曲目', () => {
  it('「加入队列」的排在接上的曲目之前；接上的曲目被加入队列后归用户，关掉开关也留着', async () => {
    const { store, host, rows, settle, titlesNow } = setup();
    await settle();
    await placeInSequence(store, host.fb, [local('x').path], 'last');
    expect(titlesNow().slice(0, 4)).toEqual(['a', 'b', 'x', 'b1']);
    const picked = rows().find(({ path = '' }) => path.includes('/b3.'))?.path ?? '';
    await placeInSequence(store, host.fb, [picked], 'last');
    expect(titlesNow().slice(0, 5)).toEqual(['a', 'b', 'x', 'b3', 'b1']);
    AUTOPLAY.set(store, false, null);
    await settle();
    expect(titlesNow()).toEqual(['a', 'b', 'x', 'b3']);
  });

  it('接上的曲目不算从起播的地方播放；起播新的队列后不再认作接上的', async () => {
    const { store, sources, rows, settle } = setup();
    store.set(sources.order, 'default');
    await settle();
    const [mine, , added] = rows().map((row) => makeTrack(row));
    if (!mine || !added) throw new Error('没有接上曲目');
    const known = () => sourceOfTrack(store, added);
    expect(known()).toBeNull();
    AUTOPLAY.set(store, false, null);
    store.set(sources.source, { ...ALBUM });
    await settle();
    expect(rows().length).toBeGreaterThan(0);
    expect(sourceOfTrack(store, mine)).toBe(sourceOfTrack(store, added));
  });
});
