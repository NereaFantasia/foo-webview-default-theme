import { atom, createStore } from 'jotai/vanilla';
import { briefNoticeAtom } from '../../../src/kit/briefNotice.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { exclusive, LIBRARY_VIEW_PLAYLIST } from '../../../src/playback/libraryView.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { qualitySwitchAtom, startOnlinePlayback } from '../../../src/playback/onlinePlayback.ts';
import type { MusicQuality } from '../../../src/server/musicObjects.ts';
import { hostFailure, listParam, numberParam, stringParam } from '../../fixtures/hostAnswers.ts';
import { playlistRow } from '../../fixtures/libraryRows.ts';
import { installFakeQueue } from '../../fixtures/fakeQueue.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

/** 第 `id` 首网易云曲目在 `port` 上的占位地址。 */
function url(port: number, id: string, quality: MusicQuality = '320k'): string {
  const address = onlineAddress(port, { platform: 'wy', id }, quality);
  if (!address) throw new Error('ID 放不进地址');
  return address;
}

const local = (name: string) => makeTrack({ path: `file://E:/Music/${name}.flac`, title: name });
const online = (port: number, id: string, quality?: MusicQuality) =>
  makeTrack({ path: url(port, id, quality), title: id });

/** 播放服务的停住：记下每次停在哪、结束时是否已跳回（还没结束时没有 `resumed`）。 */
function fakeHolds() {
  const holds: { position: number; resumed?: boolean }[] = [];
  const playback = {
    holdPosition(position: number) {
      const hold: { position: number; resumed?: boolean } = { position };
      holds.push(hold);
      return (resumed: boolean) => {
        hold.resumed = resumed;
      };
    },
  };
  return { holds, playback };
}

function setup(host: UnitHost, port: number | null = 2) {
  const store = createStore();
  const portAtom = atom<number | null>(port);
  const { holds, playback } = fakeHolds();
  const service = startOnlinePlayback(store, portAtom, playback, host.fb);
  onTestFinished(() => service.dispose());
  return { store, portAtom, service, holds };
}

function stopped(host: UnitHost) {
  host.answer('playback.getState', {
    success: true,
    state: 'stopped',
    canSeek: false,
    canPause: false,
  });
  host.answer('playlist.getAll', { success: true, playlists: [], count: 0 });
  cursor(host, null);
}

/** fb2k 的续播游标：专用列表（序号 4）的第 `row` 行；null 是读不到位置。 */
function cursor(host: UnitHost, row: number | null) {
  host.answer(
    'playback.getCurrentTrackIndex',
    row === null
      ? { success: true, found: false, playlist: null, playlistGuid: null, index: null }
      : {
          success: true,
          found: true,
          playlist: 4,
          playlistGuid: playlistRow(4, LIBRARY_VIEW_PLAYLIST).guid,
          index: row,
        },
  );
}

/**
 * 装一张会变的专用列表，按宿主的规则答读行、删行与插行。内容版本取整份行的内容，测试直接改 `rows` 也算改过；
 * 写入带的版本对不上时答 STALE_TARGET。`afterRead` 在每次读行答完后调用。
 */
function installLibraryView(
  host: UnitHost,
  initial: readonly string[],
  afterRead: () => void = () => {},
) {
  const rows = [...initial];
  const version = () => rows.join('|');
  const stale = (params: Readonly<Record<string, unknown>>) =>
    params['expectedVersion'] !== undefined && stringParam(params, 'expectedVersion') !== version();
  const view = () => playlistRow(4, LIBRARY_VIEW_PLAYLIST, { trackCount: rows.length });
  host.answer('playlist.getAll', () => ({ success: true, playlists: [view()], count: 1 }));
  host.answer('playlist.getTracks', (params) => {
    const count = numberParam(params, 'count') ?? 100;
    const tracks = rows.slice(0, count).map((path, index) => ({ index, path }));
    const page = {
      success: true as const,
      playlist: 4,
      playlistGuid: view().guid,
      start: 0,
      count: tracks.length,
      total: rows.length,
      tracks,
      contentVersion: version(),
    };
    afterRead();
    return page;
  });
  host.answer('playlist.removeTracks', (params) => {
    if (stale(params)) return hostFailure('STALE_TARGET');
    const gone = new Set(listParam(params, 'items'));
    const kept = rows.filter((_, index) => !gone.has(index));
    rows.splice(0, rows.length, ...kept);
    return { success: true, contentVersion: version() };
  });
  host.answer('playlist.insertTracks', (params) => {
    if (stale(params)) return hostFailure('STALE_TARGET');
    const handles = listParam(params, 'handles').map(String);
    const position = numberParam(params, 'position') ?? rows.length;
    const countBefore = rows.length;
    rows.splice(position, 0, ...handles);
    return {
      success: true,
      playlist: 4,
      playlistGuid: view().guid,
      insertIndex: position,
      requestedCount: handles.length,
      addedCount: handles.length,
      invalidCount: 0,
      countBefore,
      totalCount: rows.length,
      contentVersion: version(),
    };
  });
  return rows;
}

function playingOnline(host: UnitHost, path: string, position: number) {
  host.answer('playback.getState', {
    success: true,
    state: 'playing',
    canSeek: true,
    canPause: true,
  });
  host.answer('playback.getCurrentTrack', {
    success: true,
    found: true,
    track: makeTrack({ path }),
  });
  host.answer('playback.getPosition', {
    success: true,
    position,
    duration: 200,
    subsong: 0,
    path,
    hostTime: Date.now(),
  });
}

const STATE = { state: 'playing', position: 0, duration: 200, hostTime: 0 } as const;

describe('后端换端口后改写在线曲目', () => {
  it('队列里旧端口的在线条目按段改到新端口，本地条目与新端口的条目不动，顺序不变', async () => {
    const host = installFakeHost();
    stopped(host);
    const before = [online(1, '1'), local('a'), online(1, '2'), online(1, '3', 'flac')];
    const after = [online(2, '1'), local('a'), online(2, '2'), online(2, '3', 'flac')];
    const queue = installFakeQueue(host, [...before, local('b'), online(2, '4')], after);
    setup(host);
    await vi.waitFor(() =>
      expect(queue.items.map((item) => item.track.path)).toEqual([
        ...after.map((track) => track.path),
        local('b').path,
        url(2, '4'),
      ]),
    );
  });

  it('改写途中换了曲、队首出了队，按新的队列重读，不删错位置', async () => {
    const host = installFakeHost();
    stopped(host);
    const queue = installFakeQueue(host, [local('a'), online(1, '1')], [online(2, '1')]);
    let first = true;
    // 第一次读到的是出队前的队列，应答回来之前队首已经出队。
    host.answer('queue.get', () => {
      const items = queue.items.map((item, queueIndex) => ({
        ...item.track,
        queueIndex,
        playlist: null,
        playlistGuid: null,
        playlistItem: null,
      }));
      if (first) {
        first = false;
        queue.advance();
      }
      return { success: true, items, count: items.length, contentVersion: '1' };
    });
    setup(host);
    await vi.waitFor(() =>
      expect(queue.items.map((item) => item.track.path)).toEqual([url(2, '1')]),
    );
  });

  it('专用列表同样按段改写；列表正忙时稍后再试', async () => {
    const host = installFakeHost();
    stopped(host);
    installFakeQueue(host);
    const rows = installLibraryView(host, [
      url(1, '1'),
      url(1, '2'),
      'file://E:/a.flac',
      url(1, '3'),
    ]);
    const store = createStore();
    let release: (value: boolean) => void = () => {};
    void exclusive(store, () => new Promise<boolean>((resolve) => (release = resolve)));
    const service = startOnlinePlayback(
      store,
      atom<number | null>(2),
      fakeHolds().playback,
      host.fb,
    );
    onTestFinished(() => service.dispose());
    await vi.waitFor(() => expect(host.callsTo('queue.get').length).toBeGreaterThan(0));
    expect(host.callsTo('playlist.getTracks')).toEqual([]);
    release(true);
    await vi.waitFor(
      () => expect(rows).toEqual([url(2, '1'), url(2, '2'), 'file://E:/a.flac', url(2, '3')]),
      { timeout: 3000 },
    );
    expect(host.callsTo('playlist.getTracks')[0]?.['count']).toBe(4);
  });

  it('删旧条目之前端口断开：新地址已经入队，队列不丢条目', async () => {
    const host = installFakeHost();
    stopped(host);
    const queue = installFakeQueue(host, [local('a'), online(1, '1')], [online(2, '1')]);
    const removing = host.hold('queue.remove');
    const { store, portAtom } = setup(host);
    await vi.waitFor(() => expect(removing.pending).toHaveLength(1));
    store.set(portAtom, null);
    removing.release();
    await vi.waitFor(() =>
      expect(queue.items.map((item) => item.track.path)).toEqual([local('a').path, url(2, '1')]),
    );
  });

  it('删旧行之前端口断开：新地址已经插入，专用列表不丢行', async () => {
    const host = installFakeHost();
    stopped(host);
    installFakeQueue(host);
    const rows = installLibraryView(host, ['file://E:/a.flac', url(1, '1')]);
    const removing = host.hold('playlist.removeTracks');
    const { store, portAtom } = setup(host);
    await vi.waitFor(() => expect(removing.pending).toHaveLength(1));
    store.set(portAtom, null);
    removing.release();
    await vi.waitFor(() => expect(rows).toEqual(['file://E:/a.flac', url(2, '1')]));
  });

  it('专用列表在读行与改写之间被改过：这一轮作罢，不按旧行号删掉别的曲目', async () => {
    const host = installFakeHost();
    stopped(host);
    installFakeQueue(host);
    let edited = false;
    // 读行的应答发出之后，用户在 fb2k 里往列表开头加了一首
    const rows = installLibraryView(host, [url(1, '1'), 'file://E:/a.flac'], () => {
      if (edited) return;
      edited = true;
      rows.unshift('file://E:/x.flac');
    });
    setup(host);
    await vi.waitFor(() => expect(host.callsTo('playlist.insertTracks')).toHaveLength(1));
    expect(rows).toEqual(['file://E:/x.flac', url(1, '1'), 'file://E:/a.flac']);
  });

  it('游标所在的那一行先不改，前后的行照改；游标移走后换曲时补改那一行', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, url(1, '2'), 42);
    host.answer('playback.getState', {
      success: true,
      state: 'paused',
      canSeek: true,
      canPause: true,
    });
    cursor(host, 1);
    installFakeQueue(host);
    const rows = installLibraryView(host, [url(1, '1'), url(1, '2'), url(1, '3')]);
    setup(host);
    await vi.waitFor(() => expect(rows).toEqual([url(2, '1'), url(1, '2'), url(2, '3')]));
    expect(host.callsTo('queue.insertNext')).toEqual([]);
    cursor(host, 2);
    host.emit('playback:trackChanged', online(2, '3'));
    await vi.waitFor(() => expect(rows).toEqual([url(2, '1'), url(2, '2'), url(2, '3')]));
  });

  it('正在播按路径入队的条目、读不到游标时整张列表先不改，换曲读到游标后再改', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, url(2, '9'), 10);
    cursor(host, null);
    installFakeQueue(host);
    const rows = installLibraryView(host, [url(1, '1'), url(1, '2')]);
    setup(host);
    await vi.waitFor(() => expect(host.callsTo('playback.getCurrentTrackIndex').length).toBe(1));
    expect(rows).toEqual([url(1, '1'), url(1, '2')]);
    cursor(host, 0);
    host.emit('playback:trackChanged', online(1, '1'));
    await vi.waitFor(() => expect(rows).toEqual([url(1, '1'), url(2, '2')]));
  });

  it('播放中的旧端口在线曲目用新端口从当前位置接着播；暂停时不动', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, url(1, '7'), 42);
    installFakeQueue(host, [], [online(2, '7')]);
    const { holds } = setup(host);
    await vi.waitFor(() => expect(host.callsTo('queue.playNow')).toHaveLength(1));
    expect(host.callsTo('queue.insertNext')[0]).toEqual({
      paths: [url(2, '7')],
      position: 0,
      expectedVersion: '0',
    });
    expect(holds).toEqual([{ position: 42 }]);
    host.emit('playback:stateChanged', { ...STATE, canSeek: true });
    await vi.waitFor(() =>
      expect(host.callsTo('playback.setPosition')).toEqual([{ position: 42 }]),
    );
    await vi.waitFor(() => expect(holds).toEqual([{ position: 42, resumed: true }]));

    const paused = installFakeHost();
    stopped(paused);
    playingOnline(paused, url(1, '7'), 42);
    paused.answer('playback.getState', {
      success: true,
      state: 'paused',
      canSeek: true,
      canPause: true,
    });
    installFakeQueue(paused);
    setup(paused);
    await vi.waitFor(() => expect(paused.callsTo('queue.get').length).toBeGreaterThan(0));
    expect(paused.callsTo('queue.insertNext')).toEqual([]);
  });

  it('端口没变或还不知道端口时什么都不改', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, url(2, '7'), 42);
    const queue = installFakeQueue(host, [online(2, '1')]);
    const { store, portAtom, service } = setup(host, null);
    const addressed = vi.fn();
    void service.addressed.then(addressed);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.callsTo('queue.get')).toEqual([]);
    expect(addressed).not.toHaveBeenCalled();
    store.set(portAtom, 2);
    await vi.waitFor(() => expect(host.callsTo('queue.get').length).toBeGreaterThan(0));
    expect(host.callsTo('queue.insertNext')).toEqual([]);
    expect(queue.items).toHaveLength(1);
    await vi.waitFor(() => expect(addressed).toHaveBeenCalled());
  });
});

describe('换音质', () => {
  const plain = 'http://127.0.0.1:2/music/stream/am/7.m4a?q=flac';
  const headphones = plain + '&mix=binaural';
  const speakers = plain + '&mix=downmix';

  it('后端换端口时保留入队选择的混音和回退档位', async () => {
    const host = installFakeHost();
    stopped(host);
    const old = makeTrack({ path: headphones.replace(':2/', ':1/') });
    const queue = installFakeQueue(host, [old], [makeTrack({ path: headphones })]);
    const { service } = setup(host);
    await service.addressed;
    expect(queue.items.map((item) => item.track.path)).toEqual([headphones]);
  });

  it('普通歌曲换成双耳时保留均衡，后端换端口也沿用原来的选择', async () => {
    const host = installFakeHost();
    stopped(host);
    const from = plain + '&rg=1';
    const to = headphones + '&rg=1';
    const later = speakers + '&rg=1';
    playingOnline(host, from, 15);
    const queue = installFakeQueue(
      host,
      [makeTrack({ path: later.replace(':2/', ':1/') })],
      [makeTrack({ path: to }), makeTrack({ path: later })],
    );
    const { service, holds } = setup(host);
    await service.addressed;
    expect(queue.items.map((item) => item.track.path)).toEqual([later]);
    const off = host.fb.on('playback:trackChanged', (track) => {
      if (track.path === to)
        queueMicrotask(() => host.emit('playback:stateChanged', { ...STATE, canSeek: true }));
    });
    onTestFinished(off);
    expect(await service.switchQuality('flac', from, 'binaural')).toBe(true);
    expect(holds).toEqual([{ position: 15, resumed: true }]);
  });

  it('从暂停状态切换混音时保留进度和暂停，连点不再次换曲', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, headphones, 47);
    host.answer('playback.getState', {
      success: true,
      state: 'paused',
      canSeek: true,
      canPause: true,
    });
    let paused = false;
    host.answer('playback.pause', () => {
      paused = true;
      return { success: true };
    });
    installFakeQueue(host, [], [makeTrack({ path: speakers })]);
    const { service, store, holds } = setup(host);
    await service.addressed;
    const switched = service.switchQuality('flac', headphones, 'downmix');
    expect(await service.switchQuality('flac', headphones, 'stereo')).toBe(false);
    await vi.waitFor(() => expect(host.callsTo('queue.playNow').length).toBeGreaterThan(0));
    expect(store.get(qualitySwitchAtom)?.mix).toBe('downmix');
    // 新轨暂不能定位也必须先暂停，不能等能跳回原进度后才暂停
    await vi.waitFor(() => expect(paused).toBe(true));
    host.emit('playback:stateChanged', { ...STATE, state: 'paused', canSeek: true });
    expect(await switched).toBe(true);
    expect(paused).toBe(true);
    expect(holds).toEqual([{ position: 47, resumed: true }]);
    expect(store.get(qualitySwitchAtom)).toBeNull();
  });

  it('目标混音已经排在其他歌曲后时，切换被拒不把它挪到队首', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, plain, 15);
    const keep = local('保留');
    const queued = makeTrack({ path: headphones });
    const queue = installFakeQueue(host, [keep, queued]);
    const { store, service } = setup(host);
    await service.addressed;
    host.answer('queue.playNow', hostFailure('OPERATION_FAILED'));
    expect(await service.switchQuality('flac', plain, 'binaural')).toBe(false);
    expect(queue.items.map((item) => item.track.path)).toEqual([keep.path, headphones]);
    expect(store.get(briefNoticeAtom)?.text).toBe('online.mix.switchFailed');
  });

  it('从队列中间切到已有混音时只取走它，原顺序和起播位置不变', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, plain, 15);
    const keep = local('保留');
    const last = local('最后');
    const queue = installFakeQueue(host, [keep, makeTrack({ path: speakers }), last]);
    const { service, holds } = setup(host);
    await service.addressed;
    const off = host.fb.on('playback:trackChanged', (track) => {
      if (track.path === speakers)
        queueMicrotask(() => host.emit('playback:stateChanged', { ...STATE, canSeek: true }));
    });
    onTestFinished(off);
    expect(await service.switchQuality('flac', plain, 'downmix')).toBe(true);
    expect(queue.items.map((item) => item.track.path)).toEqual([keep.path, last.path]);
    expect(holds).toEqual([{ position: 15, resumed: true }]);
  });

  it('换轨插入途中停止，不重新起播也不在队首留下临时曲目', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, plain, 15);
    const keep = local('保留');
    const queue = installFakeQueue(host, [keep], [makeTrack({ path: headphones })]);
    const { store, service } = setup(host);
    await service.addressed;
    const held = host.hold('queue.insertNext');
    const changed: string[] = [];
    const off = host.fb.on('playback:trackChanged', (track) => {
      changed.push(track.path);
      queueMicrotask(() => host.emit('playback:stateChanged', { ...STATE, canSeek: true }));
    });
    onTestFinished(off);
    const switching = service.switchQuality('flac', plain, 'binaural');
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    host.emit('playback:stopped', { reason: 'user' });
    held.release();
    expect(await switching).toBe(false);
    expect(changed).toEqual([]);
    expect(queue.items.map((item) => item.track.path)).toEqual([keep.path]);
    expect(store.get(briefNoticeAtom)).toBeNull();
  });

  it('正常换曲通知不会取消切换，定位被拒时提示原状态未能恢复', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, headphones, 19);
    installFakeQueue(host, [], [makeTrack({ path: plain })]);
    host.answer('playback.setPosition', hostFailure('OPERATION_FAILED'));
    const { holds, store, service } = setup(host);
    await service.addressed;
    const held = host.hold('queue.insertNext');
    const switching = service.switchQuality('flac', headphones, 'stereo');
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    host.emit('playback:stopped', { reason: 'starting_another' });
    held.release();
    await vi.waitFor(() => expect(host.callsTo('queue.playNow').length).toBeGreaterThan(0));
    host.emit('playback:stateChanged', { ...STATE, canSeek: true });
    expect(await switching).toBe(false);
    expect(holds).toEqual([{ position: 19, resumed: false }]);
    expect(store.get(briefNoticeAtom)?.text).toBe('online.mix.restoreFailed');
  });

  it('换端口读进度时已经切歌，重连不重新播放原来的混音', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, headphones.replace(':2/', ':1/'), 23);
    const held = host.hold('playback.getPosition');
    const fresh = makeTrack({ path: headphones });
    const next = local('另一首');
    const queue = installFakeQueue(host, [], [fresh]);
    const off = host.fb.on('playback:trackChanged', (track) => {
      if (track.path === fresh.path)
        queueMicrotask(() => host.emit('playback:stateChanged', { ...STATE, canSeek: true }));
    });
    onTestFinished(off);
    const { service, holds } = setup(host);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    playingOnline(host, next.path, 0);
    host.emit('playback:trackChanged', next);
    held.release();
    await service.addressed;
    expect(queue.items).toEqual([]);
    expect(holds).toEqual([]);
  });

  it('菜单的原曲已经换掉或是 MV 时，不把混音套到新曲目', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, speakers, 10);
    const queue = installFakeQueue(host);
    const { service } = setup(host);
    await service.addressed;
    expect(await service.switchQuality('flac', headphones, 'downmix')).toBe(false);
    const video = plain.replace('/7.', '/mv_7.');
    playingOnline(host, video, 3);
    expect(await service.switchQuality('320k', video, 'binaural')).toBe(false);
    expect(queue.items).toEqual([]);
  });

  it('当前在线曲目换成另一档：插到队首立即播放，能 seek 后跳回原位置；换的途中记着这一次', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, url(2, '7'), 30);
    installFakeQueue(host, [], [online(2, '7', 'flac')]);
    const { service, store, holds } = setup(host);
    await vi.waitFor(() => expect(host.callsTo('queue.get').length).toBeGreaterThan(0));
    const switching = service.switchQuality('flac');
    await vi.waitFor(() => expect(host.callsTo('queue.playNow')).toHaveLength(1));
    expect(store.get(qualitySwitchAtom)).toEqual({ from: url(2, '7'), quality: 'flac' });
    expect(host.callsTo('queue.insertNext').at(-1)).toEqual({
      paths: [url(2, '7', 'flac')],
      position: 0,
      expectedVersion: '0',
    });
    host.emit('playback:stateChanged', { ...STATE, canSeek: true });
    expect(await switching).toBe(true);
    expect(host.callsTo('playback.setPosition')).toEqual([{ position: 30 }]);
    expect(holds).toEqual([{ position: 30, resumed: true }]);
    expect(store.get(qualitySwitchAtom)).toBeNull();
  });

  it('fb2k 换到了别的曲目：答 false，停住立即结束、不算跳回', async () => {
    const host = installFakeHost();
    stopped(host);
    playingOnline(host, url(2, '7'), 30);
    installFakeQueue(host, [], [online(2, '7', 'flac')]);
    const { service, holds } = setup(host);
    await vi.waitFor(() => expect(host.callsTo('queue.get').length).toBeGreaterThan(0));
    const switching = service.switchQuality('flac');
    await vi.waitFor(() => expect(host.callsTo('queue.playNow')).toHaveLength(1));
    host.emit('playback:trackChanged', online(2, '8'));
    expect(await switching).toBe(false);
    expect(holds).toEqual([{ position: 30, resumed: false }]);
    expect(host.callsTo('playback.setPosition')).toEqual([]);
  });

  it('不是在线曲目、已经是这一档或没连上后端时答 false', async () => {
    const host = installFakeHost();
    stopped(host);
    installFakeQueue(host);
    host.answer('playback.getCurrentTrack', { success: true, found: true, track: local('a') });
    const { service, store, portAtom } = setup(host);
    expect(await service.switchQuality('flac')).toBe(false);
    playingOnline(host, url(2, '7', 'flac'), 30);
    expect(await service.switchQuality('flac')).toBe(false);
    store.set(portAtom, null);
    expect(await service.switchQuality('128k')).toBe(false);
    expect(host.callsTo('queue.playNow')).toEqual([]);
  });
});
