import {
  readMusicVideoKeyframes,
  readMusicVideoStream,
  type MusicVideoKeyframe,
  type MusicVideoKeyframes,
} from '../server/musicVideo.ts';

// 冷读可能需要取整个分片，快速划过进度条时只为停留的目标发请求
const HOVER_MS = 85;
const PREVIEW_TIMEOUT_MS = 5000;
/** 索引要等后端逐片探完，冷门 MV 可能要几十秒，这期间画面照常播放 */
const INDEX_TIMEOUT_MS = 90_000;
/** 索引请求可能先于画面到达后端，那时还没有打开的文件，隔一会儿再要 */
const INDEX_RETRY_MS = 1000;
const INDEX_TRIES = 4;
const CACHE_COUNT = 40;
const CACHE_BYTES = 3 * 1024 * 1024;

function at(index: MusicVideoKeyframes, seconds: number): MusicVideoKeyframe {
  let lo = 0;
  let hi = index.frames.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (index.frames[mid]!.time <= seconds) lo = mid;
    else hi = mid;
  }
  return index.frames[lo]!;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** 解码器只接收当前的一个同步样本，既不改变主画面的时间，也不启动另一条播放流 */
async function thumbnail(
  config: VideoDecoderConfig,
  bytes: ArrayBuffer,
  time: number,
  width: number,
  signal: AbortSignal,
): Promise<Blob | null> {
  signal.throwIfAborted();
  const decoded: VideoFrame[] = [];
  const decoder = new VideoDecoder({
    output: (frame) => decoded.push(frame),
    // 解码出错时 flush 也会失败，交给调用方统一处理
    error: () => {},
  });
  const close = () => {
    if (decoder.state !== 'closed') decoder.close();
  };
  signal.addEventListener('abort', close, { once: true });
  try {
    decoder.configure(config);
    decoder.decode(
      new EncodedVideoChunk({
        type: 'key',
        timestamp: Math.round(time * 1_000_000),
        data: bytes,
      }),
    );
    await decoder.flush();
    signal.throwIfAborted();
    const frame = decoded[0];
    if (!frame || !frame.displayWidth || !frame.displayHeight) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(
      1,
      Math.min(2 * width, Math.round((width * frame.displayHeight) / frame.displayWidth)),
    );
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(frame, 0, 0, width, canvas.height);
    return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  } finally {
    signal.removeEventListener('abort', close);
    close();
    for (const frame of decoded) frame.close();
  }
}

/** 只取正在播放的本机视频的索引。画质或后端地址一变，原索引与对象地址一起失效 */
export async function openOnlineFramePreview(path: string, width: number, lifetime: AbortSignal) {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') return null;
  const url = new URL(path);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    !url.pathname.startsWith('/music/video/am/') ||
    !readMusicVideoStream({ stream: url.pathname + url.search })
  )
    return null;
  url.searchParams.set('preview', '1');
  const request = { cache: 'no-store', redirect: 'error', credentials: 'omit' } as const;
  const ask = () =>
    fetch(url, {
      ...request,
      signal: AbortSignal.any([lifetime, AbortSignal.timeout(INDEX_TIMEOUT_MS)]),
    });
  let response = await ask();
  for (let tries = 1; response.status === 204 && tries < INDEX_TRIES; tries++) {
    await wait(INDEX_RETRY_MS, lifetime);
    response = await ask();
  }
  if (
    response.status !== 200 ||
    !response.headers.get('Content-Type')?.startsWith('application/json')
  ) {
    await response.body?.cancel();
    return null;
  }
  const index = readMusicVideoKeyframes(await response.json());
  if (!index || lifetime.aborted) return null;
  const config = {
    codec: index.codec,
    description: Uint8Array.from(atob(index.description), (char) => char.charCodeAt(0)),
  };
  if (!(await VideoDecoder.isConfigSupported(config)).supported || lifetime.aborted) return null;

  const cache = new Map<number, { url: string; size: number }>();
  let total = 0;
  let pending: AbortController | null = null;
  lifetime.addEventListener(
    'abort',
    () => {
      for (const image of cache.values()) URL.revokeObjectURL(image.url);
      cache.clear();
    },
    { once: true },
  );

  async function read(frame: MusicVideoKeyframe, totalSize: number, signal: AbortSignal) {
    await wait(HOVER_MS, signal);
    const last = frame.offset + frame.size - 1;
    const data = await fetch(url, {
      ...request,
      headers: { Range: `bytes=${frame.offset}-${last}` },
      signal,
    });
    if (
      data.status !== 206 ||
      data.headers.get('Content-Range') !== `bytes ${frame.offset}-${last}/${totalSize}` ||
      Number(data.headers.get('Content-Length')) !== frame.size
    ) {
      await data.body?.cancel();
      return null;
    }
    const bytes = await data.arrayBuffer();
    if (bytes.byteLength !== frame.size) return null;
    const blob = await thumbnail(config, bytes, frame.time, width, signal);
    signal.throwIfAborted();
    if (!blob || blob.size > CACHE_BYTES) return null;
    const image = { url: URL.createObjectURL(blob), size: blob.size };
    cache.set(frame.offset, image);
    total += image.size;
    for (const [offset, old] of cache) {
      if (cache.size <= CACHE_COUNT && total <= CACHE_BYTES) break;
      URL.revokeObjectURL(old.url);
      total -= old.size;
      cache.delete(offset);
    }
    return image;
  }

  return {
    timeAt: (seconds: number) => at(index, seconds).time,
    async frameAt(seconds: number, signal: AbortSignal) {
      lifetime.throwIfAborted();
      signal.throwIfAborted();
      pending?.abort();
      const frame = at(index, seconds);
      const cached = cache.get(frame.offset);
      if (cached) {
        cache.delete(frame.offset);
        cache.set(frame.offset, cached);
        return cached;
      }
      const stop = new AbortController();
      pending = stop;
      try {
        return await read(
          frame,
          index.size,
          AbortSignal.any([lifetime, signal, stop.signal, AbortSignal.timeout(PREVIEW_TIMEOUT_MS)]),
        );
      } finally {
        if (pending === stop) pending = null;
      }
    },
  };
}
