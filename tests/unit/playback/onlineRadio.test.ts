import type { PlaylistInfo, Track } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { entries, resetEventLog } from '../../../src/diagnostics/eventLog.ts';
import { RADIO_RETURN_PLAYLIST } from '../../../src/host/hostPlaylists.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../../../src/playback/libraryView.ts';
import { MusicClientError } from '../../../src/playback/musicClient.ts';
import type { MusicStatusRead } from '../../../src/playback/musicStatus.ts';
import { PREFERRED_PLATFORM } from '../../../src/playback/preferredPlatform.ts';
import {
  radioSource,
  startOnlineRadio,
  type OnlineRadioDeps,
  type RadioPlayer,
} from '../../../src/playback/onlineRadio.ts';
import type { PlaybackState } from '../../../src/playback/playbackContract.ts';
import type { OrderName } from '../../../src/playback/playbackOrder.ts';
import type { QueueView } from '../../../src/playback/queue/queueState.ts';
import { EMPTY_UP_NEXT, type UpNextView } from '../../../src/playback/queue/upNextModel.ts';
import { refOfSource, type PlaybackSource } from '../../../src/playback/playbackSource.ts';
import { onlineSeed, type StationSeed } from '../../../src/playback/radioSeed.ts';
import { onlineListSubject } from '../../../src/nav/places.ts';
import type { MusicTrack } from '../../../src/server/musicObjects.ts';
import { startTrackActions } from '../../../src/track/trackActions.ts';
import type { MusicStreamFailure } from '../../../src/server/musicProtocol.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { musicStatusRead, musicStatusSources, musicTrack } from '../../fixtures/music.ts';
import { FakePlaylists, makePlaylist, makeRow } from '../../fixtures/fakePlaylists.ts';
import { installFakeQueue } from '../../fixtures/fakeQueue.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const FM = radioSource('wy', '私人 FM');
const vip = (id: string) => musicTrack(id, { access: 'vip' });
const ids = (tracks: readonly MusicTrack[] | undefined) =>
  (tracks ?? []).map((track) => track.ref.id);
const batch = (...items: string[]) => items.map((id) => musicTrack(id));
/** 够放的一批：起播后不用马上续取 */
const SIX = batch('1', '2', '3', '4', '5', '6');

const address = (id: string): string => {
  const path = onlineAddress(5000, { platform: 'wy', id }, '320k');
  if (!path) throw new Error('占位地址放不下这个 ID');
  return path;
};
const playing = (id: string): Track => makeTrack({ path: address(id) });

type State = Pick<PlaybackState, 'track' | 'state' | 'position' | 'canSeek'>;
/** fb2k 在播 `track`；能跳转，进度从 0 起 */
const on = (track: Track, patch: Partial<State> = {}): State => ({
  track,
  state: 'playing',
  position: 0,
  canSeek: true,
  ...patch,
});
const ALBUM: PlaybackSource = { kind: 'album', subject: 'a', name: '专辑' };
/** 网易云登录了、能取电台与相似歌曲 */
const SIGNED_IN = musicStatusSources(['wy'], { nickname: '我', vip: false }).map((item) => ({
  ...item,
  capabilities: { ...item.capabilities, personal: ['radio', 'similar'] as const },
}));
const SEED = onlineSeed(musicTrack('s'));
/** 种子 `s` 所在的专辑，定位到 `s` */
const SEED_SUBJECT = onlineListSubject({
  kind: 'album',
  ref: { platform: 'wy', id: 'bs' },
  title: 'Modal Soul',
  focus: 's',
});
const LOCAL: StationSeed = {
  path: 'file://E:/Music/feather.flac',
  track: null,
  title: 'Feather',
  artist: 'Nujabes feat. Cise Starr',
  duration: 175,
};

afterEach(() => {
  vi.useRealTimers();
});

/**
 * `batches` 依次是平台每次答的一批；答完了再取就一直答空。`gapMs` 缺省为 0，不等。
 * `playlists` 是 foobar2000 里此刻的播放列表
 */
function setup(
  batches: (readonly MusicTrack[] | Error)[] = [],
  gapMs = 0,
  playlists: readonly PlaylistInfo[] = [makePlaylist(0, 'Mix', { isPlaying: true })],
  /** 上一页卸载时写下的记录 */
  left: string | null = null,
) {
  const store = createStore();
  const target = new EventTarget();
  let written: string | null = null;
  const record = { take: () => left, put: (text: string) => void (written = text) };
  const source = atom<PlaybackSource | null>(null);
  const state = atom<State>({ track: null, state: 'stopped', position: 0, canSeek: false });
  const failures = atom<readonly MusicStreamFailure[]>([]);
  const status = { state: atom<MusicStatusRead>(musicStatusRead(SIGNED_IN)) };
  const personal = vi.fn<OnlineRadioDeps['client']['personal']>(async () => {
    const next = batches.shift() ?? [];
    if (next instanceof Error) throw next;
    return next;
  });
  const play = vi.fn<RadioPlayer['play']>(async (tracks, index, recorded) => {
    store.set(source, recorded);
    store.set(state, on(playing(tracks[index]?.ref.id ?? '')));
    return true;
  });
  const playAfter = vi.fn<RadioPlayer['playAfter']>(async (first, tracks, recorded) => {
    store.set(source, recorded);
    store.set(
      state,
      on(typeof first === 'string' ? makeTrack({ path: first }) : playing(first.ref.id)),
    );
    return tracks.length > 0;
  });
  const search = vi.fn<OnlineRadioDeps['client']['search']>(async () => ({
    items: [],
    nextCursor: null,
    total: 0,
    discardedCount: 0,
  }));
  const queue = vi.fn<RadioPlayer['queue']>(async () => true);
  const order = atom<OrderName | null>('default');
  const host = installFakeHost();
  const lists = new FakePlaylists(host, playlists, (event, payload) => host.emit(event, payload));
  const actions = startTrackActions(
    store,
    { record: (recorded) => store.set(source, recorded) },
    host.fb,
  );
  const known = Array.from({ length: 30 }, (_, at) =>
    makeTrack({ path: address(String(at)), handle: address(String(at)) }),
  );
  const fake = installFakeQueue(host, [], known);
  const queueView = atom<Pick<QueueView, 'entries'>>({ entries: [] });
  const publish = () =>
    store.set(queueView, {
      entries: fake.items.map((item, at) => ({ key: String(at), track: item.track, spot: null })),
    });
  host.fb.on('playback:queueChanged', publish);
  const upNext = atom<UpNextView>(EMPTY_UP_NEXT);
  const radio = startOnlineRadio(
    store,
    {
      client: { personal, search },
      player: { play, playAfter, queue, path: (track) => address(track.ref.id) },
      status,
      actions,
      gapMs,
      host: host.fb,
      record,
      target,
    },
    { source, state, failures, order, queue: queueView, upNext },
  );
  /** fb2k 换到第 `id` 首 */
  const reach = (id: string) => store.set(state, on(playing(id)));
  /** fb2k 从插播队列取走队首开始播 */
  const take = () => {
    const head = fake.items[0];
    fake.advance();
    if (head) store.set(state, on(head.track));
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** 页面卸载，答写下的记录 */
  const unload = () => {
    target.dispatchEvent(new Event('pagehide'));
    radio.dispose();
    return written;
  };
  return {
    unload,
    host,
    lists,
    store,
    source,
    state,
    upNext,
    failures,
    status,
    order,
    fake,
    personal,
    search,
    play,
    playAfter,
    queue,
    radio,
    reach,
    take,
    flush,
  };
}

describe('电台续取', () => {
  it('追加了、还没开始播的不足 6 首就取下一批追加到末尾，够了就停；每开始播一首又少一首', async () => {
    const { radio, personal, play, queue, reach, flush } = setup([
      batch('4', '5', '6'),
      batch('7', '8'),
      batch('9'),
    ]);
    expect(await radio.start('wy', '私人 FM', batch('1', '2', '3'))).toBe(true);
    expect(play).toHaveBeenCalledWith(batch('1', '2', '3'), 0, FM);
    await flush();
    expect(personal).toHaveBeenCalledWith({ platform: 'wy', kind: 'radio' });
    expect(queue.mock.calls.map(([tracks, next]) => [ids(tracks), next])).toEqual([
      [['4', '5', '6'], false],
      [['7', '8'], false],
    ]);
    reach('2');
    await flush();
    expect(personal).toHaveBeenCalledTimes(2);
    reach('3');
    await flush();
    expect(ids(queue.mock.calls[2]?.[0])).toEqual(['9']);
    expect(personal).toHaveBeenCalledTimes(3);
  });

  it('与播放顺序无关：随机挑到后面的曲目也只把它记为开始播过', async () => {
    const { radio, personal, reach, flush } = setup([batch('8')]);
    await radio.start('wy', '私人 FM', batch('1', '2', '3', '4', '5', '6', '7'));
    await flush();
    expect(personal).toHaveBeenCalledTimes(0);
    reach('7');
    await flush();
    expect(personal).toHaveBeenCalledTimes(1);
  });

  it('顺序播放时跳到最后一首也续取，跳过去的不算剩下的；推算不出接下来的曲目时仍算', async () => {
    const list = { guid: 'g', index: 0, name: 'Mix' };
    const { radio, store, upNext, personal, queue, reach, flush } = setup([batch('8', '9')]);
    await radio.start('wy', '私人 FM', batch('1', '2', '3', '4', '5', '6', '7'));
    reach('1');
    store.set(upNext, { ...EMPTY_UP_NEXT, list, sourceCount: 7, total: 6 });
    await flush();
    store.set(upNext, { ...EMPTY_UP_NEXT, refreshing: true });
    await flush();
    expect(personal).not.toHaveBeenCalled();
    store.set(upNext, { ...EMPTY_UP_NEXT, list, sourceCount: 7, total: 0 });
    await flush();
    expect(ids(queue.mock.calls[0]?.[0])).toEqual(['8', '9']);
  });

  it('跳到最后一首后取不到下一批，提示电台续不上', async () => {
    const { radio, store, upNext, flush } = setup([new MusicClientError('timeout')]);
    await radio.start('wy', '私人 FM', batch('1', '2', '3', '4', '5', '6', '7'));
    const list = { guid: 'g', index: 0, name: 'Mix' };
    store.set(upNext, { ...EMPTY_UP_NEXT, list, sourceCount: 7, total: 0 });
    await flush();
    expect(store.get(radio.notice)).toMatchObject({ kind: 'failed', code: 'timeout' });
  });

  it('音频路由打不开的曲目不再计入', async () => {
    const { radio, store, failures, personal, flush } = setup([batch('8')]);
    await radio.start('wy', '私人 FM', batch('1', '2', '3', '4', '5', '6', '7'));
    await flush();
    expect(personal).not.toHaveBeenCalled();
    store.set(failures, [{ seq: 1, ref: { platform: 'wy', id: '7' }, code: 'unplayable', at: 0 }]);
    await flush();
    expect(personal).toHaveBeenCalledTimes(1);
  });

  it('来源换成别处时不再取', async () => {
    const { radio, store, source, personal, reach, flush } = setup([batch('8')]);
    await radio.start('wy', '私人 FM', batch('1', '2', '3', '4', '5', '6', '7'));
    store.set(source, { kind: 'album', subject: 'a', name: '专辑' });
    reach('2');
    reach('3');
    await flush();
    expect(personal).not.toHaveBeenCalled();
  });

  it('两批之间至少隔 2 秒；每开始播一首最多取 3 批，凑不够先放能放的', async () => {
    vi.useFakeTimers();
    const { radio, personal, queue, reach } = setup(
      [batch('4'), batch('5'), batch('6'), batch('7')],
      2000,
    );
    await radio.start('wy', '私人 FM', batch('1'));
    await vi.advanceTimersByTimeAsync(0);
    expect(personal).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(personal).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(personal).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(personal).toHaveBeenCalledTimes(3);
    expect(queue).toHaveBeenCalledTimes(3);
    reach('4');
    await vi.advanceTimersByTimeAsync(0);
    expect(personal).toHaveBeenCalledTimes(4);
  });
});

describe('电台的过滤与失败', () => {
  it('去掉本轮取到过的与账号放不了的曲目；补全开着时会员曲留下', async () => {
    const { radio, status, store, queue, reach, flush } = setup([
      [musicTrack('1'), vip('8'), musicTrack('9', { access: 'vip', playable: '320k' })],
      [],
      [],
      [vip('10')],
    ]);
    await radio.start('wy', '私人 FM', batch('1'));
    await flush();
    expect(ids(queue.mock.calls[0]?.[0])).toEqual(['9']);
    const read = store.get(status.state);
    if (read.status === 'ready')
      store.set(status.state, { ...read, music: { ...read.music, unblock: true } });
    reach('9');
    await flush();
    expect(ids(queue.mock.calls[1]?.[0])).toEqual(['10']);
  });

  it('连续三批都没有能放的就停止续取并提示', async () => {
    const { radio, store, personal, queue, reach, flush } = setup([
      [vip('2')],
      [vip('3')],
      [vip('4')],
    ]);
    await radio.start('wy', '私人 FM', batch('1'));
    await flush();
    expect(personal).toHaveBeenCalledTimes(3);
    expect(queue).not.toHaveBeenCalled();
    expect(store.get(radio.notice)).toEqual({ kind: 'none-playable', name: '私人 FM' });
    reach('5');
    await flush();
    expect(personal).toHaveBeenCalledTimes(3);
  });

  it('取不到时等下一首开始再取；电台的曲目都开始播过了才提示，原因认不出时不写原因', async () => {
    const { radio, store, personal, queue, reach, flush } = setup([
      new MusicClientError('rate-limited'),
      new MusicClientError('invalid-response'),
      batch('5'),
    ]);
    await radio.start('wy', '私人 FM', batch('1', '2'));
    await flush();
    expect(personal).toHaveBeenCalledTimes(1);
    expect(store.get(radio.notice)).toBeNull();
    reach('2');
    await flush();
    expect(personal).toHaveBeenCalledTimes(2);
    expect(store.get(radio.notice)).toEqual({
      kind: 'failed',
      name: '私人 FM',
      platform: 'wy',
      code: null,
    });
    reach('3');
    await flush();
    expect(ids(queue.mock.calls[0]?.[0])).toEqual(['5']);
  });

  it('电台的曲目都开始播过了还取不到，提示带上原因', async () => {
    const { radio, store, flush } = setup([new MusicClientError('rate-limited')]);
    await radio.start('wy', '私人 FM', batch('1'));
    await flush();
    expect(store.get(radio.notice)).toMatchObject({ kind: 'failed', code: 'rate-limited' });
  });

  it('平台编好的电台先取一批再起播，按它的 ID 续取；正在播放时不重取，两个电台互不相混', async () => {
    const ai = { kind: 'station', ref: { platform: 'wy', id: 'ra.1' }, artwork: null } as const;
    const { radio, play, personal, queue, flush, store, source } = setup([batch('1'), batch('2')]);
    await radio.playStation({ ...ai, title: '爱情' });
    await flush();
    expect(ids(play.mock.calls[0]?.[0])).toEqual(['1']);
    expect(store.get(source)).toEqual({ kind: 'radio', subject: 'wy:ra.1', name: '爱情' });
    expect(personal.mock.calls.slice(0, 2)).toEqual([
      [{ platform: 'wy', kind: 'radio', seed: 'ra.1' }],
      [{ platform: 'wy', kind: 'radio', seed: 'ra.1' }],
    ]);
    expect(ids(queue.mock.calls[0]?.[0])).toEqual(['2']);
    await radio.playStation({ ...ai, title: '爱情' });
    expect(play).toHaveBeenCalledTimes(1);
    await radio.playStation({ ...ai, ref: { platform: 'wy', id: 'ra.2' }, title: '心碎' });
    expect(personal).toHaveBeenLastCalledWith({ platform: 'wy', kind: 'radio', seed: 'ra.2' });
  });

  it('电台有封面时来源记下它的地址，队列节头靠它画图', async () => {
    const artwork = 'https://example.test/station.jpg';
    const { radio, store, source } = setup([batch('1')]);
    await radio.playStation({
      kind: 'station',
      ref: { platform: 'wy', id: 'ra.1' },
      title: '爱情',
      artwork,
    });
    expect(store.get(source)).toMatchObject({ subject: 'wy:ra.1', artwork });
  });

  it('等曲目期间又点了别的电台或别处已经起播，晚到的那次不起播也不提示', async () => {
    const { radio, play, personal, store, source } = setup();
    const station = (id: string) =>
      ({ kind: 'station', ref: { platform: 'wy', id }, title: id, artwork: null }) as const;
    const answers: { ok(tracks: readonly MusicTrack[]): void; fail(error: Error): void }[] = [];
    personal.mockImplementation(() => new Promise((ok, fail) => void answers.push({ ok, fail })));
    const first = radio.playStation(station('ra.1'));
    const second = radio.playStation(station('ra.2'));
    answers[1]?.ok(batch('2', '3', '4', '5', '6', '7', '8'));
    await second;
    answers[0]?.ok(batch('1'));
    await first;
    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0]?.[2]).toMatchObject({ subject: 'wy:ra.2' });

    const third = radio.playStation(station('ra.3'));
    store.set(source, ALBUM);
    answers.at(-1)?.fail(new MusicClientError('timeout'));
    await third;
    expect(store.get(source)).toBe(ALBUM);
    expect(store.get(radio.notice)).toBeNull();
  });

  it('第一首还没开始播时不取下一批，接下来的曲目推算得再少也等它响起', async () => {
    const { radio, play, personal, flush, store, source, upNext, reach } = setup([batch('2')]);
    play.mockImplementationOnce(async (_tracks, _index, recorded) => {
      store.set(source, recorded);
      return true;
    });
    // fb2k 还在放上一张列表的倒数第二首
    reach('old');
    const list = { guid: 'g', index: 0, name: 'Mix' };
    store.set(upNext, { ...EMPTY_UP_NEXT, list, sourceCount: 2, total: 1 });
    await radio.start('wy', '私人 FM', batch('1'));
    await flush();
    expect(personal).not.toHaveBeenCalled();
    reach('1');
    await flush();
    expect(personal).toHaveBeenCalled();
  });

  it('平台编好的电台取不到或没有能放的曲目时提示，不起播', async () => {
    const station = {
      kind: 'station',
      ref: { platform: 'wy', id: 'ra.1' },
      title: '爱情',
      artwork: null,
    } as const;
    const { radio, play, store } = setup([new MusicClientError('timeout'), [vip('a')]]);
    await radio.playStation(station);
    expect(store.get(radio.notice)).toMatchObject({
      kind: 'failed',
      name: '爱情',
      code: 'timeout',
    });
    await radio.playStation(station);
    expect(store.get(radio.notice)).toEqual({ kind: 'none-playable', name: '爱情' });
    expect(play).not.toHaveBeenCalled();
  });

  it('这个电台正在播放时再点卡不重新起播；这一批都放不了时答 false', async () => {
    const { radio, play } = setup();
    await radio.start('wy', '私人 FM', batch('1'));
    expect(await radio.start('wy', '私人 FM', batch('2'))).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
    const other = setup();
    expect(await other.radio.start('wy', '私人 FM', [vip('3')])).toBe(false);
    expect(other.play).not.toHaveBeenCalled();
  });
});

describe('电台在随机顺序下', () => {
  it('插播队列里放进电台还没播的第一首，不放正要开始的那首；放进去的那首被取走后放下一首，不重放', async () => {
    const { radio, store, order, fake, take, flush } = setup([batch('4', '5', '6', '7')]);
    store.set(order, 'random');
    await radio.start('wy', '私人 FM', batch('1', '2', '3'));
    await flush();
    expect(fake.items.map((item) => item.track.path)).toEqual([address('2')]);
    take();
    await flush();
    expect(fake.items.map((item) => item.track.path)).toEqual([address('3')]);
  });

  it('电台结束或顺序换回缺省时，删掉电台放进插播队列的曲目，别的条目不动', async () => {
    const { radio, store, source, order, fake, flush } = setup();
    fake.set([makeTrack({ path: 'file://mine.flac' })]);
    store.set(order, 'shuffle-tracks');
    await radio.start('wy', '私人 FM', batch('1', '2'));
    await flush();
    expect(fake.items.map((item) => item.track.path)).toEqual(['file://mine.flac', address('2')]);
    store.set(order, 'default');
    await flush();
    expect(fake.items.map((item) => item.track.path)).toEqual(['file://mine.flac']);
    store.set(order, 'random');
    await flush();
    expect(fake.items).toHaveLength(2);
    store.set(source, { kind: 'album', subject: 'a', name: '专辑' });
    await flush();
    expect(fake.items.map((item) => item.track.path)).toEqual(['file://mine.flac']);
  });
});

describe('电台的运行日志', () => {
  it('每取一批记下平台、取到几首、留下几首；取不到时记原因', async () => {
    resetEventLog();
    const { radio, flush } = setup([
      [musicTrack('4'), vip('5')],
      new MusicClientError('rate-limited'),
    ]);
    await radio.start('wy', '私人 FM', batch('1'));
    await flush();
    expect(entries().map(({ level, event, fields }) => [level, event, fields])).toEqual([
      ['info', 'radio.batch', { platform: 'wy', got: 2, kept: 1 }],
      ['warn', 'radio.failed', { platform: 'wy', code: 'rate-limited' }],
    ]);
  });
});

describe('以这首歌开电台', () => {
  it('在线曲目直接当种子：种子先放，能放的相似歌曲接在后面；来源去种子所在的专辑并定位到种子', async () => {
    const { radio, personal, playAfter, flush } = setup([
      [musicTrack('s'), ...batch('1', '2'), vip('3')],
    ]);
    expect(await radio.createStation(SEED)).toBe(true);
    await flush();
    // 种子自己出现在相似歌曲里时不追加，也不再当种子
    const seeds = personal.mock.calls.map(([input]) =>
      input.kind === 'similar' ? input.seed : '',
    );
    expect(seeds).toEqual(['s', '1', '2', '3']);
    const [first, tracks, recorded] = playAfter.mock.calls[0] ?? [];
    expect(first).toEqual(musicTrack('s'));
    expect(ids(tracks)).toEqual(['1', '2']);
    expect(recorded).toEqual({ kind: 'radio', subject: SEED_SUBJECT, name: '曲目 s' });
    expect(recorded && refOfSource(recorded)).toMatchObject({
      kind: 'onlineList',
      list: { kind: 'album', ref: { platform: 'wy', id: 'bs' }, focus: 's' },
    });
  });

  it('媒体库曲目按曲名与艺人在平台上搜，挑出同一首当种子；种子按它的路径先放', async () => {
    const { radio, search, personal, playAfter } = setup([batch('1')]);
    const match = musicTrack('s', { title: 'feather', durationMs: 175_500 });
    search.mockResolvedValueOnce({
      items: [musicTrack('x', { title: 'Feather' }), match],
      nextCursor: null,
      total: 2,
      discardedCount: 0,
    });
    expect(await radio.createStation(LOCAL)).toBe(true);
    expect(search).toHaveBeenCalledWith({
      platform: 'wy',
      kind: 'track',
      query: 'Feather Nujabes feat. Cise Starr',
      cursor: null,
    });
    expect(personal).toHaveBeenCalledWith({ platform: 'wy', kind: 'similar', seed: 's' });
    expect(playAfter.mock.calls[0]?.[0]).toBe(LOCAL.path);
  });

  it('找不到那首、没有能放的相似歌曲或取不到时提示，不起播', async () => {
    const { radio, store, playAfter } = setup([[vip('1')], new MusicClientError('rate-limited')]);
    expect(await radio.createStation(LOCAL)).toBe(false);
    expect(store.get(radio.notice)).toEqual({ kind: 'not-found', name: 'Feather', platform: 'wy' });
    expect(await radio.createStation(SEED)).toBe(false);
    expect(store.get(radio.notice)).toEqual({ kind: 'no-similar', name: '曲目 s' });
    expect(await radio.createStation(SEED)).toBe(false);
    expect(store.get(radio.notice)).toEqual({
      kind: 'start-failed',
      name: '曲目 s',
      platform: 'wy',
      code: 'rate-limited',
    });
    expect(playAfter).not.toHaveBeenCalled();
  });

  it('续取按离种子的远近换种子：先用种子取到的，再用它们取到的；当过种子的不再用', async () => {
    const { radio, personal, reach, flush } = setup();
    const similar: Readonly<Record<string, readonly MusicTrack[]>> = {
      s: batch('1', '2'),
      '1': batch('3', 's'),
      '2': batch('4'),
      '3': batch('5', '1'),
      '4': batch('6'),
    };
    personal.mockImplementation(async (input) =>
      input.kind === 'similar' ? (similar[input.seed] ?? []) : [],
    );
    await radio.createStation(SEED);
    await flush();
    reach('1');
    await flush();
    const seeds = personal.mock.calls.map(([input]) =>
      input.kind === 'similar' ? input.seed : '',
    );
    // 第一跳 1、2，第二跳 3、4，第三跳 5、6；种子 s 与当过种子的 1 再取到也不再用
    expect(seeds).toEqual(['s', '1', '2', '3', '4', '5', '6']);
  });

  it('没有上一页的记录时（foobar2000 重启）不从头按种子取，免得同一批再追加一遍；私人 FM 接着取', async () => {
    const { store, source, personal, reach, flush } = setup([batch('1')]);
    store.set(source, { kind: 'radio', subject: SEED_SUBJECT, name: '曲目 s' });
    reach('0');
    await flush();
    expect(personal).not.toHaveBeenCalled();
    store.set(source, FM);
    await flush();
    expect(personal).toHaveBeenCalledWith({ platform: 'wy', kind: 'radio' });
  });

  it('起播途中状态更新不丢掉这一批的记录：来源记成电台后不按同一个种子再取一遍', async () => {
    const { radio, store, source, state, playAfter, personal, queue, flush } = setup([
      batch('1', '2', '3', '4', '5', '6'),
    ]);
    playAfter.mockImplementation(async (_first, _tracks, recorded) => {
      store.set(state, on(playing('s')));
      store.set(state, on(playing('s'), { position: 1 }));
      store.set(source, recorded);
      return true;
    });
    await radio.createStation(SEED);
    await flush();
    expect(personal).toHaveBeenCalledTimes(1);
    expect(queue).not.toHaveBeenCalled();
  });

  it('Apple Music 的种子电台记下电台封面，其他平台的不记', async () => {
    const { radio, store, status, playAfter } = setup([SIX, SIX]);
    const [wy] = SIGNED_IN;
    if (!wy) throw new Error('没有网易云');
    store.set(status.state, musicStatusRead([wy, { ...wy, platform: 'am' }]));
    const cover = 'https://is1-ssl.mzstatic.com/image/thumb/a/cover.jpg/600x600';
    const track = musicTrack('a', { artwork: `${cover}bb.jpg` });
    await radio.createStation(onlineSeed({ ...track, ref: { platform: 'am', id: 'a' } }));
    expect(playAfter.mock.lastCall?.[2]).toMatchObject({ artwork: `${cover}AM.RSSB04.jpg` });
    await radio.createStation(SEED);
    expect(playAfter.mock.lastCall?.[2]).not.toHaveProperty('artwork');
  });

  it('在线曲目用自己的平台开，它没登录时与媒体库曲目一样取第一家', async () => {
    const { radio, store, status, search, personal } = setup([SIX]);
    const [wy] = SIGNED_IN;
    if (!wy) throw new Error('没有网易云');
    const seed = onlineSeed({ ...musicTrack('a'), ref: { platform: 'am', id: 'a' } });
    const opened = () => personal.mock.calls.map(([input]) => input);
    store.set(status.state, musicStatusRead([wy, { ...wy, platform: 'am' }]));
    await radio.createStation(seed);
    expect(opened()).toEqual([{ platform: 'am', kind: 'similar', seed: 'a' }]);
    expect(search).not.toHaveBeenCalled();
    await radio.createStation(LOCAL);
    expect(search).toHaveBeenNthCalledWith(1, expect.objectContaining({ platform: 'wy' }));
    store.set(status.state, musicStatusRead([wy, { ...wy, platform: 'am', account: null }]));
    await radio.createStation(seed);
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ platform: 'wy' }));
    expect(opened()).toHaveLength(1);
  });

  describe('几家平台都能开时', () => {
    const [wy] = SIGNED_IN;
    if (!wy) throw new Error('没有网易云');
    const THREE = (['wy', 'tx', 'am'] as const).map((platform) => ({ ...wy, platform }));
    const three = (batches?: Parameters<typeof setup>[0]) => {
      const env = setup(batches);
      env.store.set(env.status.state, musicStatusRead(THREE));
      return { ...env, searched: () => env.search.mock.calls.map(([input]) => input.platform) };
    };
    const found = {
      items: [musicTrack('f', { title: 'Feather', durationMs: 175_000 })],
      nextCursor: null,
      total: 1,
      discardedCount: 0,
    };

    it('媒体库曲目先用首选平台；在线曲目仍用自己的平台', async () => {
      const { radio, store, search, searched, personal } = three([SIX, SIX]);
      PREFERRED_PLATFORM.set(store, 'am');
      search.mockResolvedValueOnce(found);
      expect(await radio.createStation(LOCAL)).toBe(true);
      expect(searched()).toEqual(['am']);
      await radio.createStation(SEED);
      expect(personal).toHaveBeenLastCalledWith(expect.objectContaining({ platform: 'wy' }));
      expect(searched()).toEqual(['am']);
    });

    it('找不到这首或没有能放的相似歌曲时换下一家，起播后不留提示', async () => {
      const { radio, store, search, searched, playAfter } = three([[vip('1')], SIX]);
      PREFERRED_PLATFORM.set(store, 'am');
      search.mockResolvedValue(found);
      search.mockResolvedValueOnce({ ...found, items: [] });
      expect(await radio.createStation(LOCAL)).toBe(true);
      expect(searched()).toEqual(['am', 'wy', 'tx']);
      expect(playAfter).toHaveBeenCalledTimes(1);
      expect(store.get(radio.notice)).toBeNull();
    });

    it('各家都没有时只提示一次没有相似歌曲；请求失败时不换平台，提示原因', async () => {
      const { radio, store, search, searched } = three();
      expect(await radio.createStation(LOCAL)).toBe(false);
      expect(searched()).toEqual(['wy', 'tx', 'am']);
      expect(store.get(radio.notice)).toEqual({ kind: 'no-similar', name: 'Feather' });
      search.mockRejectedValueOnce(new MusicClientError('timeout'));
      expect(await radio.createStation(LOCAL)).toBe(false);
      expect(searched()).toHaveLength(4);
      expect(store.get(radio.notice)).toEqual({
        kind: 'start-failed',
        name: 'Feather',
        platform: 'wy',
        code: 'timeout',
      });
    });
  });

  it('能取相似歌曲的平台都没登录时开不了，写明登录哪家', async () => {
    const { radio, store, status, personal } = setup();
    expect(store.get(radio.platforms)).toEqual({ ready: ['wy'], declared: ['wy'] });
    store.set(status.state, musicStatusRead(SIGNED_IN.map((item) => ({ ...item, account: null }))));
    expect(store.get(radio.platforms)).toEqual({ ready: [], declared: ['wy'] });
    expect(await radio.createStation(SEED)).toBe(false);
    expect(personal).not.toHaveBeenCalled();
  });
});

describe('恢复原队列', () => {
  /** 开电台时 fb2k 在播 Mix 的第 5 首，放到 42 秒，来源是专辑 */
  function fromMix(...args: Parameters<typeof setup>) {
    const env = setup(...args);
    const mix = env.lists.items.find((list) => list.name === 'Mix');
    if (!mix) throw new Error('没有 Mix');
    env.lists.content.played(mix, 4);
    env.store.set(env.state, on(makeRow('Mix', 4), { position: 42 }));
    env.store.set(env.source, ALBUM);
    const copies = () => env.lists.items.filter((list) => list.name === RADIO_RETURN_PLAYLIST);
    return { ...env, mix, copies };
  }

  it('种子电台起播前把在播的列表留一份副本；回去从原来那一首起播、来源记回原来的，副本删掉，等能跳转时跳回进度', async () => {
    const { radio, host, store, source, state, copies, lists, flush } = fromMix([batch('1')]);
    expect(store.get(radio.canReturn)).toBe(false);
    await radio.createStation(SEED);
    expect(copies()).toHaveLength(1);
    expect(store.get(radio.canReturn)).toBe(true);
    const removed: number[] = [];
    host.fb.on('playlist:removed', ({ indices }) => removed.push(...indices));
    expect(await radio.returnBack()).toBe(true);
    expect(store.get(source)).toEqual(ALBUM);
    const view = lists.items.find((list) => list.name === LIBRARY_VIEW_PLAYLIST);
    // 删在播序列前面的列表会让它的序号前移，宿主随之报不出正在播放的行号
    expect(Math.min(...removed)).toBeGreaterThan(view?.index ?? Infinity);
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: view?.guid, index: 4 }]);
    expect(copies()).toEqual([]);
    expect(store.get(radio.canReturn)).toBe(false);
    store.set(state, on(makeRow('Mix', 4), { canSeek: false }));
    await flush();
    expect(host.callsTo('playback.setPosition')).toEqual([]);
    store.set(state, on(makeRow('Mix', 4)));
    expect(host.callsTo('playback.setPosition')).toEqual([{ position: 42 }]);
  });

  describe('在播的不在任何列表里（从播放历史重播、插播的一首）', () => {
    const REPLAYED = makeTrack({ path: 'file://E:/Music/replayed.flac', title: '重播的一首' });

    /** 插播的一首放到 42 秒，它播完后接着播 Mix 的第 5 首；`known` 为假时推算不出接着播哪一首 */
    function replaying(known = true) {
      const env = fromMix([batch('1')]);
      env.host.answer('playback.getCurrentTrackIndex', {
        success: true,
        found: false,
        playlist: null,
        playlistGuid: null,
        index: null,
      });
      env.store.set(env.state, on(REPLAYED, { position: 42 }));
      const { guid, index, name, trackCount } = env.mix;
      if (known)
        env.store.set(env.upNext, {
          ...EMPTY_UP_NEXT,
          list: { guid, index, name },
          sourceCount: trackCount,
          total: trackCount - 4,
        });
      const played = () => env.host.callsTo('playlist.playTrack').at(-1)?.['index'];
      const inserted = () => env.host.callsTo('playlist.insertTracks');
      return { ...env, played, inserted };
    }

    it('恢复后仍从它的进度接着放，之后接着播原来的下一首', async () => {
      const { radio, host, store, state, copies, played, inserted } = replaying();
      await radio.createStation(SEED);
      expect(store.get(radio.canReturn)).toBe(true);
      expect(await radio.returnBack()).toBe(true);
      expect(inserted()).toHaveLength(1);
      expect(inserted()[0]).toMatchObject({ position: 4 });
      expect(JSON.stringify(inserted()[0])).toContain('replayed.flac');
      expect(played()).toBe(4);
      expect(copies()).toEqual([]);
      store.set(state, on(REPLAYED));
      expect(host.callsTo('playback.setPosition')).toEqual([{ position: 42 }]);
    });

    it('推算不出接着播哪一首时（随机顺序），从在播的列表开头起', async () => {
      const { radio, played } = replaying(false);
      await radio.createStation(SEED);
      expect(await radio.returnBack()).toBe(true);
      expect(played()).toBe(0);
    });

    it('起播失败后再恢复，不重复插入', async () => {
      const { radio, host, inserted } = replaying();
      await radio.createStation(SEED);
      host.answer('playlist.playTrack', hostFailure('NOT_FOUND'));
      expect(await radio.returnBack()).toBe(false);
      expect(await radio.returnBack()).toBe(false);
      expect(inserted()).toHaveLength(1);
    });
  });

  describe('恢复时放的还是创建电台时的那一首', () => {
    /**
     * 以 Mix 里在播的第 5 首开电台后：专用列表里是这一首与两首电台推荐，它接着放到 90 秒。
     * `unlisted` 时在播的那一首不在 Mix 里，它播完后接着播 Mix 的第 5 首
     */
    async function sameSong({ unlisted = false } = {}) {
      const env = fromMix([batch('1')], 0, [
        makePlaylist(0, 'Mix', { trackCount: 8, isPlaying: true }),
        makePlaylist(1, LIBRARY_VIEW_PLAYLIST),
      ]);
      const { lists, store, state, mix } = env;
      lists.setTracks(
        mix.guid,
        Array.from({ length: 8 }, (_, row) => makeRow('Mix', row)),
      );
      const song = unlisted
        ? makeTrack({ path: 'file://E:/Music/replayed.flac' })
        : makeRow('Mix', 4);
      store.set(state, on(song, { position: 42 }));
      if (unlisted) {
        lists.content.played({ ...mix, guid: '' }, 0);
        const { guid, index, name, trackCount } = mix;
        store.set(env.upNext, {
          ...EMPTY_UP_NEXT,
          list: { guid, index, name },
          sourceCount: trackCount,
          total: trackCount - 4,
        });
      }
      env.playAfter.mockImplementationOnce(async (_first, _tracks, recorded) => {
        store.set(env.source, recorded);
        return true;
      });
      await env.radio.createStation(SEED);
      const view = lists.items.find((list) => list.name === LIBRARY_VIEW_PLAYLIST);
      if (!view) throw new Error('没有专用列表');
      lists.setTracks(view.guid, [
        { ...makeRow('Mix', 0), ...song },
        { ...makeRow('Mix', 0), ...playing('1') },
        { ...makeRow('Mix', 0), ...playing('2') },
      ]);
      const listed = lists.items.find((list) => list.guid === view.guid) ?? view;
      lists.content.played(listed, 0);
      store.set(state, on(song, { position: 90 }));
      const shown = () => lists.tracksOf(listed).map((track) => track.path);
      return { ...env, song, shown };
    }
    const mixPaths = Array.from({ length: 8 }, (_, row) => makeRow('Mix', row).path);

    it('它接着放，不重新起播、不跳进度；前后换回原来的曲目，来源记回原来的，副本删掉', async () => {
      const { radio, host, store, source, copies, shown } = await sameSong();
      expect(await radio.returnBack()).toBe(true);
      expect(shown()).toEqual(mixPaths);
      expect(host.callsTo('playlist.playTrack')).toEqual([]);
      expect(host.callsTo('playback.setPosition')).toEqual([]);
      expect(store.get(source)).toEqual(ALBUM);
      expect(copies()).toEqual([]);
    });

    it('它原先不在列表里时插在续播的位置，同样接着放', async () => {
      const { radio, host, song, shown } = await sameSong({ unlisted: true });
      expect(await radio.returnBack()).toBe(true);
      expect(shown()).toEqual([...mixPaths.slice(0, 4), song.path, ...mixPaths.slice(4)]);
      expect(host.callsTo('playlist.playTrack')).toEqual([]);
      expect(host.callsTo('playback.setPosition')).toEqual([]);
    });

    it('前后的曲目没换成时，退回重新起播原来那一首', async () => {
      const { radio, host, lists } = await sameSong();
      host.answer('playlist.insertTracks', hostFailure('LOCKED'));
      expect(await radio.returnBack()).toBe(true);
      const view = lists.items.find((list) => list.name === LIBRARY_VIEW_PLAYLIST);
      expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: view?.guid, index: 4 }]);
      expect(host.callsTo('playback.setPosition')).toEqual([{ position: 42 }]);
    });
  });

  it('私人 FM 不留副本；从种子电台换到私人 FM 时副本删掉', async () => {
    const fm = fromMix();
    await fm.radio.start('wy', '私人 FM', batch('1'));
    expect(fm.copies()).toEqual([]);
    expect(fm.store.get(fm.radio.canReturn)).toBe(false);

    const { radio, store, copies } = fromMix([batch('1')]);
    await radio.createStation(SEED);
    expect(copies()).toHaveLength(1);
    await radio.start('wy', '私人 FM', batch('2'));
    expect(copies()).toEqual([]);
    expect(store.get(radio.canReturn)).toBe(false);
  });

  it('起播的换曲先于来源记成电台时副本留着；别处起播换掉来源后副本删掉，不再能回去', async () => {
    const { radio, store, source, state, playAfter, copies, flush } = fromMix([batch('1')]);
    playAfter.mockImplementationOnce(async (_first, tracks, recorded) => {
      store.set(state, on(playing(tracks[0]?.ref.id ?? '')));
      await flush();
      store.set(source, recorded);
      return true;
    });
    await radio.createStation(SEED);
    await flush();
    expect(copies()).toHaveLength(1);
    store.set(source, { kind: 'album', subject: 'b', name: '另一张' });
    await flush();
    expect(copies()).toEqual([]);
    expect(store.get(radio.canReturn)).toBe(false);
  });

  it('电台起播失败时删掉刚留的副本；回去起播失败时副本留着，还能再回', async () => {
    const failed = fromMix([batch('1')]);
    failed.playAfter.mockResolvedValueOnce(false);
    expect(await failed.radio.createStation(SEED)).toBe(false);
    expect(failed.copies()).toEqual([]);
    expect(failed.store.get(failed.radio.canReturn)).toBe(false);

    const { radio, host, store, source, copies } = fromMix([batch('1')]);
    await radio.createStation(SEED);
    host.answer('playlist.playTrack', hostFailure('NOT_FOUND'));
    expect(await radio.returnBack()).toBe(false);
    expect(store.get(radio.notice)).toEqual({ kind: 'restore-failed' });
    expect(copies()).toHaveLength(1);
    expect(store.get(radio.canReturn)).toBe(true);
    expect(store.get(source)).toMatchObject({ kind: 'radio', subject: SEED_SUBJECT });
  });

  it('回去时还在取的那一批不追加进原来的序列', async () => {
    const { radio, personal, queue, flush } = fromMix();
    let answer: (tracks: readonly MusicTrack[]) => void = () => {};
    personal
      .mockImplementationOnce(async () => batch('1'))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await radio.createStation(SEED);
    await flush();
    expect(await radio.returnBack()).toBe(true);
    answer(batch('2'));
    await flush();
    expect(queue).not.toHaveBeenCalled();
  });

  it('启动时没有上一页的记录（foobar2000 重启、页面崩溃）：删掉留下的副本，接着放电台，不再能回去', async () => {
    const { radio, store, source, lists, queue, reach, flush } = setup([batch('2')], 0, [
      makePlaylist(0, 'Mix'),
      makePlaylist(1, RADIO_RETURN_PLAYLIST),
      makePlaylist(2, LIBRARY_VIEW_PLAYLIST, { isPlaying: true }),
    ]);
    await flush();
    expect(lists.items.map((list) => list.name)).toEqual(['Mix', LIBRARY_VIEW_PLAYLIST]);
    store.set(source, FM);
    reach('1');
    await flush();
    expect(ids(queue.mock.calls[0]?.[0])).toEqual(['2']);
    expect(store.get(radio.canReturn)).toBe(false);
  });
});

describe('页面重新载入', () => {
  /** 从专辑开种子电台，放到 `reached` 这一首时重新载入页面；`back` 是新的一页 */
  async function reload(next: (readonly MusicTrack[])[], lists?: readonly PlaylistInfo[]) {
    const first = setup([batch('1', '2', '3', '4', '5', '6', '7')]);
    const mix = first.lists.items.find((list) => list.name === 'Mix');
    if (!mix) throw new Error('没有 Mix');
    first.lists.content.played(mix, 4);
    first.store.set(first.state, on(makeRow('Mix', 4), { position: 42 }));
    first.store.set(first.source, ALBUM);
    await first.radio.createStation(SEED);
    first.reach('1');
    await first.flush();
    const left = first.unload();
    const page = setup(next, 0, lists ?? first.lists.items, left);
    // 播放来源从存档读回，晚于第一次状态更新
    page.store.set(page.state, on(playing('1')));
    page.store.set(page.source, { kind: 'radio', subject: SEED_SUBJECT, name: '曲目 s' });
    await page.flush();
    return page;
  }

  it('没播的还够时不再取；不够时按下一个种子取，取过的不再追加', async () => {
    const { personal, queue, reach, flush } = await reload([batch('2', '3', '8')]);
    expect(personal).not.toHaveBeenCalled();
    reach('2');
    await flush();
    expect(personal.mock.calls[0]?.[0]).toEqual({ platform: 'wy', kind: 'similar', seed: '1' });
    expect(ids(queue.mock.calls[0]?.[0])).toEqual(['8']);
  });

  it('仍能恢复原队列：副本还在，回到原来那一首与进度', async () => {
    const { radio, store, source, state, lists, host } = await reload([]);
    expect(store.get(radio.canReturn)).toBe(true);
    expect(lists.items.some((list) => list.name === RADIO_RETURN_PLAYLIST)).toBe(true);
    expect(await radio.returnBack()).toBe(true);
    expect(store.get(source)).toEqual(ALBUM);
    store.set(state, on(makeRow('Mix', 4)));
    expect(host.callsTo('playback.setPosition')).toEqual([{ position: 42 }]);
  });

  it('副本已经被删掉时不提供恢复；来源不再是电台时删掉副本', async () => {
    const gone = await reload([], [makePlaylist(0, 'Mix', { isPlaying: true })]);
    expect(gone.store.get(gone.radio.canReturn)).toBe(false);
    const { radio, store, source, lists, flush } = await reload([]);
    store.set(source, ALBUM);
    await flush();
    expect(store.get(radio.canReturn)).toBe(false);
    expect(lists.items.some((list) => list.name === RADIO_RETURN_PLAYLIST)).toBe(false);
  });

  it('播放来源还没读回就又重新载入：上一页的记录原样留给再下一页', async () => {
    const first = setup([batch('1', '2', '3', '4', '5', '6')]);
    await first.radio.createStation(SEED);
    const left = first.unload();
    expect(left).not.toBeNull();
    expect(setup([], 0, undefined, left).unload()).toEqual(left);
    expect(setup([], 0, undefined, '不是 JSON').unload()).toBeNull();
  });
});
