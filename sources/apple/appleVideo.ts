import { open as openFile, readdir, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { MusicError } from '../../src/server/musicError.ts';
import { isInteger, isRecord, type MusicRef } from '../../src/server/musicObjects.ts';
import type { MusicSourceVideo, MusicVideoPurpose } from '../../src/server/musicSource.ts';
import {
  MUSIC_VIDEO_DYNAMIC_RANGES,
  type MusicVideoDetails,
  type MusicVideoFormat,
  type MusicVideoInfo,
  type MusicVideoTier,
} from '../../src/server/musicVideo.ts';
import { lostAppleLogin, type AppleAccount } from './appleAccount.ts';
import type { AppleHost } from './appleHost.ts';
import { APPLE_PLATFORM, appleMvIdOf, readAppleVideoInfo } from './appleRecords.ts';
import { openAppleVideoStream, readAppleVideoStreamPlan, untilSignal } from './appleVideoStream.ts';

const VIDEO_ANSWER_TIMEOUT_MS = 190_000;
const READ_CHUNK = 256 * 1024;
const MAX_VIDEO_FILES = 4;
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
const INFO_TTL_MS = 5 * 60_000;
const INFO_KEPT = 32;
/** 打开画面超过这么久时记下各步的耗时，毫秒 */
const SLOW_OPEN_MS = 3000;
const WORKER_VIDEO_FILE = /^(?:video|vstream)-[0-9a-f-]+\.mp4$/i;

interface ParsedMvTier {
  readonly id: number;
  readonly name: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly codecs: string | null;
  readonly frameRate: number | null;
  readonly bandwidth: number | null;
  readonly dynamicRange: (typeof MUSIC_VIDEO_DYNAMIC_RANGES)[number] | null;
}

interface VideoEntry {
  readonly key: string;
  readonly path: string;
  readonly size: number;
  /** 临时文件已占的字节数，省略时与 `size` 相同 */
  readonly stored?: () => number;
  readonly keyframes?: MusicSourceVideo['keyframes'];
  readonly readImpl: (
    start: number,
    end: number,
    readSignal: AbortSignal,
  ) => AsyncIterable<Uint8Array>;
  readonly release?: () => Promise<void>;
  readers: number;
  used: number;
  stale: boolean;
  removed: boolean;
}

export interface AppleVideoOptions {
  readonly host: Pick<AppleHost, 'call'>;
  readonly account: Pick<AppleAccount, 'call' | 'account' | 'sourceAccount'>;
  readonly stateDirectory?: string;
  readonly maxVideoFiles?: number;
  readonly maxVideoBytes?: number;
  readonly fetchRange?: typeof fetch;
}

export interface AppleVideo {
  openVideo(
    ref: MusicRef,
    signal: AbortSignal,
    tier?: number,
    purpose?: MusicVideoPurpose,
  ): Promise<MusicSourceVideo>;
  videoDetails(ref: MusicRef, signal: AbortSignal): Promise<MusicVideoDetails>;
  videoFormat(ref: MusicRef, signal: AbortSignal, tier?: number): Promise<MusicVideoFormat | null>;
  videoTiers(ref: MusicRef, signal: AbortSignal): Promise<readonly MusicVideoTier[]>;
  videoInfo(ref: MusicRef, signal: AbortSignal): Promise<MusicVideoInfo>;
  clear(): void;
  dispose(): Promise<void>;
}

function videoRootOf(stateDirectory: string | undefined): string | null {
  return stateDirectory ? resolve(stateDirectory, 'video') : null;
}

function videoPathOf(root: string | null, path: string): string {
  if (!root) throw new MusicError('settings-unavailable');
  const resolved = resolve(path);
  const within = relative(root, resolved);
  if (!within || within.startsWith('..') || isAbsolute(within))
    throw new MusicError('invalid-upstream');
  return resolved;
}

async function* readDiskRange(
  path: string,
  start: number,
  end: number,
  signal: AbortSignal,
): AsyncIterable<Uint8Array> {
  const handle = await openFile(path, 'r');
  try {
    let position = start;
    while (position <= end) {
      if (signal.aborted) throw new MusicError('cancelled');
      const length = Math.min(READ_CHUNK, end - position + 1);
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      if (bytesRead === 0) break;
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}

function readMvTier(raw: unknown): ParsedMvTier | null {
  if (!isRecord(raw) || !isInteger(raw.id, 1) || typeof raw.name !== 'string' || !raw.name.trim())
    return null;
  const posInt = (value: unknown) => (isInteger(value, 1) ? value : null);
  const posNum = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  const codecs = typeof raw.codecs === 'string' && raw.codecs.trim() ? raw.codecs.trim() : null;
  const dynamicRange = MUSIC_VIDEO_DYNAMIC_RANGES.find((item) => item === raw.dynamicRange) ?? null;
  return {
    id: raw.id,
    name: raw.name.trim(),
    width: posInt(raw.width),
    height: posInt(raw.height),
    codecs,
    frameRate: posNum(raw.frameRate),
    bandwidth: posNum(raw.bandwidth),
    dynamicRange,
  };
}

function pickParsedTier(
  tiers: readonly ParsedMvTier[],
  requested: number | undefined,
): ParsedMvTier | null {
  if (tiers.length === 0) return null;
  if (requested === undefined || requested <= 0) return tiers[0]!;
  return (
    tiers.find((item) => item.id === requested) ??
    tiers.find((item) => item.id < requested) ??
    tiers.at(-1)!
  );
}

async function storefrontOf(
  account: Pick<AppleAccount, 'account'>,
  signal: AbortSignal,
): Promise<string> {
  const state = await account.account(false, signal);
  const value = state.state === 'signed-in' ? state.profile.storefront : undefined;
  return typeof value === 'string' && /^[a-z]{2}$/.test(value) ? value : 'cn';
}

/** 视频路由失败时页面拿不到原因，在后端日志里留一行，问题报告会带上 */
const note = (mvId: string, text: string) => console.warn(`[apple] MV ${mvId} ${text}`);

/** 管理 Apple Music MV 画质档位、信息区与同轨画面流，复用已打开的视频流响应 `<video>` 多次范围请求 */
export function createAppleVideo(options: AppleVideoOptions): AppleVideo {
  const { host, account } = options;
  const videoRoot = videoRootOf(options.stateDirectory);
  const maxVideoFiles = options.maxVideoFiles ?? MAX_VIDEO_FILES;
  const maxVideoBytes = options.maxVideoBytes ?? MAX_VIDEO_BYTES;
  const fetchRange = options.fetchRange ?? fetch;
  const lifetime = new AbortController();
  const entries = new Map<string, VideoEntry>();
  /** 同一地址后续的范围请求必须沿用首次选定的文件，不能随档位清单过期而换源 */
  const aliases = new Map<string, VideoEntry>();
  let session = new AbortController();
  const opening = new Map<
    string,
    { stop: AbortController; task: Promise<VideoEntry>; waiters: number }
  >();
  const tierCache = new Map<
    string,
    { readonly at: number; readonly value: Promise<readonly ParsedMvTier[]> }
  >();
  let clock = 0;
  let cleaned: Promise<void> | null = null;

  function requireMvId(ref: MusicRef): string {
    if (ref.platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    const mvId = appleMvIdOf(ref.id);
    if (!mvId) throw new MusicError('unsupported');
    return mvId;
  }

  function cleanResidue(): Promise<void> {
    cleaned ??= (async () => {
      if (!videoRoot) return;
      const names = await readdir(videoRoot).catch(() => [] as string[]);
      await Promise.all(
        names
          .filter((name) => WORKER_VIDEO_FILE.test(name))
          .map((name) => rm(join(videoRoot, name), { force: true }).catch(() => {})),
      );
    })();
    return cleaned;
  }

  function removeEntry(entry: VideoEntry): void {
    if (entry.removed) return;
    entry.removed = true;
    if (entries.get(entry.key) === entry) entries.delete(entry.key);
    for (const [name, target] of aliases) if (target === entry) aliases.delete(name);
    if (entry.release) void entry.release().catch(() => {});
    else void rm(entry.path, { force: true }).catch(() => {});
  }

  function prune(fresh?: VideoEntry): void {
    for (const entry of [...entries.values()]) {
      if (entry.stale && entry.readers === 0) removeEntry(entry);
    }
    let totalBytes = 0;
    const storedOf = (entry: VideoEntry) => entry.stored?.() ?? entry.size;
    for (const entry of entries.values()) totalBytes += storedOf(entry);
    if (entries.size <= maxVideoFiles && totalBytes <= maxVideoBytes) return;
    const idle = [...entries.values()]
      .filter((entry) => entry !== fresh && entry.readers === 0)
      .sort((a, b) => a.used - b.used);
    for (const entry of idle) {
      if (entries.size <= maxVideoFiles && totalBytes <= maxVideoBytes) break;
      totalBytes -= storedOf(entry);
      removeEntry(entry);
    }
  }

  function clear(): void {
    session.abort();
    session = new AbortController();
    tierCache.clear();
    aliases.clear();
    opening.clear();
    for (const entry of entries.values()) entry.stale = true;
    prune();
  }

  function fetchTiers(mvId: string): Promise<readonly ParsedMvTier[]> {
    const now = Date.now();
    const hit = tierCache.get(mvId);
    if (hit && now - hit.at < INFO_TTL_MS) return hit.value;
    const pending = (async () => {
      const raw = await account.call(
        'mv-info',
        { id: mvId },
        AbortSignal.any([lifetime.signal, session.signal]),
      );
      if (!isRecord(raw) || !Array.isArray(raw.tiers)) throw new MusicError('invalid-upstream');
      const tiers: ParsedMvTier[] = [];
      for (const item of raw.tiers) {
        const parsed = readMvTier(item);
        if (parsed) tiers.push(parsed);
      }
      return tiers;
    })();
    tierCache.delete(mvId);
    tierCache.set(mvId, { at: now, value: pending });
    pending.catch(() => {
      if (tierCache.get(mvId)?.value === pending) tierCache.delete(mvId);
    });
    for (const old of tierCache.keys()) if (tierCache.size > INFO_KEPT) tierCache.delete(old);
    return pending;
  }

  async function openFresh(
    key: string,
    mvId: string,
    tier: number | undefined,
    signal: AbortSignal,
    sessionSignal: AbortSignal,
  ): Promise<VideoEntry> {
    await cleanResidue();
    if (signal.aborted) throw new MusicError('cancelled');
    const input = tier !== undefined ? { id: mvId, tier } : { id: mvId };
    if (videoRoot) {
      const asked = Date.now();
      let planRaw: unknown;
      try {
        planRaw = await account.call('mv-video-stream', input, signal);
      } catch (error) {
        if (!signal.aborted && lostAppleLogin(account, error)) clear();
        if (!(error instanceof MusicError) || error.code !== 'unsupported') throw error;
      }
      if (signal.aborted) throw new MusicError('cancelled');
      if (planRaw !== undefined) {
        const plan = readAppleVideoStreamPlan(planRaw);
        const planned = Date.now();
        if (plan) {
          const streamed = await openAppleVideoStream(
            plan,
            videoRoot,
            signal,
            sessionSignal,
            fetchRange,
          );
          if (streamed) {
            const done = Date.now();
            if (done - asked > SLOW_OPEN_MS)
              note(
                mvId,
                `画面打开较慢：取计划 ${planned - asked} ms，取首组画面 ${done - planned} ms`,
              );
            const entry: VideoEntry = {
              key,
              path: streamed.path,
              size: streamed.size,
              stored: streamed.stored,
              keyframes: streamed.keyframes,
              readImpl: (start, end, readSignal) => streamed.read(start, end, readSignal),
              release: streamed.close,
              readers: 0,
              used: ++clock,
              stale: false,
              removed: false,
            };
            return entry;
          }
        }
      }
    }

    if (signal.aborted) throw new MusicError('cancelled');
    note(mvId, '画面不能分片读取，改为整份下载');
    let raw: unknown;
    try {
      raw = await account.call('mv-video', input, signal, VIDEO_ANSWER_TIMEOUT_MS);
    } catch (error) {
      if (!signal.aborted && lostAppleLogin(account, error)) clear();
      throw error;
    }
    if (!isRecord(raw) || typeof raw.path !== 'string' || !raw.path)
      throw new MusicError('invalid-upstream');
    const path = videoPathOf(videoRoot, raw.path);
    const info = await stat(path);
    if (!info.isFile() || info.size <= 0) throw new MusicError('invalid-upstream');
    const entry: VideoEntry = {
      key,
      path,
      size: info.size,
      readImpl: (start, end, readSignal) => readDiskRange(path, start, end, readSignal),
      readers: 0,
      used: ++clock,
      stale: false,
      removed: false,
    };
    return entry;
  }

  async function openVideo(
    ref: MusicRef,
    signal: AbortSignal,
    tier?: number,
    purpose?: MusicVideoPurpose,
  ): Promise<MusicSourceVideo> {
    const mvId = requireMvId(ref);
    if (tier !== undefined && !isInteger(tier, 1)) throw new MusicError('invalid-request');
    const sessionSignal = AbortSignal.any([lifetime.signal, session.signal]);
    const scope = AbortSignal.any([sessionSignal, signal]);
    if (scope.aborted) throw new MusicError('cancelled');

    // 自动档无需等待详情。手选档按清单归到实际画质，最高档和自动档共用同一份文件
    const preview = purpose === 'preview';
    const requested = `${mvId}:${tier ?? 0}`;
    let key = requested;
    let cached = aliases.get(requested) ?? entries.get(requested);
    // 预览不另开文件，画面正在打开时等它
    if (preview && (!cached || cached.stale) && !opening.size) throw new MusicError('unsupported');
    if ((!cached || cached.stale) && tier !== undefined) {
      const tiers = await untilSignal(fetchTiers(mvId), scope).catch((error: unknown) => {
        if (
          scope.aborted ||
          (error instanceof MusicError &&
            (error.code === 'authentication' || error.code === 'rate-limited'))
        )
          throw error;
        return [];
      });
      const choice = pickParsedTier(tiers, tier);
      if (choice) key = `${mvId}:${choice.id === tiers[0]?.id ? 0 : choice.id}`;
      cached = entries.get(key);
    }
    if (scope.aborted) throw new MusicError('cancelled');
    if (preview && (!cached || cached.stale) && !opening.has(key))
      throw new MusicError('unsupported');
    const entry =
      cached && !cached.stale ? cached : await joinOpening(key, mvId, tier, scope, sessionSignal);
    if (scope.aborted) throw new MusicError('cancelled');
    if (entry.removed || entry.stale) throw new MusicError('upstream-unavailable');
    entry.used = ++clock;
    aliases.delete(requested);
    if (requested !== entry.key) {
      aliases.set(requested, entry);
      for (const name of aliases.keys()) if (aliases.size > INFO_KEPT) aliases.delete(name);
    }

    return {
      size: entry.size,
      ...(preview ? { keyframes: entry.keyframes } : {}),
      async *read(start, end, readSignal) {
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start)
          throw new MusicError('invalid-request');
        const stop = AbortSignal.any([sessionSignal, readSignal]);
        if (stop.aborted) throw new MusicError('cancelled');
        if (entry.removed || entry.stale) throw new MusicError('upstream-unavailable');
        entry.readers += 1;
        entry.used = ++clock;
        try {
          yield* entry.readImpl(Math.min(start, entry.size), Math.min(end, entry.size - 1), stop);
        } catch (error) {
          if (!stop.aborted && !preview) entry.stale = true;
          if (error instanceof MusicError) throw error;
          throw new MusicError('upstream-unavailable');
        } finally {
          entry.readers -= 1;
          entry.used = ++clock;
          if (entry.stale && !entry.readers) removeEntry(entry);
          prune();
        }
      },
    };
  }

  /** 浏览器可能并发读头尾或改发另一段范围。只有所有等待者离开才撤销这次打开 */
  async function joinOpening(
    key: string,
    mvId: string,
    tier: number | undefined,
    scope: AbortSignal,
    sessionSignal: AbortSignal,
  ): Promise<VideoEntry> {
    let job = opening.get(key);
    if (!job) {
      const stop = new AbortController();
      const signal = AbortSignal.any([stop.signal, sessionSignal]);
      const task = openFresh(key, mvId, tier, signal, sessionSignal)
        .then((entry) => {
          if (signal.aborted) {
            removeEntry(entry);
            throw new MusicError('cancelled');
          }
          entries.set(key, entry);
          prune(entry);
          return entry;
        })
        .catch((error: unknown) => {
          if (!signal.aborted)
            note(mvId, `画面打不开：${error instanceof MusicError ? error.code : String(error)}`);
          throw error;
        })
        .finally(() => {
          if (opening.get(key)?.stop === stop) opening.delete(key);
        });
      job = { stop, task, waiters: 0 };
      opening.set(key, job);
    }
    job.waiters += 1;
    try {
      return await untilSignal(job.task, scope);
    } finally {
      job.waiters -= 1;
      if (!job.waiters && opening.get(key) === job) {
        opening.delete(key);
        job.stop.abort();
      }
    }
  }

  async function videoDetails(ref: MusicRef, signal: AbortSignal): Promise<MusicVideoDetails> {
    requireMvId(ref);
    if (signal.aborted) throw new MusicError('cancelled');
    return { chapters: [], chapterAuthor: null, subtitles: [], subtitlesNeedLogin: false };
  }

  async function videoTiers(
    ref: MusicRef,
    signal: AbortSignal,
  ): Promise<readonly MusicVideoTier[]> {
    const mvId = requireMvId(ref);
    const tiers = await untilSignal(fetchTiers(mvId), signal);
    return tiers.map((item) => ({ id: item.id, name: item.name, locked: null }));
  }

  async function videoFormat(
    ref: MusicRef,
    signal: AbortSignal,
    tier?: number,
  ): Promise<MusicVideoFormat | null> {
    const mvId = requireMvId(ref);
    if (tier !== undefined && !isInteger(tier, 1)) throw new MusicError('invalid-request');
    const tiers = await untilSignal(fetchTiers(mvId), signal);
    const chosen = pickParsedTier(tiers, tier);
    if (!chosen) return null;
    return {
      codecs: chosen.codecs,
      width: chosen.width,
      height: chosen.height,
      frameRate: chosen.frameRate,
      bitrate: chosen.bandwidth,
      dynamicRange: chosen.dynamicRange,
      tier: { id: chosen.id, name: chosen.name },
    };
  }

  async function videoInfo(ref: MusicRef, signal: AbortSignal): Promise<MusicVideoInfo> {
    const mvId = requireMvId(ref);
    const storefront = await storefrontOf(account, signal);
    const raw = await host.call('details', { kind: 'music-videos', id: mvId, storefront }, signal);
    const parsed = readAppleVideoInfo(raw);
    if (!parsed) throw new MusicError('invalid-upstream');
    return parsed;
  }

  return {
    openVideo,
    videoDetails,
    videoFormat,
    videoTiers,
    videoInfo,
    clear,
    async dispose() {
      lifetime.abort();
      tierCache.clear();
      aliases.clear();
      const pending = [...opening.values()].map((job) => job.task);
      opening.clear();
      await Promise.allSettled(pending);
      const closing = [...entries.values()].flatMap((entry) =>
        entry.release ? [entry.release().catch(() => {})] : [],
      );
      entries.clear();
      await Promise.all(closing);
      if (!videoRoot) return;
      await rm(videoRoot, { recursive: true, force: true }).catch(() => {});
    },
  };
}
