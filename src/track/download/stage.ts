// 取一首的音频、专辑与封面：音频由本地后端下载成临时文件，封面由页面取

import type { Atom } from 'jotai/vanilla';
import { fetchImage } from '../../host/fetchImage.ts';
import type { Store } from '../../kit/store.ts';
import { MusicClientError, type MusicClient } from '../../playback/musicClient.ts';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import type { DownloadDetailsClient } from '../../server/downloadDetails.ts';
import { MusicError } from '../../server/musicError.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import type { DownloadDeps } from './downloads.ts';

const PROGRESS_MS = 500;
/** 内嵌封面的边长，像素 */
const COVER_PX = 1000;
const COVER_TIMEOUT_MS = 20_000;

/** 本地后端连上时兑现。页面启动时队列早于它，没连上就一直等 */
function connected(store: Store, port: Atom<number | null>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const settled = new AbortController();
    const check = () => {
      if (store.get(port) === null) return;
      settled.abort();
      resolve();
    };
    const off = store.sub(port, check);
    settled.signal.addEventListener('abort', off, { once: true });
    signal.addEventListener(
      'abort',
      () => {
        settled.abort();
        reject(new MusicError('cancelled'));
      },
      { once: true, signal: settled.signal },
    );
    check();
  });
}

/** 本地后端的失败换成队列认的 `MusicError`，其他错误原样返回 */
function musicFailure(error: unknown): unknown {
  if (!(error instanceof MusicClientError)) return error;
  const { code } = error;
  // 后端中途断开按网络中断重试，重试前会等它重新连上
  if (code === 'backend-unavailable') return new MusicError('upstream-unavailable');
  return new MusicError(code === 'invalid-response' ? 'invalid-request' : code);
}

/** 专辑没有署名时取它第一首的第一位艺人，从哪一首查都得出同一个结果 */
export function createAlbum(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'list'>;
    /** 本地后端的端口，没连上时为 null */
    readonly port: Atom<number | null>;
  },
): DownloadDeps['album'] {
  return async ({ album }, signal) => {
    if (!album?.ref) return null;
    await connected(store, deps.port, signal);
    try {
      const { owner, items } = await deps.client.list(
        { kind: 'album', ref: album.ref, cursor: null },
        { signal },
      );
      const [first] = items;
      return {
        title: owner.title,
        artists: owner.artists.length ? owner.artists : (first?.artists.slice(0, 1) ?? []),
      };
    } catch (error) {
      throw musicFailure(error);
    }
  };
}

/** 曲目的进阶发行与流派信息；由后端返回，失败转为队列使用的 `MusicError` */
export function createAbout(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'about'>;
    /** 本地后端的端口，没连上时为 null */
    readonly port: Atom<number | null>;
  },
): NonNullable<DownloadDeps['about']> {
  return async ({ ref }, signal) => {
    await connected(store, deps.port, signal);
    try {
      return await deps.client.about(ref, { signal });
    } catch (error) {
      throw musicFailure(error);
    }
  };
}

/** 曲目的制作名单；由后端返回，失败转为队列使用的 `MusicError` */
export function createFacts(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'facts'>;
    /** 本地后端的端口，没连上时为 null */
    readonly port: Atom<number | null>;
  },
): NonNullable<DownloadDeps['facts']> {
  return async ({ ref }, signal) => {
    await connected(store, deps.port, signal);
    try {
      return await deps.client.facts(ref, { signal });
    } catch (error) {
      throw musicFailure(error);
    }
  };
}

/** 将已下载曲目的单曲附带资料持久化到本地后端 */
export function createSaveDetails(
  store: Store,
  deps: {
    readonly details: Pick<DownloadDetailsClient, 'put'>;
    /** 本地后端的端口，没连上时为 null */
    readonly port: Atom<number | null>;
  },
): NonNullable<DownloadDeps['saveDetails']> {
  return async ({ ref }, saved, signal) => {
    await connected(store, deps.port, signal);
    await deps.details.put(ref, saved, signal);
  };
}

export function createStage(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'download' | 'downloadProgress'>;
    /** 本地后端的端口，没连上时为 null */
    readonly port: Atom<number | null>;
  },
): DownloadDeps['stage'] {
  return async ({ ref }, quality, signal, progress, above) => {
    await connected(store, deps.port, signal);
    let ended = false;
    const timer = setInterval(() => {
      void deps.client.downloadProgress(ref, { signal }).then(
        (now) => {
          if (now && !ended) progress(now.received, now.size);
        },
        () => {},
      );
    }, PROGRESS_MS);
    try {
      const file = await deps.client.download(
        { ref, quality, ...(above ? { above } : {}) },
        { signal },
      );
      if (!file) throw new Error('临时目录写不进');
      return file;
    } catch (error) {
      throw musicFailure(error);
    } finally {
      ended = true;
      clearInterval(timer);
    }
  };
}

/** 内嵌用的封面，取不到时为 null。B 站图床的缩小图是 WebP，很多播放器读不出内嵌的 WebP，所以取原图 */
export async function fetchCover(
  { ref, artwork }: MusicTrack,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (!artwork) return null;
  try {
    const answer = await fetchImage(
      ref.platform === 'bl' ? artwork : onlineCoverUrl(artwork, COVER_PX),
      AbortSignal.any([signal, AbortSignal.timeout(COVER_TIMEOUT_MS)]),
    );
    return answer.ok ? new Uint8Array(await answer.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
