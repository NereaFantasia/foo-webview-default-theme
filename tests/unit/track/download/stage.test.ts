import { atom, createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  MusicClientError,
  startMusicClient,
  type MusicClient,
} from '../../../../src/playback/musicClient.ts';
import type { MusicDownload } from '../../../../src/server/musicDownload.ts';
import type { MusicArtistCredit } from '../../../../src/server/musicObjects.ts';
import {
  createAbout,
  createAlbum,
  createFacts,
  createSaveDetails,
  createStage,
} from '../../../../src/track/download/stage.ts';
import { musicAlbum, musicTrack } from '../../../fixtures/music.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const FILE: MusicDownload = { path: 'C:\\t\\a.flac', extension: 'flac', bytes: 9, quality: 'flac' };

function setup(download: MusicClient['download'], connected = true) {
  const store = createStore();
  const port = atom<number | null>(connected ? 5000 : null);
  const seen: (readonly [number, number | null])[] = [];
  const stop = new AbortController();
  const stage = createStage(store, {
    client: { download, downloadProgress: async () => ({ received: 4, size: 9 }) },
    port,
  });
  return {
    seen,
    stop,
    connect: () => store.set(port, 5000),
    run: () =>
      stage(musicTrack('1'), 'flac', stop.signal, (received, size) => seen.push([received, size])),
  };
}

describe('取一首到临时文件', () => {
  it('下载期间报告进度，结束后不再报告', async () => {
    let finish: (file: MusicDownload) => void = () => {};
    const env = setup(() => new Promise((resolve) => (finish = resolve)));
    const running = env.run();
    await vi.advanceTimersByTimeAsync(600);
    expect(env.seen).toEqual([[4, 9]]);
    finish(FILE);
    await expect(running).resolves.toEqual(FILE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(env.seen).toHaveLength(1);
  });

  it('本地后端没连上时等它连上再下载；等待时可以取消', async () => {
    const download = vi.fn(async () => FILE);
    const waiting = setup(download, false);
    const running = waiting.run();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(download).not.toHaveBeenCalled();
    waiting.connect();
    await expect(running).resolves.toEqual(FILE);

    const cancelled = setup(download, false);
    const stopped = cancelled.run();
    cancelled.stop.abort();
    await expect(stopped).rejects.toMatchObject({ code: 'cancelled' });
    expect(download).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['membership-required', 'membership-required'],
    ['backend-unavailable', 'upstream-unavailable'],
  ] as const)('下载以 %s 失败时报 %s', async (code, reported) => {
    const env = setup(() => Promise.reject(new MusicClientError(code)));
    await expect(env.run()).rejects.toMatchObject({ code: reported });
  });

  it('本机写不进时抛出的不是音乐错误，队列据此整个停下', async () => {
    const error: unknown = await setup(async () => null)
      .run()
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toHaveProperty('code');
  });
});

describe('曲目所在的专辑', () => {
  const credit = (name: string): MusicArtistCredit => ({ ref: null, name });

  /** `artists` 是专辑的署名；专辑的第一首署甲、乙两人 */
  function album(artists: MusicArtistCredit[], track = musicTrack('1')) {
    const request = vi.fn(async () => ({
      protocol: 1,
      success: true,
      data: {
        owner: musicAlbum('b1', { title: '合辑', artists }),
        items: [musicTrack('3', { artists: [credit('甲'), credit('乙')] })],
        total: 1,
        nextCursor: null,
        discardedCount: 0,
      },
    }));
    const client = startMusicClient({ request });
    onTestFinished(() => client.dispose());
    const read = createAlbum(createStore(), { client, port: atom<number | null>(5000) });
    return { request, read: () => read(track, new AbortController().signal) };
  }

  it('答专辑的名称与署名；没有署名时用专辑第一首的第一位艺人', async () => {
    await expect(album([credit('群星')]).read()).resolves.toEqual({
      title: '合辑',
      artists: [credit('群星')],
    });
    await expect(album([]).read()).resolves.toEqual({ title: '合辑', artists: [credit('甲')] });
  });

  it('不属于专辑的曲目不向平台查', async () => {
    const env = album([], musicTrack('1', { album: null }));
    await expect(env.read()).resolves.toBeNull();
    expect(env.request).not.toHaveBeenCalled();
  });
});

describe('曲目的进阶介绍', () => {
  it('本地后端连上后读取介绍，并转换后端错误码；等待连接时可以取消', async () => {
    const store = createStore();
    const port = atom<number | null>(null);
    const about = vi.fn<MusicClient['about']>(async () => ({
      genres: ['电子'],
      language: null,
      bpm: null,
      tags: [],
      screen: [],
      awards: [],
      similar: [],
      playlists: [],
      editions: ['Apple Digital Master'],
      release: { label: 'Warp', isrc: 'GB001', upc: null, copyright: null },
      specs: null,
    }));
    const read = createAbout(store, { client: { about }, port });
    const pending = read(
      musicTrack('1', { ref: { platform: 'am', id: '1' } }),
      new AbortController().signal,
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(about).not.toHaveBeenCalled();
    store.set(port, 5000);
    await expect(pending).resolves.toMatchObject({
      genres: ['电子'],
      editions: ['Apple Digital Master'],
      release: { label: 'Warp', isrc: 'GB001' },
    });

    about.mockRejectedValueOnce(new MusicClientError('backend-unavailable'));
    await expect(read(musicTrack('1'), new AbortController().signal)).rejects.toMatchObject({
      code: 'upstream-unavailable',
    });

    const disconnected = createAbout(store, { client: { about }, port: atom<number | null>(null) });
    const stop = new AbortController();
    const aborted = disconnected(musicTrack('1'), stop.signal);
    stop.abort();
    await expect(aborted).rejects.toMatchObject({ code: 'cancelled' });

    const facts = vi.fn<MusicClient['facts']>(async () => ({
      staff: [{ ref: null, name: '制作人', roles: ['制作'], group: '制作' }],
    }));
    const readFacts = createFacts(store, { client: { facts }, port });
    await expect(readFacts(musicTrack('1'), new AbortController().signal)).resolves.toMatchObject({
      staff: [{ name: '制作人' }],
    });

    const put = vi.fn(async () => {});
    const save = createSaveDetails(store, { details: { put }, port });
    const payload = { about: null, facts: { staff: [] } };
    await save(
      musicTrack('1', { ref: { platform: 'am', id: '9' } }),
      payload,
      new AbortController().signal,
    );
    expect(put).toHaveBeenCalledWith({ platform: 'am', id: '9' }, payload, expect.any(AbortSignal));
  });
});
