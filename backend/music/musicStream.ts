import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  MUSIC_FAILURE_CODES,
  MUSIC_FAILURE_LIMIT,
  type MusicFailureCode,
  type MusicResource,
  type MusicStreamFailure,
  type MusicStreamFailures,
  type MusicStreamSource,
} from '../../src/server/musicProtocol.ts';
import {
  isMvTrack,
  isRecord,
  MUSIC_PLATFORMS,
  type MusicPlatform,
  type MusicQuality,
  type MusicRef,
} from '../../src/server/musicObjects.ts';
import { readStreamRoute, type AudioRequest } from '../../src/server/onlineAddress.ts';
import { AUDIO_TYPES, createAudioFiles, audioFileKey } from './audioFiles.ts';
import { createLocalTracks, qualityRank } from './localTracks.ts';
import { prepareGainFile, type GainCache } from './m4aReplayGain.ts';
import type {
  MusicSource,
  MusicSourceBytes,
  MusicSourceVideo,
  MusicVideoPurpose,
} from '../../src/server/musicSource.ts';
import { MusicError } from '../../src/server/musicError.ts';
import { rangeOf } from './byteRange.ts';
import { createMvStartup, type MvOpening } from './mvStartup.ts';
import { createSilence } from './silence.ts';
import { answerCheck } from './streamCheck.ts';
import type { SharedDownloads } from './sharedDownload.ts';
import type { TrackDirectory } from './trackBuffer.ts';
import { createTrackHold, type HoldOpener } from './trackHold.ts';
import { openUpstream } from './upstreamOpen.ts';

// 播放器按 Content-Type 选解码器，不按内容识别：fb2k 收到 audio/mpeg 就当 MP3 解，FLAC 只放出开头一点就被跳过
// 网易云的 CDN 把 FLAC 也标成 audio/mpeg，所以不用上游的类型，按取地址报告的实际档位给
const QUALITY_TYPES: Readonly<Record<MusicQuality, string>> = {
  '128k': 'audio/mpeg',
  '320k': 'audio/mpeg',
  flac: 'audio/flac',
  flac24bit: 'audio/flac',
};

// 网易云的地址取到后 10～30 分钟内失效。超过 2 分钟就重新取，暂停或拖动后再读也能拿到新地址
const FRESH_MS = 2 * 60_000;
const MAX_RESOLVING = 4;
/** MV 取地址时用的档位：MV 的声音只有一档，包不看它 */
const MV_QUALITY: MusicQuality = '128k';
// 一首歌最多尝试几个音源
const MAX_ATTEMPTS = 4;
// 上游中途断开后，等这么久再续传，毫秒。连续失败超过这几次就结束响应，转发出数据后重新计数
const RESUME_DELAYS_MS = [500, 1000, 2000];
const VIDEO_ROUTE = /^\/music\/video\/([a-z]{2})\/([A-Za-z0-9_-]{1,64})\.mp4$/;
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+|\*)$/;

/** 上游一次应答覆盖的字节段，两端都含。长度未知时 `end` 与 `total` 为 null */
interface Span {
  readonly start: number;
  readonly end: number | null;
  readonly total: number | null;
}

/** 416 和没有可读 Content-Range 的 206 返回 null：不知道从哪里接着要，不能续传 */
function spanOf(response: IncomingMessage): Span | null {
  if (response.statusCode === 200) {
    const length = Number(response.headers['content-length']);
    return Number.isSafeInteger(length) && length >= 0
      ? { start: 0, end: length - 1, total: length }
      : { start: 0, end: null, total: null };
  }
  const match = CONTENT_RANGE.exec(response.headers['content-range'] ?? '');
  if (response.statusCode !== 206 || !match) return null;
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: match[3] === '*' ? null : Number(match[3]),
  };
}

export interface MusicStreamOptions {
  /** 大文件预取使用的临时目录，准备失败时直接读取来源 */
  readonly holdDirectory?: TrackDirectory;
  readonly appleDynamics?: GainCache;
  /** `exclude` 是这次打开里已经试过、地址打不开的音源名；只有给出 `sourceName` 的来源会被换掉 */
  readonly resolve: (
    ref: MusicRef,
    quality: MusicQuality,
    signal: AbortSignal,
    exclude?: readonly string[],
  ) => Promise<MusicResource>;
  /** 提供这个平台的来源信任的源：与它同源的地址不受内网限制 */
  readonly trustedOrigin: (platform: MusicPlatform) => string | null;
  /** 带音源名的地址打开后回报能不能播 */
  readonly played?: (platform: MusicPlatform, sourceName: string, playable: boolean) => void;
  /** 直接交出音频文件的来源；`owns` 为 false 的平台照旧取地址转发 */
  readonly files?: {
    owns(platform: MusicPlatform): boolean;
    readonly open: NonNullable<MusicSource['open']>;
  };
  /** 同轨画面的视频流；`tier` 是视频路由查询串里的档位 */
  readonly openVideo?: (
    ref: MusicRef,
    signal: AbortSignal,
    tier?: number,
    purpose?: MusicVideoPurpose,
  ) => Promise<MusicSourceVideo>;
  /** 曲目在平台上有哪几档，不知道时答空数组；用来判断已下载的文件是否已是最高的一档 */
  readonly offered?: (ref: MusicRef) => readonly MusicQuality[];
  /** 平台标的整曲响度（LUFS）与真峰值（dBTP），用来给没写曲目增益的已下载文件补上增益；没有时答 null */
  readonly loudness?: (ref: MusicRef, signal: AbortSignal) => Promise<unknown>;
  /** MV 的音频路由与视频路由读同一份下载；没给时 MV 照普通曲目转发 */
  readonly shared?: SharedDownloads;
}

/** 包抛出的 `MusicError` 是另一份类的实例，按 `code` 认；认不出的按上游不可用记 */
function failureCode(error: unknown): MusicFailureCode {
  if (error instanceof MusicError) return error.code;
  const code = isRecord(error) ? error.code : undefined;
  return MUSIC_FAILURE_CODES.find((item) => item === code) ?? 'upstream-unavailable';
}

export function startMusicStream(options: MusicStreamOptions) {
  const lifetime = new AbortController();
  const hold = createTrackHold(options.holdDirectory);
  const mvStartup = createMvStartup();
  const silence = createSilence();
  // 视频路由的令牌，每次启动另取；页面经管理路由拿到带令牌的路径
  const videoKey = randomBytes(16).toString('hex');
  const cache = new Map<
    string,
    { readonly at: number; readonly resource: Promise<MusicResource> }
  >();
  let resolving = 0;
  const waiting: (() => void)[] = [];
  const failureLog: MusicStreamFailure[] = [];
  const sourceLog: MusicStreamSource[] = [];
  /** 最近一次打开时读的是第三方补全的地址或本地文件的曲目，键是 `平台/ID` */
  const marked = new Set<string>();
  let latest = 0;

  function next(): { readonly seq: number; readonly at: number } {
    const at = Date.now();
    latest = Math.max(at, latest + 1);
    return { seq: latest, at };
  }

  function logFailure(ref: MusicRef, code: MusicFailureCode): void {
    failureLog.push({ ...next(), ref, code });
    if (failureLog.length > MUSIC_FAILURE_LIMIT) failureLog.shift();
  }

  /**
   * 补全的与读本地文件的每次都记，页面刷新后再播放也能认出。平台自己的地址只在上一次不是它时才记，
   * 避免入队时每首都记一条
   */
  function logSource(ref: MusicRef, unblocked: boolean, local = false): void {
    const key = `${ref.platform}/${ref.id}`;
    if (!unblocked && !local && !marked.delete(key)) return;
    if (unblocked || local) marked.add(key);
    sourceLog.push({ ...next(), ref, unblocked, ...(local && { local: true }) });
    if (sourceLog.length > MUSIC_FAILURE_LIMIT) sourceLog.shift();
  }

  /**
   * fb2k 每入队一首就打开一次地址。限制同时取地址的数量，避免一次入队很多首时被平台限流。
   * 排队的后到先取：刚点的曲目排在批量入队的探测之前
   */
  async function limited<T>(task: () => Promise<T>): Promise<T> {
    if (resolving >= MAX_RESOLVING) await new Promise<void>((resume) => waiting.push(resume));
    resolving += 1;
    try {
      return await task();
    } finally {
      resolving -= 1;
      waiting.pop()?.();
    }
  }

  const cacheKey = (ref: MusicRef, quality: MusicQuality) => audioFileKey({ ref, quality });

  /**
   * 同一首同一档位同时打开多次只取一次；取地址失败的不留在缓存里
   * `stale` 是续传时已经断过的那次结果，缓存里还是它就重取
   */
  function resolve(
    ref: MusicRef,
    quality: MusicQuality,
    stale?: Promise<MusicResource>,
    exclude: readonly string[] = [],
  ): Promise<MusicResource> {
    const key = cacheKey(ref, quality);
    const now = Date.now();
    for (const [old, entry] of cache) if (now - entry.at >= FRESH_MS) cache.delete(old);
    const hit = cache.get(key);
    if (hit && hit.resource !== stale) return hit.resource;
    const resource = limited(() => options.resolve(ref, quality, lifetime.signal, exclude));
    cache.set(key, { at: now, resource });
    resource.catch(() => {
      if (cache.get(key)?.resource === resource) cache.delete(key);
    });
    return resource;
  }

  const open = (
    platform: MusicPlatform,
    address: string,
    range: string | undefined,
    signal: AbortSignal,
  ) => openUpstream(address, range, signal, options.trustedOrigin(platform));

  /**
   * 取地址并打开。lxserver 的音源只要拼出地址就算成功，不核对地址能不能播，所以打不开时
   * 把这个音源排除、重新取一次，最多试 `MAX_ATTEMPTS` 个。没报音源名的来源不换，照原样失败
   */
  async function openSource(
    ref: MusicRef,
    quality: MusicQuality,
    range: string | undefined,
    signal: AbortSignal,
  ) {
    const tried: string[] = [];
    let resource = resolve(ref, quality);
    for (let attempt = 1; ; attempt += 1) {
      let found: MusicResource;
      try {
        found = await resource;
      } catch (error) {
        // 换了音源之后取不到地址，是候选用完了，对外仍是地址打不开
        if (attempt > 1 && !signal.aborted) throw new MusicError('unplayable');
        throw error;
      }
      signal.throwIfAborted();
      logSource(ref, found.unblocked);
      let failure: unknown;
      try {
        const upstream = await open(ref.platform, found.url, range, signal);
        const status = upstream.statusCode ?? 502;
        if (status === 200 || status === 206 || status === 416) {
          if (found.sourceName) options.played?.(ref.platform, found.sourceName, true);
          return { resource, found, upstream };
        }
        upstream.resume();
        failure = new MusicError('unplayable');
      } catch (error) {
        signal.throwIfAborted();
        failure = error;
      }
      if (!found.sourceName) throw failure;
      // 打不开的地址不留在缓存里，fb2k 重试时也不会再拿到它
      const key = cacheKey(ref, quality);
      if (cache.get(key)?.resource === resource) cache.delete(key);
      options.played?.(ref.platform, found.sourceName, false);
      if (attempt >= MAX_ATTEMPTS) throw failure;
      tried.push(found.sourceName);
      resource = resolve(ref, quality, undefined, [...tried]);
    }
  }

  /** 预取整首音频时从 `offset` 起读，应答没从 `offset` 接上或总长未知时答 null */
  async function openFrom(
    ref: MusicRef,
    quality: MusicQuality,
    offset: number,
    signal: AbortSignal,
  ): ReturnType<HoldOpener> {
    const { upstream, found } = await openSource(
      ref,
      quality,
      offset > 0 ? `bytes=${offset}-` : undefined,
      signal,
    );
    const span = spanOf(upstream);
    if (
      span?.start !== offset ||
      span.total === null ||
      upstream.statusCode !== (offset > 0 ? 206 : 200)
    ) {
      upstream.destroy();
      return null;
    }
    const { actualQuality } = found;
    return {
      body: upstream,
      total: span.total,
      type: actualQuality === null ? null : QUALITY_TYPES[actualQuality],
    };
  }

  async function serve(
    request: IncomingMessage,
    response: ServerResponse,
    ref: MusicRef,
    quality: MusicQuality,
  ): Promise<void> {
    // 预取和分析共用下载结果。未留存的范围直接向上游读取
    const key = cacheKey(ref, quality);
    if (hold.has(key) && (await hold.serve(key, request, response))) return;
    const client = new AbortController();
    const stop = () => client.abort();
    response.once('close', stop);
    const signal = AbortSignal.any([lifetime.signal, client.signal]);
    try {
      const opened = await openSource(ref, quality, request.headers.range, signal);
      const { upstream } = opened;
      let { resource } = opened;
      const status = upstream.statusCode ?? 502;
      // 实际档位未知（解灰、音源脚本没报）时不给类型，播放器按内容识别
      const { actualQuality } = opened.found;
      const contentType = actualQuality === null ? null : QUALITY_TYPES[actualQuality];
      response.writeHead(status, {
        ...(contentType ? { 'Content-Type': contentType } : {}),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        ...(upstream.headers['content-length']
          ? { 'Content-Length': upstream.headers['content-length'] }
          : {}),
        ...(upstream.headers['content-range']
          ? { 'Content-Range': upstream.headers['content-range'] }
          : {}),
      });
      const span = spanOf(upstream);
      if (!span) {
        await pipeline(upstream, response, { signal });
        return;
      }
      // 上游中途断开时重新取地址，从已转发的字节处接着要；新应答必须正好接上，否则算一次失败
      let body: IncomingMessage | null = upstream;
      let sent = 0;
      for (let failures = 0; ;) {
        try {
          if (!body) {
            resource = resolve(ref, quality, resource);
            const offset = span.start + sent;
            body = await open(
              ref.platform,
              (await resource).url,
              `bytes=${offset}-${span.end ?? ''}`,
              signal,
            );
            const next = spanOf(body);
            if (
              body.statusCode !== 206 ||
              next?.start !== offset ||
              (span.end !== null && next.end !== span.end) ||
              (span.total !== null && next.total !== span.total)
            ) {
              body.destroy();
              throw new MusicError('unplayable');
            }
          }
          for await (const chunk of body) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
            failures = 0;
            sent += bytes.length;
            if (!response.write(bytes)) await once(response, 'drain', { signal });
          }
          if (span.end === null || sent > span.end - span.start) break;
        } catch {
          signal.throwIfAborted();
        }
        body = null;
        if (failures >= RESUME_DELAYS_MS.length) throw new MusicError('upstream-unavailable');
        await delay(RESUME_DELAYS_MS[failures], undefined, { signal });
        failures += 1;
      }
      response.end();
    } catch (error) {
      if (signal.aborted) return void response.destroy();
      logFailure(ref, error instanceof MusicError ? error.code : 'upstream-unavailable');
      if (response.headersSent) response.destroy();
      else silence.start(key, request, response);
    } finally {
      response.off('close', stop);
    }
  }

  /** 由取地址的包提供的 MV：音视频同在一个 MP4，两条路由共用一份下载。自己交出文件的包照常处理 */
  const sharesVideo = (ref: MusicRef) =>
    isMvTrack(ref) && options.shared !== undefined && options.files?.owns(ref.platform) !== true;

  function openShared(ref: MusicRef): Promise<MusicSourceBytes> {
    const shared = options.shared;
    if (!shared) return Promise.reject(new MusicError('unsupported'));
    let last: Promise<MusicResource> | undefined;
    return shared.open(`${ref.platform}/${ref.id}`, {
      resolve: (stale) => (last = resolve(ref, MV_QUALITY, stale ? last : undefined)),
      open: (url, range, signal) => open(ref.platform, url, range, signal),
    });
  }

  const files = createAudioFiles((input, stop) =>
    limited(async () => {
      const { ref, quality, mix } = input;
      const signal = AbortSignal.any([lifetime.signal, stop]);
      if (signal.aborted) throw new MusicError('cancelled');
      if (!options.files) throw new MusicError('unsupported');
      const file = await options.files.open(ref, quality, signal, mix);
      if (signal.aborted) throw new MusicError('cancelled');
      return input.loudness && options.appleDynamics
        ? prepareGainFile(file, input, options.appleDynamics, signal)
        : file;
    }),
  );
  const { openFile, forgetFile } = files;

  const locals = createLocalTracks(
    options.offered ?? (() => []),
    async (ref) => options.loudness?.(ref, lifetime.signal) ?? null,
  );

  /** 平台现在给这次请求的音频是否好于 `held`。第三方补全的不算，打不开时抛出 */
  async function beats(input: AudioRequest, held: MusicQuality): Promise<boolean> {
    const { ref, quality } = input;
    let actual: MusicQuality | null;
    if (options.files?.owns(ref.platform))
      actual = (await openFile(input, lifetime.signal, true)).actualQuality;
    else {
      const { found, upstream } = await openSource(ref, quality, 'bytes=0-1', lifetime.signal);
      upstream.destroy();
      if (found.unblocked) return false;
      actual = found.actualQuality;
    }
    return actual === null || qualityRank(actual) > qualityRank(held);
  }

  const pickLocal = (input: AudioRequest, choose: { fresh?: boolean; resumed?: boolean } = {}) =>
    locals.pick(input, { ...choose, beats: (held) => beats(input, held) });

  /** 用已下载的文件应答；应当用平台的音频时答 false，响应还没有写 */
  async function serveLocal(
    request: IncomingMessage,
    response: ServerResponse,
    input: AudioRequest,
  ): Promise<boolean> {
    const { ref } = input;
    const resumed = /^bytes=0*[1-9]/.test(request.headers.range ?? '');
    const failed = (error: unknown) => logFailure(ref, failureCode(error));
    try {
      const file = await pickLocal(input, { resumed });
      if (response.destroyed) return true;
      if (!file) return false;
      if (!resumed) logSource(ref, false, true);
      await serveFile(request, response, file.type, async () => file, failed);
    } catch (error) {
      failed(error);
      response.writeHead(502, { 'Cache-Control': 'no-store' });
      response.end();
    }
    return true;
  }

  /**
   * 包直接交出的文件按 `HoldOpener` 的样子打开，从 `offset` 读到末尾，供预取和分析共用。
   * 读不下去时丢弃这次打开，下次重新打开
   */
  async function openHeld(input: AudioRequest, type: string, offset: number, signal: AbortSignal) {
    const key = audioFileKey(input);
    const opening = openFile(input, signal);
    const file = await opening;
    async function* reading() {
      try {
        yield* file.read(offset, file.size - 1, signal);
      } catch (error) {
        if (!signal.aborted) forgetFile(key, opening);
        throw error;
      }
    }
    return { body: Readable.from(reading()), total: file.size, type, gainSlot: file.gainSlot };
  }

  /** 读到首个非空字节块才发响应头。文件失效时仍能按新文件的长度重新计算 Range */
  async function sendFile(
    request: IncomingMessage,
    response: ServerResponse,
    type: string,
    file: MusicSourceBytes,
    signal: AbortSignal,
  ): Promise<void> {
    const range = rangeOf(request.headers.range, file.size);
    if (range === 416) {
      response.writeHead(416, {
        'Content-Range': `bytes */${file.size}`,
        'Cache-Control': 'no-store',
      });
      response.end();
      return;
    }
    const { start, end } = range ?? { start: 0, end: file.size - 1 };
    let remaining = end - start + 1;
    for await (const chunk of file.read(start, end, signal)) {
      signal.throwIfAborted();
      if (!chunk.byteLength) continue;
      if (chunk.byteLength > remaining) throw new MusicError('invalid-upstream');
      if (!response.headersSent) {
        response.writeHead(range ? 206 : 200, {
          'Content-Type': type,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          'Content-Length': remaining,
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${file.size}` } : {}),
        });
      }
      remaining -= chunk.byteLength;
      if (!response.write(chunk)) await once(response, 'drain', { signal });
    }
    if (remaining) throw new MusicError('upstream-unavailable');
    response.end();
  }

  /** 沿用视频路由的令牌与档位。只允许取索引或完整的一帧，写错范围不能退回整段视频 */
  async function previewRange(
    request: IncomingMessage,
    response: ServerResponse,
    file: MusicSourceVideo,
  ): Promise<boolean> {
    const index = await file.keyframes?.();
    if (response.destroyed) return false;
    response.setHeader('Cache-Control', 'no-store');
    if (!index || index.size !== file.size) {
      response.writeHead(204);
      response.end();
      return false;
    }
    const range = request.headers.range;
    if (range === undefined) {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(index));
      return false;
    }
    if (
      !index.frames.some(({ offset, size }) => range === `bytes=${offset}-${offset + size - 1}`)
    ) {
      response.writeHead(416, { 'Content-Range': `bytes */${file.size}` });
      response.end();
      return false;
    }
    response.setHeader('Access-Control-Expose-Headers', 'Content-Range');
    return true;
  }

  /** 包的临时文件可能比后端的打开记录更早淘汰。仅在还没发出数据时重开一次，避免拼接不同版本的文件 */
  async function serveFile(
    request: IncomingMessage,
    response: ServerResponse,
    type: string,
    open: (signal: AbortSignal) => Promise<MusicSourceBytes>,
    failed: (error: unknown) => void,
    {
      key,
      preview,
      start,
      silent,
    }: { key?: string; preview?: boolean; start?: MvOpening; silent?: string } = {},
  ): Promise<void> {
    const client = start?.client ?? new AbortController();
    const stop = () => client.abort();
    response.once('close', stop);
    const signal = AbortSignal.any([lifetime.signal, client.signal]);
    try {
      const reused = key === undefined ? undefined : files.cached(key);
      let carried = start?.pending;
      for (;;) {
        if (signal.aborted) return;
        const opening = carried ?? open(signal);
        carried = undefined;
        const file = start
          ? await mvStartup.wait(start, opening, signal, response, stop)
          : await opening;
        if (!file || signal.aborted || (preview && !(await previewRange(request, response, file))))
          return;
        try {
          await sendFile(request, response, type, file, signal);
          return;
        } catch (error) {
          if (signal.aborted) return;
          if (key !== undefined) forgetFile(key, opening);
          if (
            reused !== opening ||
            response.headersSent ||
            failureCode(error) !== 'upstream-unavailable'
          )
            throw error;
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      failed(error);
      if (start) client.abort();
      if (!response.headersSent && silent !== undefined) silence.start(silent, request, response);
      else if (!response.headersSent) {
        const status = preview && failureCode(error) === 'unsupported' ? 204 : 502;
        response.writeHead(status, { 'Cache-Control': 'no-store' });
        response.end();
      } else response.destroy();
    } finally {
      response.off('close', stop);
    }
  }

  return {
    /**
     * 只认 GET 与 HEAD；路径形如 `/music/stream/<平台>/<曲目 ID>.<扩展名>?q=<档位>`
     * HEAD 加 `hold=1` 时预取整首，供播放和整轨分析共用。加 `hold=open` 时只预先打开文件。
     * 加 `hold=check` 时等打开有了结果才应答，见 `answerCheck`。GET 打不开时答静音，见 `createSilence`
     */
    handle(request: IncomingMessage, response: ServerResponse): void {
      request.resume();
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const route = readStreamRoute(url, request.method);
      if (!route) {
        response.writeHead(404, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      const { ref, quality, extension, mode, resume, mix } = route;
      const { platform } = ref;
      const type = AUDIO_TYPES[extension];
      const direct = options.files?.owns(platform) === true;
      const mv = sharesVideo(ref);
      const key = audioFileKey(route);
      if (request.method === 'GET' && silence.repeat(key, request, response)) return;
      const start =
        direct &&
        platform === 'am' &&
        isMvTrack(ref) &&
        extension === 'm4a' &&
        request.method === 'GET'
          ? mvStartup.take(`${url.pathname}?q=${quality}`, resume)
          : undefined;
      if ((resume !== null && !start) || ((mix || route.loudness) && !direct)) {
        response.writeHead(404, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      if (mode === 'check') {
        const opening = async (signal: AbortSignal) => {
          const local = locals.has(route) && (await pickLocal(route, { fresh: true }));
          if (!local && direct) await openFile(route, signal, true);
          else if (!local && !hold.has(key))
            (await openSource(ref, quality, 'bytes=0-1', signal)).upstream.destroy();
          silence.forget(key);
        };
        void answerCheck(response, lifetime.signal, opening, failureCode);
        return;
      }
      if (request.method === 'HEAD') {
        // 包直接交出的文件经包读，其余向上游取。MV 已有音画共享的下载，不再单独预取音频
        const prepare = () => {
          if (mode === 'open' && direct) files.warmFile(route);
          if (mode === '1' && !mv)
            hold.prepare(key, (offset, signal) =>
              direct
                ? openHeld(route, type, offset, signal)
                : openFrom(ref, quality, offset, signal),
            );
        };
        // 选定本地文件时不预取
        if (mode && locals.has(route))
          void pickLocal(route).then((file) => {
            if (!file) prepare();
          });
        else prepare();
        response.writeHead(200, {
          'Content-Type': type,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        });
        response.end();
        return;
      }
      const play = () => {
        if (direct) void playDirect();
        else if (mv)
          void serveFile(
            request,
            response,
            AUDIO_TYPES.m4a,
            () => openShared(ref),
            (error) => logFailure(ref, failureCode(error)),
            { silent: key },
          );
        else void serve(request, response, ref, quality);
      };
      const playDirect = async () => {
        logSource(ref, false);
        // 拖动时先尝试从已下载的部分读取，避免重新向来源请求
        if (!start?.pending && hold.has(key) && (await hold.serve(key, request, response))) return;
        await serveFile(
          request,
          response,
          type,
          (signal) => openFile(route, signal),
          (error) => logFailure(ref, failureCode(error)),
          { key, start, silent: key },
        );
      };
      if (locals.has(route))
        void serveLocal(request, response, route).then((served) => {
          if (!served) play();
        });
      else play();
    },
    /** 登记已下载到本地的文件，见 `LocalMusicFile` */
    useLocalFiles: locals.replace,
    /** 视频路由的路径，选了档时带上档位；ID 放不进路径时为 null */
    videoPath(ref: MusicRef, tier: number | null = null): string | null {
      return /^[A-Za-z0-9_-]{1,64}$/.test(ref.id)
        ? `/music/video/${ref.platform}/${ref.id}.mp4?k=${videoKey}${tier === null ? '' : `&q=${tier}`}`
        : null;
    },
    /**
     * 同轨画面与 MV 的视频流，只认 GET；路径形如 `videoPath` 给出的，令牌不对答 403。
     * 失败不记进音频的失败记录：画面取不到不影响 fb2k 放声音
     */
    video(request: IncomingMessage, response: ServerResponse): void {
      request.resume();
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const match = VIDEO_ROUTE.exec(url.pathname);
      const platform = MUSIC_PLATFORMS.find((item) => item === match?.[1]);
      const key = Buffer.from(url.searchParams.get('k') ?? '');
      const ref = platform && match?.[2] ? { platform, id: match[2] } : null;
      const q = url.searchParams.get('q');
      const tier = q === null ? undefined : /^[1-9]\d{0,5}$/.test(q) ? Number(q) : null;
      const preview = platform === 'am' && url.searchParams.get('preview') === '1';
      const openVideo = options.openVideo;
      const opener =
        tier === null
          ? null
          : ref && sharesVideo(ref)
            ? preview
              ? null
              : () => openShared(ref)
            : ref && openVideo
              ? (signal: AbortSignal) =>
                  openVideo(ref, signal, tier, preview ? 'preview' : undefined)
              : null;
      const keys = [...url.searchParams.keys()];
      if (
        !opener ||
        !url.searchParams.has('k') ||
        keys.length !== (tier === undefined ? 1 : 2) + Number(preview)
      ) {
        response.writeHead(404, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      if (key.length !== videoKey.length || !timingSafeEqual(key, Buffer.from(videoKey))) {
        response.writeHead(403, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      void serveFile(request, response, 'video/mp4', opener, () => undefined, { preview });
    },
    heldDiskBytes: hold.diskBytes,
    clearHeld: hold.clearIdle,
    /** 来源状态改变时，后续请求重新取址和预取 */
    clear(): void {
      mvStartup.clear();
      files.clear();
      cache.clear();
      hold.clear();
      options.shared?.clear();
    },
    sharesVideo,
    audioMix: files.audioMix,
    failures(after: number): MusicStreamFailures {
      return {
        latest,
        items: failureLog.filter((item) => item.seq > after),
        sources: sourceLog.filter((item) => item.seq > after),
      };
    },
    dispose(): void {
      mvStartup.clear();
      files.clear();
      lifetime.abort();
      cache.clear();
      hold.dispose();
    },
  };
}
