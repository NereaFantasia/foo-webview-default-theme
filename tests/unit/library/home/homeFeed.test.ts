import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { startAlbums } from '../../../../src/library/albums.ts';
import { libraryTracksAtom, startLibraryTracks } from '../../../../src/library/libraryTracks.ts';
import { startHomeFeed } from '../../../../src/library/home/homeFeed.ts';
import { startPlayStats } from '../../../../src/library/playStats.ts';
import { LIBRARY_COALESCE_MS } from '../../../../src/host/libraryContract.ts';
import { albumsAnswer } from '../../../fixtures/albumLibrary.ts';
import type { HostParams } from '../../../fixtures/fakeHost.ts';
import { hostFailure, listParam } from '../../../fixtures/hostAnswers.ts';
import { albumRow, albumTrackRow } from '../../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';
import { wholeLibrary } from '../../../fixtures/wholeLibrary.ts';

afterEach(() => vi.useRealTimers());

/** 添加时间、最近播放、首次播放、次数、评分，按求值串的五段拼 */
const PLAYED = '2025-01-01 00:00:00|2026-09-01 00:00:00||1|';

/** 逐首答求值结果；答 null 的那首这一行失败 */
function evalAnswer(row: (path: string, at: number) => string | null) {
  return (params: HostParams) => {
    const results = listParam(params, 'paths').map((value, at) => {
      const path = String(value);
      const result = row(path, at);
      return result === null
        ? { path, success: false, error: 'Failed to open file' }
        : { path, success: true, result };
    });
    return {
      success: true as const,
      pattern: String(params['pattern']),
      total: results.length,
      successCount: results.filter((result) => result.success).length,
      errorCount: results.filter((result) => !result.success).length,
      results,
    };
  };
}

function setup(available = true, count = 2) {
  const host = installFakeHost();
  const album = albumRow('A', 'Artist');
  const rows = Array.from({ length: count }, (_, index) =>
    albumTrackRow('A', 'Artist', String(index)),
  );
  host.answer('library.getAlbums', albumsAnswer([album]));
  host.answer('library.search', wholeLibrary(rows));
  host.answer('config.getComponents', {
    success: true,
    count: available ? 1 : 0,
    components: available
      ? [{ name: 'Playback Statistics', version: '3', filename: 'foo_playcount.dll' }]
      : [],
  });
  host.answer(
    'titleformat.evalBatch',
    evalAnswer(() => PLAYED),
  );
  const store = createStore();
  const catalog = startAlbums(store, host.fb);
  const tracks = startLibraryTracks(store, () => 0, host.fb);
  const stats = startPlayStats(store, host.fb);
  const service = startHomeFeed(store, tracks, stats, host.fb);
  onTestFinished(() => {
    service.dispose();
    stats.dispose();
    tracks.dispose();
    catalog.dispose();
  });
  return { host, service, stats, rows, album, store, state: () => store.get(service.state) };
}

describe('首页统计服务', () => {
  it('统计按专辑汇总；页面再取同一代时共用这一份，不再问宿主', async () => {
    const { host, service, stats, store, state, album } = setup(true, 3);
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(state().statistics.recent.map((item) => item.album)).toEqual([album]);
    expect(state().statistics.added).toEqual([album]);
    expect(state().statistics.mostPlayed.plays).toBe(3);
    const reads = host.callsTo('titleformat.evalBatch').length;
    const library = store.get(libraryTracksAtom);
    await stats.fetch([...library.byHandle.values()], library.generation);
    expect(host.callsTo('titleformat.evalBatch')).toHaveLength(reads);
  });

  it('单曲失败仍发布成功统计，失败曲目不当成从未播放', async () => {
    const { host, service, state, album } = setup();
    host.answer(
      'titleformat.evalBatch',
      evalAnswer((_, at) => (at === 0 ? null : PLAYED)),
    );
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(state()).toMatchObject({
      unreadCount: 1,
      statistics: { recent: [{ album }], unplayed: 0 },
    });
  });

  it('全部读取失败时显示失败，刷新成功后清除未读计数', async () => {
    const { host, service, state, album } = setup();
    host.answer('titleformat.evalBatch', hostFailure('OPERATION_FAILED'));
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('failed'));
    expect(state()).toMatchObject({ failure: 'statistics', unreadCount: 2 });
    host.answer(
      'titleformat.evalBatch',
      evalAnswer(() => PLAYED),
    );
    await service.refresh();
    expect(state()).toMatchObject({
      status: 'ready',
      unreadCount: 0,
      statistics: { recent: [{ album }] },
    });
  });

  it('组件清单读取失败时记为组件失败，刷新恢复后清除失败阶段', async () => {
    const { host, service, state } = setup();
    host.answer('config.getComponents', hostFailure('OPERATION_FAILED'));
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('failed'));
    expect(state().failure).toBe('components');
    host.answer('config.getComponents', {
      success: true,
      count: 1,
      components: [{ filename: 'foo_playcount', name: '', version: '3.1.9' }],
    });
    await service.refresh();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(state().failure).toBeNull();
  });

  it('缺少组件不请求统计也不伪装从未播放', async () => {
    const { host, service, state } = setup(false);
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(state()).toMatchObject({ available: false, statistics: { recent: [], unplayed: 0 } });
    expect(host.callsTo('titleformat.evalBatch')).toEqual([]);
  });

  it('hook 刷新补读的统计换上后首页马上重算，不等合并窗口', async () => {
    const { host, service, state, rows } = setup();
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    expect(state().statistics.mostPlayed.plays).toBe(2);
    vi.useFakeTimers();
    host.answer(
      'titleformat.evalBatch',
      evalAnswer(() => '2025-01-01 00:00:00|2026-09-02 00:00:00||5|'),
    );
    host.emit('library:itemsModified', {
      count: 1,
      handles: [rows[0]!.handle],
      truncated: false,
      fromHook: true,
      timestamp: 1,
    });
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS / 2);
    expect(state().statistics.mostPlayed.plays).toBe(10);
  });

  it('换曲而曲目、专辑与统计都没变时不重算；过了零点换曲才重算', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T23:30:00') });
    const { host, service, state, rows } = setup();
    service.activate();
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS);
    expect(state().status).toBe('ready');
    const previous = state().statistics;
    host.emit('playback:trackChanged', rows[0]!);
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS * 2);
    expect(state().statistics).toBe(previous);
    vi.setSystemTime(new Date('2026-12-27T00:10:00'));
    host.emit('playback:trackChanged', rows[0]!);
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS * 2);
    expect(state().status).toBe('ready');
    expect(state().statistics).not.toBe(previous);
  });

  it('首次探测途中库事件不丢失初读', async () => {
    vi.useFakeTimers();
    const { host, service, state, album } = setup();
    const probe = host.hold('config.getComponents');
    service.activate();
    await vi.advanceTimersByTimeAsync(0);
    host.emit('library:itemsAdded', { count: 1, handles: [], truncated: false, timestamp: 1 });
    probe.respond(0);
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS * 2);
    expect(state().status).toBe('ready');
    expect(state().statistics.recent.map((item) => item.album)).toEqual([album]);
  });

  it('首页被看着时变化后算好的统计留到不看时才换上，换的时候不出载入中', async () => {
    const { host, service, state } = setup();
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    const previous = state().statistics;
    vi.useFakeTimers();
    const release = service.hold();
    host.emit('library:itemsRemoved', { count: 1, handles: [], truncated: false, timestamp: 1 });
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS * 5);
    expect(state()).toMatchObject({ status: 'ready', statistics: previous });
    release();
    expect(state().status).toBe('ready');
    expect(state().statistics).not.toBe(previous);
  });

  it('库变化后统计读取失败时留旧数据', async () => {
    const { host, service, state, album } = setup();
    service.activate();
    await vi.waitFor(() => expect(state().status).toBe('ready'));
    vi.useFakeTimers();
    host.answer('titleformat.evalBatch', hostFailure('OPERATION_FAILED'));
    host.emit('library:itemsAdded', { count: 1, handles: [], truncated: false, timestamp: 1 });
    await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS * 3);
    expect(state().status).toBe('failed');
    expect(state().statistics.recent.map((item) => item.album)).toEqual([album]);
  });

  it('释放后不收应答、不留监听', async () => {
    const { host, service, state } = setup();
    const held = host.hold('titleformat.evalBatch');
    service.activate();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    service.dispose();
    const previous = state();
    held.respond(0);
    await Promise.resolve();
    expect(state()).toBe(previous);
    expect(host.listenerCount('playback:trackChanged')).toBe(0);
  });
});
