import { atom, createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { briefNoticeAtom } from '../../../../src/kit/briefNotice.ts';
import { startMusicStatus } from '../../../../src/playback/musicStatus.ts';
import type {
  MusicPlatform,
  MusicQuality,
  MusicTrack,
} from '../../../../src/server/musicObjects.ts';
import type { MusicStatusSource } from '../../../../src/server/musicProtocol.ts';
import { canDownloadAtom } from '../../../../src/track/download/prefs.ts';
import {
  downloadedPathsAtom,
  startDownloadService,
} from '../../../../src/track/download/service.ts';
import { installDownloadHost } from '../../../fixtures/downloadHost.ts';
import { musicStatusSources } from '../../../fixtures/music.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** 替身把每一首都写到这里 */
const SAVED = 'E:\\Music\\下载\\周杰伦\\晴天.flac';

const tracks = (count: number, platform: MusicPlatform = 'wy'): MusicTrack[] =>
  Array.from({ length: count }, (_, index) => ({
    ref: { platform, id: String(index) },
    title: '晴天',
    subtitle: null,
    artists: [{ ref: null, name: '周杰伦' }],
    album: null,
    durationMs: 269_000,
    artwork: null,
    qualities: ['flac'],
    access: null,
  }));

/** `folder` 是选文件夹对话框的结果；null 表示取消 */
function setup(defaultRoot: string | null = 'E:\\Music\\下载', folder: string | null = null) {
  const env = installDownloadHost();
  /** 媒体库里各文件的来源标记 */
  const marks: string[] = [];
  env.host.answer('library.getFieldValues', () => ({
    success: true,
    values: marks.map((name) => ({ name, trackCount: 1 })),
    total: marks.length,
    field: 'ONLINE_SOURCE',
  }));
  env.host.answer('dialog.openFolder', () => ({
    success: true,
    canceled: folder === null,
    folderPath: folder ?? '',
  }));
  const store = createStore();
  const roots = atom<readonly string[]>(['E:\\Music']);
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const musicStatus = startMusicStatus(
    store,
    { status: () => new Promise(() => {}) },
    null,
    async () => {},
    storage,
  );
  const setSources = (sources: readonly MusicStatusSource[]) =>
    musicStatus.apply({
      platforms: sources.map((source) => source.platform),
      sources,
      ncm: 'loaded',
      lx: 'unconfigured',
      lxServer: null,
      lxHosted: false,
      unblock: false,
    });
  setSources(musicStatusSources(['wy']));
  /** 平台给的文件 */
  const staged = {
    path: 'C:\\profile\\tmp\\a1.flac',
    extension: 'flac',
    bytes: 1000,
    quality: 'flac' as MusicQuality,
  };
  const service = startDownloadService(store, {
    stage: async (_track, _quality, _signal, _progress, above) =>
      above === staged.quality ? 'not-better' : { ...staged },
    album: async () => null,
    cover: async () => null,
    space: async () => ({ target: { total: 9000, free: 5000 }, temp: null }),
    online: () => true,
    host: env.host.fb,
    storage,
    ready: Promise.resolve(),
    defaultRoot: atom(defaultRoot),
    quality: atom<MusicQuality>('flac'),
    dialog: env.host.fb.dialog,
    library: env.host.fb.library,
    libraryRoots: roots,
    events: env.host.fb,
    openSettings: () => {},
  });
  onTestFinished(() => {
    service.dispose();
    musicStatus.dispose();
  });
  // 宿主替身只求得出这两种写法的值
  service.setPrefs({ enabled: true, folder: '%album artist%', file: '%title%' });
  /** 库里换成这几个文件，值是来源标记；通知库变了并等页面重读 */
  const library = async (files: Readonly<Record<string, string>>) => {
    const paths = Object.keys(files);
    env.host.answer('library.search', ({ query }) => {
      const mine = query === 'online_source PRESENT';
      const rows = mine
        ? paths.map((path) => ({
            path,
            absolutePath: path,
            subsong: 0,
            fileSize: 300,
            codec: 'FLAC',
            sampleRate: 44_100,
            bitrate: 900,
          }))
        : [{ fileSize: 700 }, { fileSize: -1 }];
      return { success: true, tracks: rows, total: rows.length } as never;
    });
    env.host.answer('titleformat.evalBatch', (params) => {
      const results = (params['paths'] as string[]).map((path) => ({
        path,
        success: true,
        infoAvailable: true,
        result: `${files[path]}|lossless|16|`,
      }));
      return { success: true, pattern: '', total: 0, successCount: 0, errorCount: 0, results };
    });
    env.host.answer('library.getStats', { success: true, totalSize: 5000 } as never);
    env.host.emit('library:itemsAdded', { count: 1 } as never);
    await vi.advanceTimersByTimeAsync(1000);
  };
  /** 磁盘上只有这几个文件 */
  const disk = (paths: readonly string[]) =>
    env.host.answer('file.exists', (params) => {
      const exists = paths.includes(String(params['path']));
      return { success: true, exists, isFile: exists, isDirectory: false };
    });
  return {
    ...env,
    marks,
    library,
    disk,
    staged,
    service,
    upgradeState: () => store.get(service.upgradeState)(store.get(service.state).items[0]!),
    setSources,
    count: () => store.get(service.state).items.length,
    request: () => store.get(service.request),
    notice: () => store.get(service.notice),
    root: () => store.get(service.root),
    usage: () => store.get(service.usage),
    missing: () => [...store.get(service.missing)],
    saved: () => Object.fromEntries(store.get(downloadedPathsAtom)),
    brief: () => store.get(briefNoticeAtom)?.text,
    records: () => store.get(service.state).items,
    roots: (paths: readonly string[]) => store.set(roots, paths),
    allows: (track: MusicTrack) => store.get(canDownloadAtom)(track.ref),
    run: () => vi.advanceTimersByTimeAsync(120_000),
  };
}

describe('下载服务', () => {
  it('超过 50 首先确认，确认后加入；一轮下完只报一次', async () => {
    const env = setup();
    await env.service.download(tracks(51));
    expect(env.count()).toBe(0);
    expect(env.request()).toMatchObject({ skipped: 0 });
    await env.service.confirm();
    await env.run();
    expect(env.request()).toBeNull();
    expect(env.notice()).toEqual({ kind: 'ended', done: 51, failed: 0, kept: 0, single: null });
  });

  it('媒体库里已有的跳过，全都有时只出通知', async () => {
    const env = setup();
    env.marks.push('wy:0');
    await env.service.download(tracks(2));
    expect(env.count()).toBe(1);
    env.marks.push('wy:1');
    await env.run();
    await env.service.download(tracks(2));
    expect(env.notice()).toEqual({ kind: 'held', count: 2 });
  });

  it('下载过、文件还在的跳过；文件删掉后可以再下', async () => {
    const env = setup();
    await env.service.download(tracks(1));
    await env.run();
    const exists = (found: boolean) =>
      env.host.answer('file.exists', () => ({
        success: true,
        exists: found,
        isFile: found,
        isDirectory: false,
      }));
    exists(true);
    await env.service.download(tracks(1));
    expect(env.notice()).toEqual({ kind: 'held', count: 1 });
    exists(false);
    await env.service.download(tracks(1));
    await env.run();
    expect(env.notice()).toEqual({ kind: 'ended', done: 1, failed: 0, kept: 0, single: null });
  });

  it('缺省不提供下载命令，打开后只对声明下载能力的平台提供，且排除 MV', async () => {
    const env = setup();
    const [wy] = tracks(1, 'wy');
    const [am] = tracks(1, 'am');
    const amMv: MusicTrack = { ...am!, ref: { platform: 'am', id: 'mv_1' } };
    expect(env.allows(wy!)).toBe(true);
    expect(env.allows(am!)).toBe(false);
    const [wySource, lxSource] = musicStatusSources(['wy', 'kw']);
    env.setSources([
      wySource!,
      {
        ...lxSource!,
        platform: 'am',
        module: 'apple',
        capabilities: { ...lxSource!.capabilities, download: true },
      },
    ]);
    expect(env.allows(am!)).toBe(true);
    expect(env.allows(amMv)).toBe(false);
    await env.service.download([am!, amMv]);
    expect(env.count()).toBe(1);
    env.service.setPrefs({ enabled: false });
    expect(env.allows(wy!)).toBe(false);
    expect(env.allows(am!)).toBe(false);
  });

  it('磁盘占用只算下载位置所在的磁盘：媒体库里下载来的、文件还在的记录与媒体库其他曲目', async () => {
    const env = setup();
    await env.service.download(tracks(1));
    await env.run();
    const usage = async () => {
      await env.service.refresh();
      return env.usage();
    };
    const volume = { total: 9000, free: 5000 };

    env.disk([SAVED]);
    await env.library({ 'E:\\别处\\a.flac': 'wy:8', 'D:\\别处\\b.flac': 'wy:9' });
    expect(await usage()).toMatchObject({ count: 2, bytes: 1300, library: 4700, volume });
    env.disk([]);
    expect(await usage()).toMatchObject({ count: 1, bytes: 300, library: 4700, volume });
    await env.library({ [SAVED.toLowerCase()]: 'wy:0' });
    expect(await usage()).toMatchObject({ count: 1, bytes: 300, library: 4700, volume });
    // 媒体库分在几个磁盘上时，只算下载位置所在的那个
    env.roots(['E:\\Music', 'D:\\Music']);
    expect(await usage()).toMatchObject({ count: 1, bytes: 300, library: 400, volume });
  });

  it('文件不见了的记录标出来；媒体库还没去掉它时，打开页面的核对也认得出', async () => {
    const env = setup();
    await env.service.download(tracks(2));
    await env.run();
    env.disk([]);
    await env.library({ [SAVED]: 'wy:0' });
    await env.service.refresh(true);
    expect(env.missing()).toEqual(['wy:0', 'wy:1']);
    env.disk([SAVED]);
    await env.service.refresh();
    expect(env.missing()).toEqual([]);
    // 平时以媒体库为准，不逐个核对
    env.disk([]);
    await env.service.refresh();
    expect(env.missing()).toEqual([]);
    await env.library({});
    await env.service.refresh();
    expect(env.missing()).toEqual(['wy:0', 'wy:1']);

    env.service.retry(['wy:0']);
    await env.run();
    expect(env.missing()).toEqual(['wy:1']);
    env.service.remove(env.missing());
    expect(env.records().map(({ id }) => id)).toEqual(['wy:0']);
  });

  it('已下载的曲目：媒体库里带来源标记的文件，加上还没收进媒体库的记录；关掉下载后为空', async () => {
    const env = setup();
    await env.library({ 'E:\\别处\\a.flac': 'wy:8' });
    expect(env.saved()).toEqual({ 'wy:8': 'E:\\别处\\a.flac' });
    await env.service.download(tracks(1));
    expect(env.saved()).not.toHaveProperty('wy:0');
    await env.run();
    expect(env.saved()).toEqual({ 'wy:8': 'E:\\别处\\a.flac', 'wy:0': SAVED });
    // 升级音质期间原来的文件还在
    env.service.upgrade(['wy:0']);
    expect(env.saved()).toHaveProperty('wy:0', SAVED);
    env.service.setPrefs({ enabled: false });
    expect(env.saved()).toEqual({});
  });

  it('文件删除后，媒体库一更新就不再算已下载，不必打开下载页', async () => {
    const env = setup();
    await env.service.download(tracks(1));
    await env.run();
    env.disk([SAVED]);
    await env.library({ [SAVED]: 'wy:0' });
    expect(env.saved()).toEqual({ 'wy:0': SAVED });
    env.disk([]);
    await env.library({});
    expect(env.saved()).toEqual({});
  });

  it('打开所在文件夹：文件还在就在资源管理器里选中，不在时出通知并去掉已下载', async () => {
    const env = setup();
    env.host.answer('shell.showInExplorer', { success: true });
    await env.service.download(tracks(1));
    await env.run();
    env.disk([SAVED]);
    await env.service.reveal(SAVED);
    expect(env.host.callsTo('shell.showInExplorer')).toMatchObject([{ path: SAVED }]);
    expect(env.brief()).toBeUndefined();
    env.disk([]);
    await env.service.reveal(SAVED);
    expect(env.host.callsTo('shell.showInExplorer')).toHaveLength(1);
    expect(env.brief()).toBe('download.missingFile');
    expect(env.saved()).toEqual({});
  });

  it('升级音质：低于设置的下载音质才能升级，已是平台最高档的没有这一项', async () => {
    const env = setup();
    env.staged.quality = '320k';
    await env.service.download(tracks(1));
    expect(env.upgradeState()).toBeNull();
    await env.run();
    expect(env.upgradeState()).toBe('available');
    env.service.setPrefs({ quality: '320k' });
    expect(env.upgradeState()).toBe('reached');
    env.setSources([]);
    expect(env.upgradeState()).toBeNull();
    env.setSources(musicStatusSources(['wy']));
    // 记录写的是 320k，以文件的实际规格为准
    env.disk([SAVED]);
    await env.library({ [SAVED]: 'wy:0' });
    expect(env.upgradeState()).toBeNull();
  });

  it('平台没有更高的音质时只通知保留了几首，取消升级不通知', async () => {
    const env = setup();
    env.staged.quality = '320k';
    await env.service.download(tracks(2));
    await env.run();
    env.disk([SAVED]);
    env.service.dismissNotice();
    env.service.upgrade(['wy:0', 'wy:1']);
    env.service.remove(['wy:0', 'wy:1']);
    await env.run();
    expect(env.notice()).toBeNull();
    env.service.upgrade(['wy:0', 'wy:1']);
    await env.run();
    expect(env.notice()).toEqual({ kind: 'ended', done: 0, failed: 0, kept: 2, single: null });
    env.service.dismissNotice();
    env.staged.quality = 'flac';
    env.service.upgrade(['wy:0']);
    await env.run();
    expect(env.notice()).toEqual({ kind: 'ended', done: 1, failed: 0, kept: 0, single: null });
  });

  it('文件移到媒体库里的别处时，记录改用新的路径，不算不见了', async () => {
    const env = setup();
    await env.service.download(tracks(1));
    await env.run();
    const moved = 'E:\\Music\\整理好\\晴天.flac';
    env.disk([moved]);
    await env.library({ [moved]: 'wy:0' });
    await env.service.refresh(true);
    expect(env.missing()).toEqual([]);
    expect(env.records()).toMatchObject([{ path: moved, status: 'done' }]);
  });

  it('查不到文件时不当作不见了', async () => {
    const env = setup();
    await env.service.download(tracks(1));
    await env.run();
    env.host.answer('file.exists', {
      success: false,
      error: '',
      code: 'OPERATION_FAILED',
    } as never);
    await env.service.refresh(true);
    expect(env.missing()).toEqual([]);
  });

  it('移入回收站：移走的连记录一起去掉，移不走的留着并出通知', async () => {
    const env = setup();
    await env.service.download(tracks(1));
    await env.run();
    env.disk([SAVED]);
    env.trash('failed');
    await env.service.trash(['wy:0']);
    expect(env.records()).toMatchObject([{ path: SAVED, status: 'done' }]);
    expect(env.brief()).toBe('download.trashFailed');
    env.trash('ok');
    await env.service.trash(['wy:0']);
    expect(env.records()).toEqual([]);
    expect(env.host.callsTo('file.deleteAsync')).toMatchObject([
      { paths: [SAVED], moveToTrash: true },
      { paths: [SAVED], moveToTrash: true },
    ]);
  });

  it('没有下载位置时先选文件夹，取消就不加入', async () => {
    const cancelled = setup(null);
    await cancelled.service.download(tracks(1));
    expect(cancelled.count()).toBe(0);

    const chosen = setup(null, 'D:\\下载');
    await chosen.service.download(tracks(1));
    expect(chosen.root()).toBe('D:\\下载');
    expect(chosen.count()).toBe(1);
  });
});
