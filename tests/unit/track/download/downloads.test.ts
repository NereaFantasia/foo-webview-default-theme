import { atom, createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';
import type { DiskSpace } from '../../../../src/server/diskSpace.ts';
import { MusicError } from '../../../../src/server/musicError.ts';
import type { MusicPlatform, MusicTrack } from '../../../../src/server/musicObjects.ts';
import {
  startDownloads,
  type DownloadDeps,
  type StagedDownload,
} from '../../../../src/track/download/downloads.ts';
import { installDownloadHost } from '../../../fixtures/downloadHost.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const track = (id: string, platform: MusicPlatform = 'wy'): MusicTrack => ({
  ref: { platform, id },
  title: '晴天',
  subtitle: null,
  artists: [{ ref: null, name: '周杰伦' }],
  album: null,
  durationMs: 269_000,
  artwork: null,
  qualities: ['flac'],
  access: null,
});

const STAGED: StagedDownload = {
  path: 'C:\\profile\\tmp\\a1.flac',
  extension: 'flac',
  bytes: 1000,
  quality: 'flac',
};

function memory(): PrefStorage {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
  };
}

/** `stage` 缺省立即取到；传入的函数按曲目给结果 */
function setup(
  stage: DownloadDeps['stage'] = async () => STAGED,
  storage = memory(),
  initialPlatforms: readonly MusicPlatform[] = ['wy', 'kg', 'am'],
) {
  const env = installDownloadHost();
  const store = createStore();
  const staged = vi.fn(stage);
  let online = true;
  let space: DiskSpace = { target: null, temp: null };
  const enabled = atom(true);
  const platforms = atom<ReadonlySet<MusicPlatform>>(new Set(initialPlatforms));
  const album = vi.fn<DownloadDeps['album']>(async () => null);
  const about = vi.fn<NonNullable<DownloadDeps['about']>>(async () => null);
  const facts = vi.fn<NonNullable<DownloadDeps['facts']>>(async () => null);
  const restored: (readonly [string, boolean])[] = [];
  const saveDetails = vi.fn<NonNullable<DownloadDeps['saveDetails']>>(async () => {});
  const downloads = startDownloads(store, {
    stage: staged,
    album,
    about,
    facts,
    saveDetails,
    heldQuality: (_platform, held) => held.quality ?? null,
    onRestored: (id, kept) => restored.push([id, kept]),
    cover: async () => null,
    settings: () => ({
      quality: 'flac',
      root: 'E:\\Music\\下载',
      folder: '%album artist%',
      file: '%title%',
      customFields: [],
    }),
    enabled,
    platforms,
    space: async () => space,
    online: () => online,
    host: env.host.fb,
    storage,
  });
  onTestFinished(() => downloads.dispose());
  return {
    ...env,
    downloads,
    album,
    about,
    facts,
    saveDetails,
    staged,
    storage,
    restored,
    state: () => store.get(downloads.state),
    statuses: () => store.get(downloads.state).items.map((item) => item.reason ?? item.status),
    offline: () => (online = false),
    enable: (on: boolean) => store.set(enabled, on),
    setPlatforms: (next: readonly MusicPlatform[]) => store.set(platforms, new Set(next)),
    free: (target: number, temp: number) =>
      (space = { target: { total: 1e12, free: target }, temp: { total: 1e12, free: temp } }),
    run: () => vi.advanceTimersByTimeAsync(20_000),
  };
}

const failing = (code: ConstructorParameters<typeof MusicError>[0], id: string) =>
  (async (item) => {
    if (item.ref.id === id) throw new MusicError(code);
    return STAGED;
  }) satisfies DownloadDeps['stage'];

/** 中止前一直不返回 */
const hanging: DownloadDeps['stage'] = (_track, _quality, signal) =>
  new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(new MusicError('cancelled'))),
  );

describe('下载队列', () => {
  it('按加入顺序一首首下，记下路径与大小；不支持下载的平台、MV 与已在队列里的不加', async () => {
    const env = setup();
    expect(
      env.downloads.add([track('1'), track('2', 'am'), track('9', 'kw'), track('mv_1', 'am')]),
    ).toBe(2);
    expect(env.downloads.add([track('1')])).toBe(0);
    await env.run();
    expect(env.statuses()).toEqual(['done', 'done']);
    expect(env.state().items[0]).toMatchObject({
      path: 'E:\\Music\\下载\\周杰伦\\晴天.flac',
      bytes: 1000,
      quality: 'flac',
    });
    expect(env.host.callsTo('file.delete')).toEqual([]);

    env.setPlatforms(['wy']);
    expect(env.downloads.add([track('3', 'am')])).toBe(0);
    env.setPlatforms(['wy', 'am']);
    expect(env.downloads.add([track('3', 'am')])).toBe(1);
    await env.run();
    expect(env.statuses()).toEqual(['done', 'done', 'done']);
  });

  it('曲目介绍里的流派、厂牌、ISRC 与母带标记会一并写入并持久保存附带资料；取不到时不影响下载', async () => {
    const env = setup();
    env.about
      .mockResolvedValueOnce({
        genres: ['流行'],
        language: null,
        locale: 'en',
        bpm: 147,
        tags: [],
        screen: [],
        awards: [],
        similar: [],
        playlists: [],
        editions: ['Dolby Atmos', 'Apple Digital Master'],
        analysis: {
          key: { tonic: 'B', mode: 'minor' },
          endKey: null,
          loudness: -11,
          loudnessRange: 6,
          truePeak: -0.3,
          traits: { energy: 0.7 },
          vocals: [],
          beats: { times: [0.5, 1], bars: [0.5] },
        },
        release: {
          albumArtists: ['发行艺人'],
          label: 'Apple Records',
          isrc: 'US0001',
          upc: '0001',
          copyright: '℗ 2024',
        },
      })
      .mockRejectedValueOnce(new MusicError('unsupported'));
    env.facts.mockResolvedValueOnce({
      likes: 10,
      staff: [{ ref: null, name: '制作人甲', roles: ['制作'], group: '制作' }],
    });
    env.downloads.add([track('1', 'am'), track('2', 'wy')]);
    await env.run();
    expect(env.statuses()).toEqual(['done', 'done']);
    const writes = env.host.callsTo('metadata.write');
    expect(writes[0]?.['tags']).toMatchObject({
      'ALBUM ARTIST': ['发行艺人'],
      GENRE: ['流行'],
      BPM: ['147'],
      INITIALKEY: ['Bm'],
      LANGUAGE: ['en'],
      LABEL: ['Apple Records'],
      ISRC: ['US0001'],
      UPC: ['0001'],
      COPYRIGHT: ['℗ 2024'],
      APPLE_DIGITAL_MASTER: ['1'],
      ONLINE_PLATFORM: ['Apple Music'],
      ONLINE_SOURCE: ['am:1'],
    });
    expect(writes[0]?.['tags']).not.toHaveProperty('DOLBY_ATMOS');
    expect(env.state().items[0]?.adm).toBe(true);
    expect(env.state().items[1]?.adm).toBeUndefined();
    expect(env.saveDetails).toHaveBeenCalledTimes(1);
    expect(env.saveDetails.mock.calls[0]?.[1]).toMatchObject({
      about: { bpm: 147, locale: 'en', analysis: { key: { tonic: 'B', mode: 'minor' } } },
      facts: { staff: [{ name: '制作人甲', roles: ['制作'], group: '制作' }] },
    });
    expect(env.saveDetails.mock.calls[0]?.[1]?.facts).not.toHaveProperty('likes');
  });

  it('曲目介绍遇到平台级停顿时暂停该平台，不继续下载该平台曲目', async () => {
    const env = setup();
    env.about.mockRejectedValueOnce(new MusicError('rate-limited'));
    env.downloads.add([track('1', 'am'), track('2', 'am')]);
    await env.run();
    expect(env.statuses()).toEqual(['waiting', 'waiting']);
    expect(env.state().stopped).toEqual({ am: 'rate-limited' });
    expect(env.staged).not.toHaveBeenCalled();
  });

  it('Apple Music 连续下载间隔 4 秒，切到其他平台只需 1.5 秒；暂停后再继续不会被冷却卡住', async () => {
    const env = setup();
    env.downloads.add([track('1', 'am'), track('2', 'am')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.statuses()).toEqual(['done', 'waiting']);
    await vi.advanceTimersByTimeAsync(3999);
    expect(env.statuses()).toEqual(['done', 'waiting']);
    await vi.advanceTimersByTimeAsync(1);
    expect(env.statuses()).toEqual(['done', 'done']);

    // 下一首不是 Apple Music 时按常规 1.5 秒间隔执行
    env.downloads.add([track('3', 'am'), track('4', 'wy')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.statuses().slice(2)).toEqual(['done', 'waiting']);
    await vi.advanceTimersByTimeAsync(1499);
    expect(env.statuses().slice(2)).toEqual(['done', 'waiting']);
    await vi.advanceTimersByTimeAsync(1);
    expect(env.statuses().slice(2)).toEqual(['done', 'done']);

    // 在 4 秒等待期内暂停再继续，应立即清理定时器并继续
    env.downloads.add([track('5', 'am'), track('6', 'am')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(env.statuses().slice(4)).toEqual(['done', 'waiting']);
    env.downloads.pause();
    env.downloads.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.statuses().slice(4)).toEqual(['done', 'done']);
  });

  it('同一张合辑里的曲目分几次下，都进专辑署名的文件夹', async () => {
    const env = setup();
    env.album.mockResolvedValue({ title: '合辑', artists: [{ ref: null, name: '群星' }] });
    env.downloads.add([track('1')]);
    await env.run();
    env.downloads.add([{ ...track('2'), artists: [{ ref: null, name: '陈奕迅' }] }]);
    await env.run();
    const path = 'E:\\Music\\下载\\群星\\晴天.flac';
    expect(env.state().items.map((item) => item.path)).toEqual([path, path]);
  });

  it('专辑暂时读不出时重试，不改放别的文件夹；平台没有这张专辑时用第一位艺人', async () => {
    const env = setup();
    env.album.mockRejectedValue(new MusicError('timeout'));
    env.downloads.add([track('1')]);
    await env.run();
    expect(env.statuses()).toEqual(['timeout']);
    expect(env.host.callsTo('file.moveAsync')).toEqual([]);
    env.album.mockRejectedValue(new MusicError('not-found'));
    env.downloads.retry(['wy:1']);
    await env.run();
    expect(env.state().items[0]?.path).toBe('E:\\Music\\下载\\周杰伦\\晴天.flac');
  });

  it('网络错误重试三次后记失败，接着下一首', async () => {
    const env = setup(failing('timeout', '1'));
    env.downloads.add([track('1'), track('2')]);
    await env.run();
    expect(env.statuses()).toEqual(['timeout', 'done']);
    expect(env.staged).toHaveBeenCalledTimes(4);
  });

  it('下载位置已有同一首时留原来的文件，不把刚下那份的音质与大小记给它', async () => {
    const env = setup();
    env.host.answer('file.exists', {
      success: true,
      exists: true,
      isFile: true,
      isDirectory: false,
    });
    env.host.answer('titleformat.evalFields', (params) => ({
      success: true,
      path: '',
      s0: '周杰伦',
      s1: '晴天',
      seconds: '269',
      source: 'wy:1',
      ...(params['path'] === STAGED.path ? { source: '' } : {}),
    }));
    env.downloads.add([track('1')]);
    await env.run();
    const [item] = env.state().items;
    expect(item).toMatchObject({ status: 'done', path: 'E:\\Music\\下载\\周杰伦\\晴天.flac' });
    expect(item).not.toHaveProperty('quality');
    expect(item).not.toHaveProperty('bytes');
    expect(env.host.callsTo('file.delete')).toHaveLength(1);
  });

  describe('升级音质', () => {
    const HELD = 'E:\\Music\\下载\\周杰伦\\晴天.mp3';
    /** 一首已完成的 320k；`present` 是文件还在不在 */
    async function upgrading(stage: DownloadDeps['stage'], present = true) {
      const env = setup(async (...args) =>
        env.staged.mock.calls.length === 1
          ? { path: 'C:\\t\\a.mp3', extension: 'mp3', bytes: 300, quality: '320k' }
          : stage(...args),
      );
      env.downloads.add([track('1')]);
      await env.run();
      const before = env.state().items[0]!;
      expect(before).toMatchObject({ path: HELD, quality: '320k' });
      env.host.answer('file.exists', (params) => {
        const exists = present && params['path'] === HELD;
        return { success: true, exists, isFile: exists, isDirectory: false };
      });
      env.downloads.upgrade(['wy:1']);
      return { ...env, before };
    }

    it('平台有更高的音质时换掉原来的文件，只在高于原来的音质时下载', async () => {
      const env = await upgrading(async () => STAGED);
      expect(env.state().items[0]?.previous).toMatchObject({ path: HELD, quality: '320k' });
      await env.run();
      expect(env.staged.mock.lastCall?.[4]).toBe('320k');
      const [item] = env.state().items;
      expect(item).toMatchObject({
        status: 'done',
        path: 'E:\\Music\\下载\\周杰伦\\晴天.flac',
        quality: 'flac',
        bytes: 1000,
      });
      expect(item).not.toHaveProperty('previous');
      expect(env.restored).toEqual([]);
    });

    it('平台没有更高的音质时恢复成原来的记录', async () => {
      const env = await upgrading(async () => 'not-better');
      await env.run();
      expect(env.state().items).toEqual([env.before]);
      expect(env.restored).toEqual([['wy:1', true]]);
      expect(env.host.callsTo('file.deleteAsync')).toEqual([]);
    });

    it('取消、失败后移除都恢复成原来的记录；失败的可以重试', async () => {
      const cancelled = await upgrading(hanging);
      await cancelled.run();
      cancelled.downloads.remove(['wy:1']);
      await cancelled.run();
      expect(cancelled.state().items).toEqual([cancelled.before]);
      expect(cancelled.restored).toEqual([['wy:1', false]]);

      const failed = await upgrading(async () => {
        throw new MusicError('membership-required');
      });
      await failed.run();
      expect(failed.statuses()).toEqual(['membership-required']);
      failed.downloads.retry(['wy:1']);
      expect(failed.state().items[0]).toMatchObject({
        status: 'waiting',
        previous: { path: HELD },
      });
      await failed.run();
      failed.downloads.remove(['wy:1']);
      expect(failed.state().items).toEqual([failed.before]);
    });

    it('原来的文件已经不在时照常下载', async () => {
      const env = await upgrading(async () => STAGED, false);
      await env.run();
      expect(env.staged.mock.lastCall?.[4]).toBeUndefined();
      expect(env.statuses()).toEqual(['done']);
      expect(env.host.callsTo('file.deleteAsync')).toEqual([]);
    });

    it('重启后接着升级', async () => {
      const env = await upgrading(hanging);
      await env.run();
      env.downloads.dispose();
      const again = setup(undefined, env.storage);
      expect(again.state().items[0]).toMatchObject({
        status: 'waiting',
        previous: { path: HELD, quality: '320k', bytes: 300 },
      });
    });
  });

  it('单首的问题不重试；失败的可以重试', async () => {
    const env = setup(failing('membership-required', '1'));
    env.downloads.add([track('1')]);
    await env.run();
    expect(env.statuses()).toEqual(['membership-required']);
    expect(env.staged).toHaveBeenCalledTimes(1);
    env.staged.mockImplementation(async () => STAGED);
    env.downloads.retry(['wy:1']);
    await env.run();
    expect(env.statuses()).toEqual(['done']);
  });

  it('平台级的问题只停这个平台，曲目仍在排队', async () => {
    const env = setup(failing('rate-limited', '1'));
    env.downloads.add([track('1'), track('2'), track('3', 'kg')]);
    await env.run();
    expect(env.statuses()).toEqual(['waiting', 'waiting', 'done']);
    expect(env.state().stopped).toEqual({ wy: 'rate-limited' });
    env.staged.mockImplementation(async () => STAGED);
    env.downloads.resumePlatform('wy');
    await env.run();
    expect(env.statuses()).toEqual(['done', 'done', 'done']);
  });

  it.each(['license-refused', 'settings-unavailable', 'membership-required'] as const)(
    'Apple Music 遇到 %s 时暂停整个平台，不连续请求下一首',
    async (code) => {
      const env = setup(failing(code, '1'));
      env.downloads.add([track('1', 'am'), track('2', 'am'), track('3', 'wy')]);
      await env.run();
      expect(env.statuses()).toEqual(['waiting', 'waiting', 'done']);
      expect(env.state().stopped).toEqual({ am: code });
    },
  );

  it('后端主动中断（非本地暂停）时自动重试：恢复后完成，退登后按认证失效暂停平台', async () => {
    const recovered = setup();
    recovered.staged.mockRejectedValueOnce(new MusicError('cancelled')).mockResolvedValue(STAGED);
    recovered.downloads.add([track('1', 'wy')]);
    await recovered.run();
    expect(recovered.statuses()).toEqual(['done']);
    expect(recovered.state().stopped).toEqual({});

    const signedOut = setup();
    signedOut.staged
      .mockRejectedValueOnce(new MusicError('cancelled'))
      .mockRejectedValueOnce(new MusicError('authentication'));
    signedOut.downloads.add([track('1', 'am'), track('2', 'am')]);
    await signedOut.run();
    expect(signedOut.statuses()).toEqual(['waiting', 'waiting']);
    expect(signedOut.state().stopped).toEqual({ am: 'authentication' });
  });

  it('移不进下载位置时整个队列停下，临时文件删掉', async () => {
    const env = setup();
    env.move('failed', 'io-error');
    env.downloads.add([track('1'), track('2')]);
    await env.run();
    expect(env.state().halted).toBe('write');
    expect(env.statuses()).toEqual(['waiting', 'waiting']);
    expect(env.host.callsTo('file.delete')).toEqual([{ path: STAGED.path, moveToTrash: false }]);
    env.move('ok');
    env.downloads.resume();
    await env.run();
    expect(env.statuses()).toEqual(['done', 'done']);
  });

  it('移不进或写不进是因为磁盘放不下这一首时，写明是哪个磁盘', async () => {
    const moving = setup();
    moving.move('failed', 'io-error');
    moving.free(999, 1e12);
    moving.downloads.add([track('1')]);
    await moving.run();
    expect(moving.state().halted).toBe('full');

    const staging = setup(async (_track, _quality, _signal, progress) => {
      progress(500, 1000);
      throw new Error('临时目录写不进');
    });
    staging.free(1e12, 999);
    staging.downloads.add([track('1')]);
    await staging.run();
    expect(staging.state().halted).toBe('tempFull');
    staging.free(1e12, 1000);
    staging.downloads.resume();
    await staging.run();
    expect(staging.state().halted).toBe('write');
  });

  it('关掉下载时停下正在下的，排队的留着；打开后接着下', async () => {
    const env = setup(hanging);
    env.downloads.add([track('1'), track('2')]);
    await env.run();
    env.enable(false);
    await env.run();
    expect(env.state()).toMatchObject({ active: null, paused: false, halted: null });
    expect(env.statuses()).toEqual(['waiting', 'waiting']);
    env.staged.mockImplementation(async () => STAGED);
    env.enable(true);
    await env.run();
    expect(env.statuses()).toEqual(['done', 'done']);
  });

  it('断网时整个队列停下', async () => {
    const env = setup(failing('upstream-unavailable', '1'));
    env.offline();
    env.downloads.add([track('1')]);
    await env.run();
    expect(env.state().halted).toBe('offline');
    expect(env.statuses()).toEqual(['waiting']);
  });

  it('全部暂停中止正在下的，继续时从头下；移除正在下的就不再下', async () => {
    const env = setup(hanging);
    env.downloads.add([track('1'), track('2')]);
    await env.run();
    expect(env.state().active?.id).toBe('wy:1');
    env.downloads.pause();
    await env.run();
    expect(env.state().active).toBeNull();
    expect(env.state().stopped).toEqual({});
    expect(env.statuses()).toEqual(['waiting', 'waiting']);
    env.downloads.resume();
    await env.run();
    expect(env.state().active?.id).toBe('wy:1');
    env.downloads.remove(['wy:1']);
    await env.run();
    expect(env.state().active?.id).toBe('wy:2');
    expect(env.state().stopped).toEqual({});
    expect(env.statuses()).toEqual(['waiting']);
  });

  it('全部暂停后从某一首继续：解除暂停，这一首排到最前先下', async () => {
    const env = setup(hanging);
    env.downloads.add([track('1'), track('2'), track('3')]);
    await env.run();
    env.downloads.pause();
    await env.run();
    env.downloads.resumeFrom('wy:3');
    await env.run();
    expect(env.state().paused).toBe(false);
    expect(env.state().active?.id).toBe('wy:3');
    expect(env.state().items.map((item) => item.id)).toEqual(['wy:3', 'wy:1', 'wy:2']);
  });

  it('从停下平台的一首继续：只解除这个平台，正在下的不打断，接着下这一首', async () => {
    const env = setup((item, ...rest) =>
      item.ref.platform === 'kg'
        ? hanging(item, ...rest)
        : Promise.reject(new MusicError('rate-limited')),
    );
    env.downloads.add([track('1'), track('2', 'am'), track('3', 'kg'), track('4')]);
    await env.run();
    expect(env.state().active?.id).toBe('kg:3');
    env.downloads.resumeFrom('wy:4');
    expect(env.state().stopped).toEqual({ am: 'rate-limited' });
    expect(env.state().active?.id).toBe('kg:3');
    expect(env.state().items.map((item) => item.id)).toEqual(['wy:4', 'wy:1', 'am:2', 'kg:3']);
  });

  it('记录与暂停状态跨重启保留，下到一半的从头下', async () => {
    const storage = memory();
    const first = setup(
      (item, ...rest) => (item.ref.id === '2' ? hanging(item, ...rest) : Promise.resolve(STAGED)),
      storage,
    );
    first.downloads.add([track('1'), track('2')]);
    await first.run();
    first.downloads.dispose();
    const second = setup(undefined, storage);
    expect(second.statuses()).toEqual(['done', 'waiting']);
    await second.run();
    expect(second.statuses()).toEqual(['done', 'done']);
  });
});
