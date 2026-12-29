import type { LocatedTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  queueViewAtom,
  startQueueState,
  type QueueView,
} from '../../../../src/playback/queue/queueState.ts';
import {
  startUpNext,
  upEarlierAtom,
  upListAtom,
  upNextAtom,
} from '../../../../src/playback/queue/upNext.ts';
import { installPrefStorage } from '../../../../src/kit/localPref.ts';
import { startPlaylists } from '../../../../src/playback/playlists.ts';
import { RESUME_POINT_KEY, startResumePoint } from '../../../../src/playback/resumePoint.ts';
import type { HostParams } from '../../../fixtures/fakeHost.ts';
import { installFakeQueue } from '../../../fixtures/fakeQueue.ts';
import { numberParam } from '../../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const GUID = '{11111111-1111-1111-1111-111111111111}';
const ROWS = ['r0', 'r1', 'r2', 'r3', 'r4'];

function setup(
  options: {
    order?: string;
    follow?: boolean;
    at?: number | null;
    holdFollow?: boolean;
    size?: number;
    /** 来源列表的名字，缺省是用户自己的列表 */
    name?: string;
  } = {},
) {
  let rows = options.size ? Array.from({ length: options.size }, (_, i) => `r${i}`) : ROWS;
  const host = installFakeHost({
    answers: {
      playback: {
        getCurrentTrackIndex:
          options.at === null
            ? { success: true, found: false, playlist: null, playlistGuid: null, index: null }
            : {
                success: true,
                found: true,
                playlist: 0,
                playlistGuid: GUID,
                index: options.at ?? 1,
              },
      },
      config: {
        getPlaybackFollowCursor: {
          success: true,
          enabled: options.follow ?? false,
          value: options.follow ?? false,
        },
      },
      playlist: {
        getAll: () => ({
          success: true,
          count: 1,
          playlists: [
            {
              index: 0,
              guid: GUID,
              name: options.name ?? 'Night drive',
              trackCount: rows.length,
              isActive: true,
              isPlaying: true,
              isLocked: false,
              canReorder: true,
              isAutoplaylist: false,
            },
          ],
        }),
        getTracks: (params: HostParams) => {
          const start = numberParam(params, 'start') ?? 0;
          const count = numberParam(params, 'count') ?? 0;
          const tracks = rows
            .slice(start, start + count)
            .map((title) => makeTrack({ path: `file://E:/Music/${title}.flac`, title }));
          return {
            success: true,
            playlist: 0,
            start,
            count: tracks.length,
            total: rows.length,
            tracks,
          };
        },
      },
    },
  });
  const store = createStore();
  const order = atom<string | null>(options.order ?? 'default');
  const stopped = atom(false);
  const queue = atom<QueueView>({ status: 'ready', entries: [], starting: false });
  const followRead = options.holdFollow ? host.hold('config.getPlaybackFollowCursor') : null;
  const playlists = startPlaylists(store, host.fb);
  const service = startUpNext(store, { order, stopped, queue, playlists }, host.fb);
  onTestFinished(() => playlists.dispose());
  const titles = () => store.get(upNextAtom).rows.map((row) => row.track.title);
  /** 换掉来源列表的内容，不推事件 */
  const replaceRows = (next: string[]) => {
    rows = next;
  };
  return { host, store, order, stopped, queue, service, titles, followRead, replaceRows };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 换曲事件的载荷：从来源列表第 `row` 行起播；`null` 是没有列表位置的曲目 */
const playedAt = (row: number | null, title: string): LocatedTrack => ({
  ...makeTrack({ title }),
  ...(row === null ? {} : { playlist: 0, playlistGuid: GUID, index: row }),
});

/** 来源列表加了一行：起点要重新向宿主读 */
const rowAdded = {
  playlistGuid: GUID,
  playlist: 0,
  start: 0,
  count: 1,
  contentVersion: '1',
} as const;

describe('startUpNext', () => {
  it('读取起点时切换播放顺序，旧起点不能提前发布成新范围', async () => {
    const { host, store, order, service } = setup({ at: 0, size: 80 });
    await service.ready;
    const positions = host.hold('playback.getCurrentTrackIndex');
    host.emit('playlist:itemsAdded', rowAdded);
    store.set(order, 'repeat-playlist');
    await settle();
    expect(store.get(upNextAtom)).toMatchObject({ total: 79, refreshing: true });
    positions.respond(0, { playlistGuid: GUID, success: true, found: true, playlist: 0, index: 1 });
    await settle();
    expect(store.get(upNextAtom)).toMatchObject({ total: 78, refreshing: false });
    service.dispose();
  });

  it('换曲等曲目读取时保留列表，准备完才一次发布新范围', async () => {
    const { host, store, service } = setup({ at: 0, size: 80 });
    await service.ready;
    const before = store.get(upNextAtom);
    const snapshots: (typeof before)[] = [];
    const off = store.sub(upNextAtom, () => snapshots.push(store.get(upNextAtom)));
    const tracks = host.hold('playlist.getTracks');
    host.emit('playback:trackChanged', playedAt(1, 'r1'));
    await settle();
    expect(store.get(upNextAtom).total).toBe(79);
    expect(store.get(upNextAtom).rows).toEqual(before.rows);
    expect(await service.readSelection([0], before.version)).toBeNull();
    tracks.release();
    await settle();
    expect(store.get(upNextAtom).total).toBe(78);
    expect(store.get(upNextAtom).rows[0]?.track.title).toBe('r2');
    expect(snapshots.every((view) => view.total > 0 && view.rows.length > 0)).toBe(true);
    off();
    service.dispose();
  });
  it('在来源中段浏览时换曲，替换先读原视口附近而非重新读队首', async () => {
    const { host, store, service } = setup({ at: 0, size: 5001 });
    await service.ready;
    await service.readRange(2500, 2510);
    const before = host.callsTo('playlist.getTracks').length;
    host.emit('playback:trackChanged', playedAt(1, 'r1'));
    await settle();
    expect(store.get(upNextAtom).rows.some((row) => row.row === 2501)).toBe(true);
    expect(
      host
        .callsTo('playlist.getTracks')
        .slice(before)
        .every((call) => Number(call['start']) > 1900),
    ).toBe(true);
    service.dispose();
  });

  it('手动队列变化未改变续播起点时，保留页与代次', async () => {
    const { store, queue, service, host } = setup({ at: 0, size: 2001 });
    await service.ready;
    await service.readRange(1500, 1520);
    const before = store.get(upNextAtom);
    const calls = host.callsTo('playlist.getTracks').length;
    store.set(queue, {
      status: 'ready',
      starting: false,
      entries: [{ key: 'manual', track: makeTrack({ title: '插播' }), spot: null }],
    });
    await settle();
    expect(store.get(upNextAtom)).toBe(before);
    expect(host.callsTo('playlist.getTracks')).toHaveLength(calls);
    service.dispose();
  });
  it('完整总量可直接读到末尾，不必逐页经过中间曲目', async () => {
    const { host, store, service, titles } = setup({ at: 0, size: 5001 });
    await service.ready;
    expect(store.get(upNextAtom).total).toBe(5000);
    // 视口所在的那一页，加上往前预取的三页
    expect(titles()).toHaveLength(800);
    const before = host.callsTo('playlist.getTracks').length;
    await service.readRange(4990, 4999);
    expect(titles().at(-1)).toBe('r5000');
    expect(
      host
        .callsTo('playlist.getTracks')
        .slice(before)
        .every((p) => Number(p['start']) >= 4401),
    ).toBe(true);
    service.dispose();
  });

  it('重复列表跨页也只列这一轮还剩的，不绕回开头', async () => {
    const { store, service, titles } = setup({ order: 'repeat-playlist', at: 260, size: 524 });
    await service.ready;
    expect(store.get(upNextAtom).total).toBe(263);
    expect(titles()).toEqual(Array.from({ length: 263 }, (_, i) => `r${i + 261}`));
    service.dispose();
  });

  it('换曲后在途旧页不能覆盖新的来源', async () => {
    const { host, service, titles } = setup({ at: 0, size: 2001 });
    await service.ready;
    const held = host.hold('playlist.getTracks');
    const reading = service.readRange(1500, 1501);
    await settle();
    host.emit('playback:trackChanged', playedAt(1997, 'r1997'));
    await settle();
    held.release();
    await reading;
    await settle();
    expect(titles()).toEqual(['r1998', 'r1999', 'r2000']);
    service.dispose();
  });

  it('默认顺序：从续播起点的下一行列到末尾，带来源列表', async () => {
    const { store, service, titles } = setup({ at: 1 });
    await service.ready;
    expect(titles()).toEqual(['r2', 'r3', 'r4']);
    expect(store.get(upNextAtom).list?.guid).toBe(GUID);
  });

  it('在播主题起播用的专用列表时照样推算', async () => {
    const { service, store, titles } = setup({ name: '[Library View]' });
    await service.ready;
    expect(store.get(upNextAtom).list?.guid).toBe(GUID);
    expect(titles()).toEqual(['r2', 'r3', 'r4']);
    service.dispose();
  });

  it('专用列表整份换掉后起播：「接下来」按换进去的行数列，不按目录里的旧行数', async () => {
    const { host, service, titles } = setup({ name: '[Library View]', size: 2, at: 0 });
    await service.ready;
    expect(titles()).toEqual(['r1']);
    const fresh = Array.from({ length: 8 }, (_, i) => `n${i}`);
    host.answer('playlist.getAll', {
      success: true,
      count: 1,
      playlists: [
        {
          index: 0,
          guid: GUID,
          name: '[Library View]',
          trackCount: fresh.length,
          isActive: true,
          isPlaying: true,
          isLocked: false,
          canReorder: true,
          isAutoplaylist: false,
        },
      ],
    });
    host.answer('playlist.getTracks', (params: HostParams) => {
      const start = numberParam(params, 'start') ?? 0;
      const count = numberParam(params, 'count') ?? 0;
      const tracks = fresh
        .slice(start, start + count)
        .map((title) => makeTrack({ path: `file://E:/Music/${title}.flac`, title }));
      return {
        success: true,
        playlist: 0,
        start,
        count: tracks.length,
        total: fresh.length,
        tracks,
      };
    });
    // 换内容的事件先到，它触发的起点读取还没答，起播的换曲事件就来了
    const positions = host.hold('playback.getCurrentTrackIndex');
    host.emit('playlist:itemsAdded', { ...rowAdded, count: fresh.length });
    host.emit('playback:trackChanged', playedAt(0, 'n0'));
    positions.respond(0, { playlistGuid: GUID, success: true, found: true, playlist: 0, index: 0 });
    await vi.waitFor(() => expect(titles()).toEqual(fresh.slice(1)));
    service.dispose();
  });

  it('来源列表改过之后读播放列表目录失败：保留上一次的推算结果', async () => {
    const { host, store, service, titles } = setup();
    await service.ready;
    expect(titles()).toEqual(['r2', 'r3', 'r4']);
    host.answer('playlist.getAll', { success: false, error: '读取失败', code: 'OPERATION_FAILED' });
    host.emit('playlist:itemsReplaced', rowAdded);
    await vi.waitFor(() =>
      expect(host.callsTo('playlist.getAll').length).toBeGreaterThanOrEqual(2),
    );
    await vi.waitFor(() => expect(store.get(upNextAtom).refreshing).toBe(false));
    expect(store.get(upNextAtom).list?.guid).toBe(GUID);
    expect(titles()).toEqual(['r2', 'r3', 'r4']);
    service.dispose();
  });

  it('首次读取失败仍保留总量，允许从第一批重试', async () => {
    const { host, store, service, titles } = setup({ at: 0, size: 80 });
    const held = host.hold('playlist.getTracks');
    await settle();
    held.respond(0, { success: false, error: '读取失败', code: 'OPERATION_FAILED' });
    await service.ready;
    expect(store.get(upNextAtom)).toMatchObject({ total: 79, failedPages: new Set([0]) });
    expect(titles()).toEqual([]);
    const retry = service.readRange(0, 0, true);
    await settle();
    held.release();
    await retry;
    expect(titles()).toHaveLength(79);
    expect(titles()[0]).toBe('r1');
    service.dispose();
  });

  it('服务释放后，在途续读不会追加，也不会再发新批次', async () => {
    const { host, service, titles } = setup({ at: 0, size: 2001 });
    await service.ready;
    const held = host.hold('playlist.getTracks');
    const reading = service.readRange(1500, 1501);
    await settle();
    service.dispose();
    held.release();
    await reading;
    // 视口所在的那一页，加上往前预取的三页
    expect(titles()).toHaveLength(800);
    const before = host.callsTo('playlist.getTracks').length;
    await service.readRange(1500, 1501);
    expect(host.callsTo('playlist.getTracks')).toHaveLength(before);
  });

  it('重复列表：到末尾就停，不绕回开头，最后一首在播放时这一段是空的', async () => {
    const { service, titles } = setup({ order: 'repeat-playlist', at: 3 });
    await service.ready;
    expect(titles()).toEqual(['r4']);
    const last = setup({ order: 'repeat-playlist', at: 4 });
    await last.service.ready;
    expect(last.titles()).toEqual([]);
    expect(last.store.get(upNextAtom).total).toBe(0);
    service.dispose();
    last.service.dispose();
  });

  it('随机顺序、单曲循环、开了播放跟随光标、停止时都不出现', async () => {
    const random = setup({ order: 'shuffle-tracks' });
    await random.service.ready;
    expect(random.titles()).toEqual([]);
    const follow = setup({ follow: true });
    await follow.service.ready;
    expect(follow.titles()).toEqual([]);
    const stopped = setup();
    await stopped.service.ready;
    stopped.store.set(stopped.stopped, true);
    await settle();
    expect(stopped.titles()).toEqual([]);
  });

  it.each([
    ['随机顺序', { order: 'shuffle-tracks' }],
    ['单曲循环', { order: 'repeat-track' }],
    ['播放跟随光标', { follow: true }],
  ])('%s：队列页照常列出整张列表并标出正在播放的那一行，不冒充下一首', async (_, options) => {
    const { host, store, service } = setup({ ...options, at: 2 });
    await service.ready;
    const listed = () => store.get(upListAtom);
    expect(listed().rows.map((row) => row.track.title)).toEqual(ROWS);
    expect(listed().whole).toEqual({ playing: 2 });
    expect(store.get(upNextAtom)).toMatchObject({ list: null, rows: [], total: 0 });
    host.emit('playback:trackChanged', playedAt(4, 'r4'));
    await settle();
    expect(listed().whole).toEqual({ playing: 4 });
    expect(listed().total).toBe(ROWS.length);
  });

  it('停止后列出整张列表，没有正在播放的行；恢复播放后回到剩余的曲目', async () => {
    const { store, stopped, service } = setup({ at: 2 });
    await service.ready;
    store.set(stopped, true);
    await settle();
    expect(store.get(upListAtom)).toMatchObject({ total: ROWS.length, whole: { playing: null } });
    store.set(stopped, false);
    await settle();
    expect(store.get(upListAtom)).toMatchObject({ total: 2, whole: null });
  });

  describe('宿主报不出起点，记着上次播放到的位置', () => {
    async function recalled(guid = GUID) {
      const point = JSON.stringify({ guid, row: 2, key: 'r2', position: 0 });
      installPrefStorage({
        getItem: (key) => (key === RESUME_POINT_KEY ? point : null),
        setItem: () => {},
      });
      onTestFinished(() => installPrefStorage(null));
      const env = setup({ at: null });
      const state = atom({ track: null, state: 'stopped' as const, position: 0, canSeek: false });
      const addressed = Promise.resolve();
      onTestFinished(startResumePoint(env.store, { state, addressed }, env.host.fb).dispose);
      return env;
    }

    it('重启后停着：列出整张列表，没有正在播放的行', async () => {
      const { store, stopped, service } = await recalled();
      store.set(stopped, true);
      await service.ready;
      await vi.waitFor(() => expect(store.get(upListAtom).refreshing).toBe(false));
      expect(store.get(upListAtom)).toMatchObject({ total: 5, whole: { playing: null } });
    });

    it('在线曲目还没打开：从那一行往下列，换曲后改按宿主报的位置', async () => {
      const { host, service, titles } = await recalled();
      await service.ready;
      expect(titles()).toEqual(['r3', 'r4']);
      host.emit('playback:trackChanged', playedAt(3, 'r3'));
      await vi.waitFor(() => expect(titles()).toEqual(['r4']));
    });

    it('那张列表已经删掉时仍是空的', async () => {
      const { store, service } = await recalled('{22222222-2222-2222-2222-222222222222}');
      await service.ready;
      expect(store.get(upListAtom)).toMatchObject({ list: null, total: 0, refreshing: false });
    });
  });

  it('播放到最后一首：列表还在，后面没有曲目', async () => {
    const { store, service } = setup({ at: 4 });
    await service.ready;
    expect(store.get(upListAtom)).toMatchObject({ list: { guid: GUID }, total: 0, whole: null });
  });

  it('换成推算得出的顺序时重新推算', async () => {
    const { store, order, service, titles } = setup({ order: 'random', at: 2 });
    await service.ready;
    expect(titles()).toEqual([]);
    store.set(order, 'default');
    await settle();
    expect(titles()).toEqual(['r3', 'r4']);
  });

  it.each([true, false])('播放跟随光标已变成 %s：迟到的初读不能覆盖事件', async (enabled) => {
    const { host, service, titles, followRead } = setup({ follow: !enabled, holdFollow: true });
    await settle();
    if (!followRead) throw new Error('缺少扣留的初读');
    expect(followRead.pending).toHaveLength(1);
    host.emit('playback:followCursorChanged', { enabled });
    followRead.release();
    await service.ready;
    expect(titles()).toEqual(enabled ? [] : ['r2', 'r3', 'r4']);
    service.dispose();
  });

  it('播放列表外的曲目期间起点前面的行增减：按曲目重新找到起点，照常推算', async () => {
    const env = setup({ at: 1 });
    const { host, store, service, titles } = env;
    const state = atom({ track: null, state: 'stopped' as const, position: 0, canSeek: false });
    const point = startResumePoint(store, { state, addressed: Promise.resolve() }, host.fb);
    onTestFinished(point.dispose);
    await Promise.all([service.ready, point.ready]);
    const playing = { ...playedAt(1, 'r1'), path: 'file://E:/Music/r1.flac' };
    host.emit('playback:trackChanged', playing);
    host.emit('playback:trackChanged', playedAt(null, 'queued'));
    await settle();
    env.replaceRows(['new', ...ROWS]);
    host.emit('playlist:itemsAdded', rowAdded);
    await vi.waitFor(() =>
      expect(store.get(upListAtom)).toMatchObject({ total: 3, sourceCount: 6, whole: null }),
    );
    expect(titles()).toEqual(['r2', 'r3', 'r4']);
    env.replaceRows(['r1', 'x', 'r2']);
    host.emit('playlist:itemsAdded', rowAdded);
    await vi.waitFor(() => expect(titles()).toEqual(['x', 'r2']));
  });

  it('播放列表外的曲目期间列表被改，找不到起点那一首：改列整张列表', async () => {
    const { host, store, service, titles } = setup({ at: 1 });
    await service.ready;
    host.emit('playback:trackChanged', playedAt(null, 'queued'));
    await settle();
    expect(titles()).toEqual(['r2', 'r3', 'r4']);
    host.emit('playlist:itemsAdded', rowAdded);
    await settle();
    expect(titles()).toEqual([]);
    expect(store.get(upListAtom)).toMatchObject({ total: 5, whole: { playing: null } });
  });

  it('队列里有带列表位置的条目：起点跟到最后一条的位置', async () => {
    const { store, queue, service, titles } = setup({ at: 0 });
    await service.ready;
    store.set(queue, {
      status: 'ready',
      starting: false,
      entries: [
        {
          key: 'x#0',
          track: makeTrack({ path: 'file://E:/Music/r3.flac', title: 'r3' }),
          spot: { playlist: 0, row: 3 },
        },
        { key: 'y#0', track: makeTrack({ title: 'y' }), spot: null },
      ],
    });
    await settle();
    expect(titles()).toEqual(['r4']);
  });

  it('点选起播时目标先排进队首：「接下来」不提前重排，换曲之后一起换', async () => {
    const { host, store, queue, service, titles } = setup({ at: 0 });
    const fake = installFakeQueue(host);
    const state = startQueueState(store, host.fb);
    const off = store.sub(queueViewAtom, () => store.set(queue, store.get(queueViewAtom)));
    await Promise.all([service.ready, state.ready]);
    expect(titles()).toEqual(['r1', 'r2', 'r3', 'r4']);
    // 点选第 3 行：宿主先把目标连同列表位置排进队首，再发 starting，音频还在打开
    await host.fb.queue.insertNext([{ playlist: 0, item: 3 }], 0);
    host.emit('playback:starting', { command: 'play', paused: false });
    await settle();
    await settle();
    expect(fake.items).toHaveLength(1);
    expect(titles()).toEqual(['r1', 'r2', 'r3', 'r4']);
    const opened = fake.items[0]?.track;
    if (!opened) throw new Error('队列里没有目标');
    host.emit('playback:trackChanged', { ...opened, playlist: 0, playlistGuid: GUID, index: 3 });
    fake.set([]);
    host.emit('playback:queueChanged', {
      origin: 'playback_advance',
      count: 0,
      contentVersion: '9',
    });
    await vi.waitFor(() => expect(titles()).toEqual(['r4']));
    off();
    state.dispose();
    service.dispose();
  });

  it('读起点途中换了曲：晚到的旧应答不盖掉换曲事件带来的起点', async () => {
    const { host, service, titles } = setup({ at: 0 });
    await service.ready;
    const held = host.hold('playback.getCurrentTrackIndex');
    host.emit('playlist:itemsAdded', rowAdded);
    host.emit('playback:trackChanged', playedAt(3, 'r3'));
    await settle();
    expect(titles()).toEqual(['r4']);
    held.respond(0, { playlistGuid: GUID, success: true, found: true, playlist: 0, index: 1 });
    await settle();
    expect(titles()).toEqual(['r4']);
  });

  it('外部坐标队列项在来源重排后指向另一首，停止推算而不展示错误的后续', async () => {
    const { host, store, queue, service, titles } = setup({ at: 0 });
    await service.ready;
    store.set(queue, {
      status: 'ready',
      starting: false,
      entries: [
        {
          key: 'r3#0',
          track: makeTrack({ path: 'file://E:/Music/r3.flac' }),
          spot: { playlist: 0, row: 3 },
        },
      ],
    });
    await settle();
    expect(titles()).toEqual(['r4']);
    host.answer('playlist.getTracks', {
      success: true,
      playlist: 0,
      start: 3,
      count: 1,
      total: 5,
      tracks: [makeTrack({ path: 'file://E:/Music/another.flac' })],
    });
    host.emit('playlist:itemsReordered', {
      playlistGuid: GUID,
      playlist: 0,
      count: 5,
      contentVersion: '1',
    });
    await settle();
    expect(store.get(upNextAtom).list).toBeNull();
    expect(titles()).toEqual([]);
  });

  it('外部坐标的列表序号指到另一张，即使同一行有同曲也不沿用', async () => {
    const { host, store, queue, service } = setup({ at: 0 });
    await service.ready;
    store.set(queue, {
      status: 'ready',
      starting: false,
      entries: [
        {
          key: 'r3#0',
          track: makeTrack({ path: 'file://E:/Music/r3.flac' }),
          spot: { playlist: 0, row: 3 },
        },
      ],
    });
    await settle();
    expect(store.get(upNextAtom).list?.guid).toBe(GUID);
    host.answer('playlist.getAll', {
      success: true,
      count: 1,
      playlists: [
        {
          index: 0,
          guid: '{22222222-2222-2222-2222-222222222222}',
          name: 'Other',
          trackCount: 5,
          isActive: true,
          isPlaying: true,
          isLocked: false,
          canReorder: true,
          isAutoplaylist: false,
        },
      ],
    });
    host.emit('playlist:reordered', {
      count: 1,
      guids: ['{22222222-2222-2222-2222-222222222222}'],
    });
    await settle();
    expect(store.get(upNextAtom).list).toBeNull();
  });

  describe('前面那几行', () => {
    it('播到第 N 行时是第 0 行到它前一行，界面要了才读，读到的是来源里的行号', async () => {
      const { host, store, service } = setup({ at: 3, size: 10 });
      await service.ready;
      expect(store.get(upEarlierAtom)).toMatchObject({ total: 3, rows: [] });
      expect(host.callsTo('playlist.getTracks').every((call) => Number(call['start']) >= 4)).toBe(
        true,
      );
      await service.readEarlier(0, 2);
      expect(store.get(upEarlierAtom).rows.map((row) => [row.row, row.track.title])).toEqual([
        [0, 'r0'],
        [1, 'r1'],
        [2, 'r2'],
      ]);
      service.dispose();
    });

    it('换到下一行时多出一行，已读的行留着，不先清空', async () => {
      const { host, store, service } = setup({ at: 3, size: 10 });
      await service.ready;
      await service.readEarlier(0, 2);
      const snapshots: number[] = [];
      const off = store.sub(upEarlierAtom, () =>
        snapshots.push(store.get(upEarlierAtom).rows.length),
      );
      host.emit('playback:trackChanged', playedAt(4, 'r4'));
      await settle();
      expect(store.get(upEarlierAtom)).toMatchObject({ total: 4, refreshing: false });
      expect(snapshots.every((count) => count > 0)).toBe(true);
      off();
      service.dispose();
    });

    it('连续换曲、读页还没回来时，这一段不先多出行，读好后与「接下来」一起换上', async () => {
      const { host, store, service } = setup({ at: 0, size: 10 });
      await service.ready;
      const tracks = host.hold('playlist.getTracks');
      host.emit('playback:trackChanged', playedAt(1, 'r1'));
      await settle();
      host.emit('playback:trackChanged', playedAt(2, 'r2'));
      await settle();
      expect(store.get(upEarlierAtom).total).toBe(0);
      tracks.release();
      await vi.waitFor(() =>
        expect(store.get(upEarlierAtom)).toMatchObject({ total: 2, refreshing: false }),
      );
      expect(store.get(upNextAtom).total).toBe(7);
      service.dispose();
    });

    // 沉浸视图据此区分「前面没有曲目」与「推不出列表顺序」，后者改列播放记录
    it('播第 0 行时没有行但知道是哪张列表，随机顺序时连列表也没有', async () => {
      const first = setup({ at: 0, size: 10 });
      await first.service.ready;
      expect(first.store.get(upEarlierAtom)).toMatchObject({ total: 0, list: { guid: GUID } });
      first.service.dispose();

      const random = setup({ at: 3, size: 10, order: 'random' });
      await random.service.ready;
      expect(random.store.get(upEarlierAtom)).toMatchObject({ total: 0, list: null });
      random.service.dispose();
    });

    it('播列表外的曲目时留着起点及之前的各行，播回列表后照常推进', async () => {
      const { host, store, service } = setup({ at: 3, size: 10 });
      await service.ready;
      host.emit('playback:trackChanged', playedAt(null, '外部'));
      await vi.waitFor(() =>
        expect(store.get(upEarlierAtom)).toMatchObject({ total: 4, refreshing: false }),
      );
      expect(store.get(upNextAtom).total).toBe(6);
      host.emit('playback:trackChanged', playedAt(4, 'r4'));
      await vi.waitFor(() => expect(store.get(upNextAtom).total).toBe(5));
      expect(store.get(upEarlierAtom).total).toBe(4);
      service.dispose();
    });

    it('按句柄重播正在播放的那一行时，它不算在前面', async () => {
      const { host, store, service } = setup({ at: 3, size: 10 });
      await service.ready;
      const replayed = makeTrack({ path: 'file://E:/Music/r3.flac', title: 'r3' });
      host.emit('playback:trackChanged', replayed);
      await vi.waitFor(() => expect(store.get(upNextAtom).refreshing).toBe(false));
      expect(store.get(upEarlierAtom).total).toBe(3);
      service.dispose();
    });
  });
});
