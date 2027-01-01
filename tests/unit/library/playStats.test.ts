import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LibraryTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startLibraryMirror } from '../../../backend/library/libraryMirror.ts';
import { trackPathOf } from '../../../src/host/libraryContract.ts';
import {
  SAVE_EVERY,
  playStatsAtom,
  playcountMissingAtom,
  startPlayStats,
  type PlayStatsBackend,
  type PlayStatsRow,
} from '../../../src/library/playStats.ts';
import { createPlayStatsCache } from '../../../src/library/playStatsCache.ts';
import { LIBRARY_MIRROR_ACTIONS } from '../../../src/server/libraryMirrorProtocol.ts';
import { readLibraryStatsStatus } from '../../../src/server/libraryStatsProtocol.ts';
import type { FakeHost, HostParams } from '../../fixtures/fakeHost.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { trackRow } from '../../fixtures/libraryRows.ts';
import { FakeLibrary } from '../../fixtures/mirrorEnv.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const TRACKS = Array.from({ length: 700 }, (_, at) =>
  trackRow('Album', `t${at}`, { subsong: at === 0 ? 2 : 0 }),
);

function pathsOf(params: HostParams): string[] {
  const paths: unknown = params['paths'];
  return Array.isArray(paths) ? paths.map(String) : [];
}

/** 第 0 首没有播放记录，foo_playcount 的日期答 N/A。 */
function evalAnswer(params: HostParams) {
  const results = pathsOf(params).map((path, at) => ({
    path,
    success: true,
    result: `2024-01-01 00:00:00|${at === 0 ? 'N/A' : '2024-02-02 00:00:00'}||${at}`,
  }));
  return {
    success: true as const,
    pattern: String(params['pattern']),
    total: results.length,
    successCount: results.length,
    errorCount: 0,
    results,
  };
}

function setup(backend?: PlayStatsBackend) {
  const host = installFakeHost();
  const store = createStore();
  const service = startPlayStats(store, host.fb, { backend });
  onTestFinished(() => service.dispose());
  return {
    host,
    service,
    store,
    state: () => store.get(playStatsAtom),
    missing: () => store.get(playcountMissingAtom),
  };
}

/** 宿主按修订号答变化：首次答重建，之后 `edit` 过的曲目才出现在差量里 */
function withChanges(host: FakeHost, tracks: LibraryTrack[]): FakeLibrary {
  const library = new FakeLibrary([...tracks]);
  host.answer('library.getChanges', (params) => library.changes(params));
  return library;
}

/** 真实的镜像后端，存在临时目录里 */
async function cacheBackend() {
  const directory = await mkdtemp(join(tmpdir(), 'theme-play-stats-'));
  const mirror = startLibraryMirror(directory);
  onTestFinished(async () => {
    mirror.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  return {
    port: atom<number | null>(1),
    request: async (path: string, body?: unknown): Promise<unknown> => {
      const action = LIBRARY_MIRROR_ACTIONS.find((item) => `/library/${item}` === path);
      if (!action) throw new Error('未知动作');
      return mirror.request(action, body);
    },
  };
}

function rowOf(track: LibraryTrack, playCount: number): PlayStatsRow {
  return {
    handle: track.handle,
    path: trackPathOf(track),
    success: true,
    added: '',
    lastPlayed: '',
    firstPlayed: '',
    playCount,
  };
}

describe('探 foo_playcount', () => {
  it('已安装组件且所有播放次数为空时仍可用', async () => {
    const { host, service, state, missing } = setup();
    host.answer('config.getComponents', {
      success: true,
      count: 1,
      components: [{ name: '播放统计信息', version: '3.1.10', filename: 'foo_playcount' }],
    });
    await service.probe();
    expect(state().available).toBe(true);
    expect(missing()).toBe(false);
    expect(host.callsTo('config.getComponents')).toEqual([{}]);
    expect(host.callsTo('titleformat.evalBatch')).toEqual([]);
    await service.probe();
    expect(host.callsTo('config.getComponents')).toHaveLength(1);
  });

  it.each([
    { filename: 'foo_playcount.dll' },
    { fileName: 'foo_playcount' },
    { filename: '', fileName: 'foo_playcount.dll' },
    { filename: 'E:\\foobar2000\\components\\FOO_PLAYCOUNT.DLL' },
    { fileName: 'E:/foobar2000/components/foo_playcount' },
  ])('组件模块名兼容路径、别名和大小写：%j', async (module) => {
    const { host, service, state } = setup();
    host.answer('config.getComponents', {
      success: true,
      count: 1,
      components: [{ name: '播放统计信息', version: '3.1.10', ...module }],
    });
    await service.probe();
    expect(state().available).toBe(true);
  });

  it.each(['foo_playcount_extra.dll', 'other_foo_playcount.dll', 'foo_playcount.dll.bak', ''])(
    '相似模块名或显示名称不能当作组件已安装：%s',
    async (filename) => {
      const { host, service, missing } = setup();
      host.answer('config.getComponents', {
        success: true,
        count: 1,
        components: [{ name: 'foo_playcount', version: '3.1.10', filename }],
      });
      await service.probe();
      expect(missing()).toBe(true);
    },
  );

  it('组件清单为空才报告缺失，即使曲目有播放次数字段', async () => {
    const { host, service, state, missing } = setup();
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.probe();
    expect(state().available).toBe(false);
    expect(missing()).toBe(true);
    expect(host.callsTo('titleformat.evalBatch')).toEqual([]);
  });

  it.each(['失败信封', '异常'])('组件清单读取%s时不报告缺失，下次可重试', async (failure) => {
    const { host, service, state, missing } = setup();
    host.answer('config.getComponents', () => {
      if (failure === '异常') throw new Error('读取组件清单失败');
      return hostFailure('OPERATION_FAILED');
    });
    await service.probe();
    expect(state().available).toBeNull();
    expect(state().probeFailed).toBe(true);
    expect(missing()).toBe(false);
    host.answer('config.getComponents', {
      success: true,
      count: 1,
      components: [{ name: '播放统计信息', version: '3.1.10', filename: 'foo_playcount' }],
    });
    await service.probe();
    expect(state().available).toBe(true);
    expect(missing()).toBe(false);
    expect(host.callsTo('config.getComponents')).toHaveLength(2);
    expect(state().probeFailed).toBe(false);
  });

  it('同时探测共用一次读取，释放后晚到的应答不改变状态', async () => {
    const { host, service, state, missing } = setup();
    const held = host.hold('config.getComponents');
    const first = service.probe();
    const second = service.probe();
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    expect(state().available).toBeNull();
    expect(missing()).toBe(false);
    service.dispose();
    held.respond(0);
    await Promise.all([first, second]);
    expect(state().available).toBeNull();
    expect(missing()).toBe(false);
    await service.probe();
    expect(host.callsTo('config.getComponents')).toHaveLength(1);
  });
});

describe('取统计', () => {
  it('一条路径被拒绝时隔离它，发布其他曲目统计，同代次可以重试补齐', async () => {
    const { host, service, state } = setup();
    const denied = TRACKS[1]!.path;
    host.answer('titleformat.evalBatch', (params) =>
      pathsOf(params).includes(denied) ? hostFailure('PERMISSION_DENIED') : evalAnswer(params),
    );
    await service.fetch(TRACKS, 1);
    expect(state()).toMatchObject({ generation: 1, loading: false, readFailed: true });
    expect(state().byHandle?.size).toBe(TRACKS.length - 1);
    expect(state().byHandle?.has(TRACKS[1]!.handle)).toBe(false);
    expect(state().byHandle?.has(TRACKS.at(-1)!.handle)).toBe(true);
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS, 1);
    expect(state().byHandle?.size).toBe(TRACKS.length);
    expect(state().readFailed).toBe(false);
  });

  it('逐行失败或元数据不可用时保留成功行，不把未读到的次数填成零', async () => {
    const { host, service, state } = setup();
    host.answer('titleformat.evalBatch', (params) => {
      const answer = evalAnswer(params);
      return {
        ...answer,
        results: answer.results.map((row, at) =>
          at === 0 ? { ...row, success: false } : { ...row, infoAvailable: at !== 1 },
        ),
      };
    });
    await service.fetch(TRACKS.slice(0, 3), 1);
    expect(state()).toMatchObject({ generation: 1, loading: false, readFailed: true });
    expect([...(state().byHandle?.keys() ?? [])]).toEqual([TRACKS[2]!.handle]);
  });

  it('后续批次异常时保留已读统计，整库拒绝时额外请求有上限', async () => {
    const { host, service, state } = setup();
    host.answer('titleformat.evalBatch', (params) => {
      if (pathsOf(params)[0] !== `${TRACKS[0]!.path}|subsong:2`)
        return hostFailure('OPERATION_FAILED');
      return evalAnswer(params);
    });
    await service.fetch(TRACKS, 1);
    const kept = pathsOf(host.callsTo('titleformat.evalBatch')[0] ?? {}).length;
    expect(kept).toBeLessThan(TRACKS.length);
    expect(state().byHandle?.size).toBe(kept);
    expect(state().readFailed).toBe(true);
    host.answer('titleformat.evalBatch', hostFailure('PERMISSION_DENIED'));
    const before = host.callsTo('titleformat.evalBatch').length;
    await service.fetch(TRACKS, 2);
    expect(host.callsTo('titleformat.evalBatch').length - before).toBeLessThan(160);
    expect(state().generation).toBe(1);
    expect(state().byHandle?.size).toBe(kept);
  });

  it('分批取，每首只取一次，取完才整份换上', async () => {
    const { host, service, state } = setup();
    host.answer('titleformat.evalBatch', (params) => {
      expect(state().byHandle).toBeNull();
      return evalAnswer(params);
    });
    await service.fetch(TRACKS, 1);
    const asked = host.callsTo('titleformat.evalBatch').map(pathsOf);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.flat()).toEqual(TRACKS.map(trackPathOf));
    expect(state()).toMatchObject({ generation: 1, loading: false });
    expect(state().byHandle?.get(TRACKS[0]?.handle ?? '')).toEqual({
      handle: TRACKS[0]?.handle,
      path: `${TRACKS[0]?.path}|subsong:2`,
      success: true,
      added: '2024-01-01 00:00:00',
      lastPlayed: '',
      firstPlayed: '',
      playCount: 0,
    });
    expect(state().byHandle?.get(TRACKS[5]?.handle ?? '')?.playCount).toBe(5);
  });

  it('曲库在网络盘上时，读整库统计不会一直占住宿主主线程', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const { host, service, state } = setup();
    const busy: number[] = [];
    // 宿主逐条访问文件，每条 6 毫秒，期间不处理别的事
    host.answer('titleformat.evalBatch', async (params) => {
      const cost = pathsOf(params).length * 6;
      await new Promise((resolve) => setTimeout(resolve, cost));
      busy.push(cost);
      return evalAnswer(params);
    });
    const began = performance.now();
    const reading = service.fetch(TRACKS, 1);
    await vi.runAllTimersAsync();
    await reading;
    expect(state().byHandle?.size).toBe(TRACKS.length);
    expect(Math.max(...busy)).toBeLessThan(100);
    const total = performance.now() - began;
    expect(busy.reduce((sum, cost) => sum + cost, 0) / total).toBeLessThan(0.6);
  });

  it('同一代取过不再取；新的一代让还在取的旧一代作废；失败的一代下次重取', async () => {
    const { host, service, state } = setup();
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    await service.fetch(TRACKS.slice(0, 3), 1);
    expect(host.callsTo('titleformat.evalBatch')).toHaveLength(1);
    const held = host.hold('titleformat.evalBatch');
    const old = service.fetch(TRACKS.slice(0, 3), 2);
    const next = service.fetch(TRACKS.slice(3, 4), 3);
    await new Promise((resolve) => setTimeout(resolve, 0));
    held.release();
    await Promise.all([old, next]);
    expect(state().generation).toBe(3);
    expect([...(state().byHandle?.keys() ?? [])]).toEqual([TRACKS[3]?.handle]);
    host.answer('titleformat.evalBatch', hostFailure('OPERATION_FAILED'));
    await service.fetch(TRACKS.slice(0, 1), 4);
    expect(state()).toMatchObject({ generation: 3, loading: false, readFailed: true });
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 1), 4);
    expect(state().generation).toBe(4);
    expect(state().readFailed).toBe(false);
  });
});

describe('hook 刷新', () => {
  const hook = (handles: string[]) => ({
    count: handles.length,
    handles,
    truncated: false,
    fromHook: true as const,
    timestamp: 1,
  });

  /** 重取回的新值：added 进位、次数按路径分出 99 与 42。 */
  function refreshedAnswer(params: HostParams) {
    const results = pathsOf(params).map((path) => ({
      path,
      success: true,
      result: `2024-03-03 00:00:00|2024-04-04 00:00:00|2024-01-02 00:00:00|${
        path.includes('\\t1.flac') ? 99 : 42
      }`,
    }));
    return {
      success: true as const,
      pattern: String(params['pattern']),
      total: results.length,
      successCount: results.length,
      errorCount: 0,
      results,
    };
  }

  it('按修订号只补读变化的曲目并合并，其余沿用旧值', async () => {
    const { host, service, state } = setup();
    const library = withChanges(host, TRACKS.slice(0, 3));
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    host.answer('titleformat.evalBatch', refreshedAnswer);
    library.edit([TRACKS[1]!, TRACKS[2]!]);
    host.emit('library:itemsModified', hook([TRACKS[1]!.handle, TRACKS[2]!.handle]));
    await vi.waitFor(() => expect(state().byHandle?.get(TRACKS[1]!.handle)?.playCount).toBe(99));
    expect(host.callsTo('titleformat.evalBatch')).toHaveLength(2);
    expect(pathsOf(host.callsTo('titleformat.evalBatch')[1] ?? {})).toEqual([
      trackPathOf(TRACKS[1]!),
      trackPathOf(TRACKS[2]!),
    ]);
    expect(state().byHandle?.get(TRACKS[2]!.handle)).toMatchObject({
      added: '2024-03-03 00:00:00',
      playCount: 42,
    });
    expect(state().byHandle?.get(TRACKS[0]!.handle)).toMatchObject({
      added: '2024-01-01 00:00:00',
      playCount: 0,
    });
    expect(state()).toMatchObject({ generation: 1, loading: false, readFailed: false });
  });

  it('补读失败的曲目记为没读到，其余沿用旧值；同一代再取时只重读它', async () => {
    const { host, service, state } = setup();
    const library = withChanges(host, TRACKS.slice(0, 3));
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    host.answer('titleformat.evalBatch', hostFailure('OPERATION_FAILED'));
    library.edit([TRACKS[1]!]);
    host.emit('library:itemsModified', hook([TRACKS[1]!.handle]));
    await vi.waitFor(() => expect(state().readFailed).toBe(true));
    expect(state().byHandle?.has(TRACKS[1]!.handle)).toBe(false);
    expect(state().byHandle?.get(TRACKS[2]!.handle)?.playCount).toBe(2);
    host.answer('titleformat.evalBatch', refreshedAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    expect(state().byHandle?.get(TRACKS[1]!.handle)?.playCount).toBe(99);
    expect(pathsOf(host.callsTo('titleformat.evalBatch').at(-1) ?? {})).toEqual([
      trackPathOf(TRACKS[1]!),
    ]);
  });

  it('还没发布过统计时不发请求', async () => {
    const { host } = setup();
    host.answer('titleformat.evalBatch', evalAnswer);
    host.emit('library:itemsModified', hook([TRACKS[1]!.handle]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.callsTo('titleformat.evalBatch')).toEqual([]);
  });

  it('宿主晚到时订阅在就绪后补建', async () => {
    const host = installFakeHost({ available: false });
    const store = createStore();
    const service = startPlayStats(store, host.fb);
    onTestFinished(() => service.dispose());
    const state = () => store.get(playStatsAtom);
    expect(host.listenerCount('library:itemsModified')).toBe(0);
    host.connect();
    await vi.waitFor(() => expect(host.listenerCount('library:itemsModified')).toBeGreaterThan(0));
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    host.answer('titleformat.evalBatch', refreshedAnswer);
    host.emit('library:itemsModified', hook([TRACKS[1]!.handle]));
    await vi.waitFor(() => expect(state().byHandle?.get(TRACKS[1]!.handle)?.playCount).toBe(99));
  });

  it('一轮进行中来了 hook 刷新，这一轮结束后再按修订号补读一次', async () => {
    const { host, service, state } = setup();
    const library = withChanges(host, TRACKS.slice(0, 3));
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    library.edit([TRACKS[0]!]);
    const held = host.hold('titleformat.evalBatch');
    const refetch = service.fetch(TRACKS.slice(0, 3), 2);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    host.answer('titleformat.evalBatch', refreshedAnswer);
    library.edit([TRACKS[1]!]);
    host.emit('library:itemsModified', hook([TRACKS[1]!.handle]));
    held.release();
    await refetch;
    await vi.waitFor(() => expect(state().byHandle?.get(TRACKS[1]!.handle)?.playCount).toBe(99));
    expect(state().generation).toBe(2);
    expect(pathsOf(host.callsTo('titleformat.evalBatch').at(-1) ?? {})).toEqual([
      trackPathOf(TRACKS[1]!),
    ]);
  });

  it('truncated 时同样按修订号补读', async () => {
    const { host, service, state } = setup();
    const library = withChanges(host, TRACKS.slice(0, 3));
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    host.answer('titleformat.evalBatch', refreshedAnswer);
    library.edit([TRACKS[1]!]);
    host.emit('library:itemsModified', {
      count: 6000,
      handles: [],
      truncated: true,
      fromHook: true,
      timestamp: 1,
    });
    await vi.waitFor(() => expect(state().byHandle?.get(TRACKS[1]!.handle)?.playCount).toBe(99));
    expect(pathsOf(host.callsTo('titleformat.evalBatch')[1] ?? {})).toHaveLength(1);
  });

  it('释放后不再发请求', async () => {
    const { host, service } = setup();
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(TRACKS.slice(0, 3), 1);
    service.dispose();
    host.emit('library:itemsModified', hook([TRACKS[1]!.handle]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.callsTo('titleformat.evalBatch')).toHaveLength(1);
  });
});

describe('统计缓存', () => {
  it('UNC 子曲目与范围外的评分照样存取，重启后修订号没变时不问宿主', async () => {
    const backend = await cacheBackend();
    const tracks = [
      trackRow('Album', 'unc', {
        path: 'file://\\\\nas\\music\\album.cue',
        subsong: 2,
      }),
      TRACKS[1]!,
    ];
    const host = installFakeHost();
    const library = withChanges(host, tracks);
    host.answer('titleformat.evalBatch', (params) => {
      const answer = evalAnswer(params);
      return {
        ...answer,
        results: answer.results.map((row, at) => ({
          ...row,
          result: `${row.result}|${at === 0 ? 4 : 80}`,
        })),
      };
    });
    const first = createStore();
    const service = startPlayStats(first, host.fb, { backend });
    await service.fetch(tracks, 1);
    const before = first.get(playStatsAtom).byHandle;
    expect(before?.get(tracks[0]!.handle)?.rating).toBe(4);
    expect(before?.get(tracks[1]!.handle)?.rating).toBeUndefined();
    await vi.waitFor(async () =>
      expect(readLibraryStatsStatus(await backend.request('/library/stats-status'))).toMatchObject({
        ready: true,
        revision: 1,
      }),
    );
    service.dispose();
    library.floor = library.revision;
    host.answer('titleformat.evalBatch', hostFailure('OPERATION_FAILED'));
    const reads = host.callsTo('titleformat.evalBatch').length;
    const second = createStore();
    const restarted = startPlayStats(second, host.fb, { backend });
    onTestFinished(() => restarted.dispose());
    await restarted.fetch(tracks, 1);
    expect(host.callsTo('titleformat.evalBatch')).toHaveLength(reads);
    expect(second.get(playStatsAtom).byHandle).toEqual(before);
  });

  it('hook 补读的统计存进缓存，重启读到新值', async () => {
    const backend = await cacheBackend();
    const { host, service } = setup(backend);
    const tracks = TRACKS.slice(0, 3);
    const library = withChanges(host, tracks);
    host.answer('titleformat.evalBatch', evalAnswer);
    await service.fetch(tracks, 1);
    await vi.waitFor(async () =>
      expect(readLibraryStatsStatus(await backend.request('/library/stats-status'))).toMatchObject({
        ready: true,
        revision: 1,
      }),
    );
    library.edit([tracks[1]!]);
    host.answer('titleformat.evalBatch', (params) => ({
      ...evalAnswer(params),
      results: pathsOf(params).map((path) => ({
        path,
        success: true,
        result: '2024-01-01 00:00:00|2026-11-15 12:00:00||9',
      })),
    }));
    host.emit('library:itemsModified', {
      count: 1,
      handles: [tracks[1]!.handle],
      truncated: false,
      fromHook: true,
      timestamp: 1,
    });
    await vi.waitFor(async () =>
      expect(readLibraryStatsStatus(await backend.request('/library/stats-status'))).toMatchObject({
        revision: 2,
      }),
    );
    service.dispose();
    library.floor = library.revision;
    host.answer('titleformat.evalBatch', hostFailure('OPERATION_FAILED'));
    const store = createStore();
    const restarted = startPlayStats(store, host.fb, { backend });
    onTestFinished(() => restarted.dispose());
    await restarted.fetch(tracks, 1);
    expect(store.get(playStatsAtom).byHandle?.get(tracks[1]!.handle)?.playCount).toBe(9);
  });

  it('库变化打断初读时保留读完的批次，下一轮只补没读到的与变化的曲目', async () => {
    const { host, service, state } = setup();
    const tracks = TRACKS.slice(0, 300);
    const library = withChanges(host, tracks);
    host.answer('titleformat.evalBatch', evalAnswer);
    const held = host.hold('titleformat.evalBatch');
    const first = service.fetch(tracks, 1);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    const read = pathsOf(held.pending[0] ?? {}).length;
    held.respond(0);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    library.edit([tracks[0]!]);
    const second = service.fetch(tracks, 2);
    held.release();
    await Promise.all([first, second]);
    const after = host.callsTo('titleformat.evalBatch').slice(2).flatMap(pathsOf);
    expect(after).toHaveLength(tracks.length - read + 1);
    expect(after).toContain(trackPathOf(tracks[0]!));
    expect(state()).toMatchObject({ generation: 2, readFailed: false });
    expect(state().byHandle?.size).toBe(tracks.length);
  });

  it('整库没读完就退出时，已存下的部分重启后不再读', async () => {
    const backend = await cacheBackend();
    const { host, service } = setup(backend);
    const tracks = Array.from({ length: SAVE_EVERY * 2 + 50 }, (_, at) =>
      trackRow('Album', `long${at}`),
    );
    const library = withChanges(host, tracks);
    const last = trackPathOf(tracks.at(-1)!);
    // 最后一段一直没有应答，这时退出
    host.answer('titleformat.evalBatch', (params) =>
      pathsOf(params).includes(last) ? new Promise(() => {}) : evalAnswer(params),
    );
    void service.fetch(tracks, 1);
    await vi.waitFor(() =>
      expect(
        host.callsTo('titleformat.evalBatch').some((call) => pathsOf(call).includes(last)),
      ).toBe(true),
    );
    service.dispose();
    library.floor = library.revision;
    host.answer('titleformat.evalBatch', evalAnswer);
    const before = host.callsTo('titleformat.evalBatch').length;
    const store = createStore();
    const restarted = startPlayStats(store, host.fb, { backend });
    onTestFinished(() => restarted.dispose());
    await restarted.fetch(tracks, 1);
    const reread = host.callsTo('titleformat.evalBatch').slice(before).flatMap(pathsOf);
    expect(reread).toEqual(tracks.slice(SAVE_EVERY * 2).map(trackPathOf));
    expect(store.get(playStatsAtom).byHandle?.size).toBe(tracks.length);
  });

  it('缓存开关读回之前不读缓存，关着时不写，开了以后下一轮写入', async () => {
    const backend = await cacheBackend();
    const enabled = atom(false);
    let loaded: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      loaded = resolve;
    });
    const { host, service, state, store } = setup({ ...backend, enabled, ready });
    const tracks = TRACKS.slice(0, 2);
    const library = withChanges(host, tracks);
    host.answer('titleformat.evalBatch', evalAnswer);
    const fetching = service.fetch(tracks, 1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.callsTo('library.getChanges')).toEqual([]);
    loaded();
    await fetching;
    expect(state().byHandle?.size).toBe(2);
    expect(readLibraryStatsStatus(await backend.request('/library/stats-status'))?.ready).toBe(
      false,
    );
    store.set(enabled, true);
    library.edit([tracks[0]!]);
    await service.fetch(tracks, 2);
    await vi.waitFor(async () =>
      expect(readLibraryStatsStatus(await backend.request('/library/stats-status'))).toMatchObject({
        ready: true,
        revision: 2,
      }),
    );
  });

  it('旧缓存分页晚到不能抹掉新一轮统计，最新修订号仍能存下', async () => {
    const backend = await cacheBackend();
    const host = installFakeHost();
    const track = TRACKS[1]!;
    const library = withChanges(host, [track]);
    const seed = createPlayStatsCache(createStore(), host.fb, backend);
    const seeded = await seed.read([track], () => true);
    seeded.rows.set(track.handle, rowOf(track, 1));
    await seed.save(seeded, () => true);
    library.edit([track]);
    let release: () => void = () => {};
    let arrived: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    let firstPage = true;
    const cache = createPlayStatsCache(createStore(), host.fb, {
      ...backend,
      request: async (path, body) => {
        const reply = await backend.request(path, body);
        if (path === '/library/stats-page' && firstPage) {
          firstPage = false;
          arrived();
          await held;
        }
        return reply;
      },
    });
    let current = true;
    const oldRead = cache.read([track], () => current);
    await started;
    current = false;
    const next = await cache.read([track], () => true);
    next.rows.set(track.handle, rowOf(track, 9));
    release();
    await oldRead;
    await cache.save(next, () => true);
    expect(readLibraryStatsStatus(await backend.request('/library/stats-status'))).toMatchObject({
      ready: true,
      revision: 2,
    });
  });

  it('释放后权限失败的应答不再拆批', async () => {
    const { host, service } = setup();
    host.answer('titleformat.evalBatch', evalAnswer);
    const held = host.hold('titleformat.evalBatch');
    void service.fetch(TRACKS.slice(0, 3), 1);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    service.dispose();
    held.respond(0, hostFailure('PERMISSION_DENIED'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.callsTo('titleformat.evalBatch')).toHaveLength(1);
  });
});
