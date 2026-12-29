import { createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { startAlbumCovers } from '../../../src/library/albumCovers.ts';
import { albumRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

const A = albumRow('A', 'X');
const B = albumRow('B', 'X');

const hostUrl = (path: string) => `fb2k://artwork/?path=${path}&size=256`;
const thumbUrl = (host: string) =>
  `http://127.0.0.1:1/covers/image/1?for=${encodeURIComponent(host)}`;

function answerUrls(host: UnitHost): void {
  host.answer('artwork.getFb2kUrlByPath', (params) => ({
    success: true,
    available: true,
    type: 'front',
    path: String(params['path']),
    dataUrl: hostUrl(String(params['path'])),
  }));
}

/** 缩略图服务的替身：`stored` 里的宿主地址答缩略图地址 */
function fakeThumbs(stored: Set<string>) {
  let changed: ((url: string) => void) | undefined;
  const thumbs = {
    local: vi.fn((url: string) => Promise.resolve(stored.has(url) ? thumbUrl(url) : url)),
    keep: vi.fn(),
    forget: vi.fn(),
    subscribe: (listener: (url: string) => void) => {
      changed = listener;
      return () => {
        changed = undefined;
      };
    },
  };
  return { thumbs, change: (url: string) => changed?.(url) };
}

function setup(stored: Set<string>, preload: (url: string) => Promise<boolean> = async () => true) {
  const host = installFakeHost();
  answerUrls(host);
  const fake = fakeThumbs(stored);
  const covers = startAlbumCovers(createStore(), host.fb, {
    pixelRatio: () => 1,
    limit: 24,
    retryDelays: [5000],
    probe: null,
    preload,
    watchScroll: null,
    thumbs: fake.thumbs,
  });
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return { host, covers, flush, ...fake };
}

describe('专辑封面接本地缩略图', () => {
  it('存着缩略图的用缩略图地址；宿主地址加载成功后交去存，缩略图地址的不交', async () => {
    const { covers, flush, thumbs } = setup(new Set([hostUrl(A.firstTrackPath)]));
    covers.coverOf(A, 160);
    covers.coverOf(B, 160);
    await flush();
    expect(covers.coverOf(A, 160)?.url).toBe(thumbUrl(hostUrl(A.firstTrackPath)));
    expect(covers.coverOf(B, 160)?.url).toBe(hostUrl(B.firstTrackPath));
    for (const album of [A, B]) {
      expect(covers.acquire(album)).toBe(true);
      covers.settle(album, 'load');
    }
    expect(thumbs.keep.mock.calls).toEqual([[hostUrl(B.firstTrackPath)]]);
  });

  it('缩略图读不出：丢掉这一条、改用宿主地址，不凉却也不带重试次数', async () => {
    const { covers, flush, thumbs } = setup(new Set([hostUrl(A.firstTrackPath)]));
    covers.coverOf(A, 160);
    await flush();
    expect(covers.acquire(A)).toBe(true);
    covers.settle(A, 'error');
    expect(thumbs.forget).toHaveBeenCalledWith(hostUrl(A.firstTrackPath));
    expect(covers.coverOf(A, 160)).toMatchObject({
      status: 'ready',
      url: hostUrl(A.firstTrackPath),
    });
    expect(covers.acquire(A)).toBe(true);
    covers.settle(A, 'load');
    expect(thumbs.keep).toHaveBeenCalledWith(hostUrl(A.firstTrackPath));
  });

  it('宿主那边的图换了：丢掉用着它的记录，再显示时重新取地址', async () => {
    const stored = new Set([hostUrl(A.firstTrackPath)]);
    const { host, covers, flush, change } = setup(stored);
    covers.coverOf(A, 160);
    await flush();
    stored.delete(hostUrl(A.firstTrackPath));
    change(hostUrl(A.firstTrackPath));
    expect(covers.coverOf(A, 160)).toBeUndefined();
    await flush();
    expect(host.callsTo('artwork.getFb2kUrlByPath')).toHaveLength(2);
    expect(covers.coverOf(A, 160)?.url).toBe(hostUrl(A.firstTrackPath));
  });

  it('预热：存着的直接载缩略图；宿主地址载成功后交去存', async () => {
    const preloaded: string[] = [];
    const { covers, thumbs } = setup(new Set([hostUrl(A.firstTrackPath)]), (url) => {
      preloaded.push(url);
      return Promise.resolve(true);
    });
    covers.warm([A, B], 160);
    await vi.waitFor(() => expect(preloaded).toHaveLength(2));
    await vi.waitFor(() => expect(thumbs.keep).toHaveBeenCalled());
    expect(preloaded).toEqual([thumbUrl(hostUrl(A.firstTrackPath)), hostUrl(B.firstTrackPath)]);
    expect(thumbs.keep.mock.calls).toEqual([[hostUrl(B.firstTrackPath)]]);
  });
});
