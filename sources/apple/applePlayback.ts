import { lstat, open as openFile, readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { MusicError } from '../../src/server/musicError.ts';
import { readAudioMixReport, SPATIAL_MIXES, type SpatialMix } from '../../src/server/musicMix.ts';
import {
  isRecord,
  MUSIC_QUALITIES,
  type MusicQuality,
  type MusicRef,
} from '../../src/server/musicObjects.ts';
import type { MusicSource, MusicSourceFile } from '../../src/server/musicSource.ts';
import { lostAppleLogin, type AppleAccount } from './appleAccount.ts';
import type { AppleHost } from './appleHost.ts';
import { StreamFallbackError } from './appleMp4.ts';
import { APPLE_PLATFORM, appleMvIdOf, isAppleSongId } from './appleRecords.ts';
import {
  openAppleStream,
  readAppleStreamPlan,
  type AlacRepairer,
  type AppleStreamFile,
} from './appleStream.ts';

/** 整轨操作的应答时限，毫秒。下载时每交出一个分片就重新计时 */
const AUDIO_ANSWER_TIMEOUT_MS = 190_000;
const AUDIO_READ_CHUNK = 256 * 1024;
/** 磁盘上同时保留的临时音频上限（容纳 5–10 首 ALAC Hi-Res），超出时按最久未用淘汰空闲文件 */
const MAX_AUDIO_FILES = 16;
const MAX_AUDIO_BYTES = 1024 * 1024 * 1024;
/** 分片播放和下载的单曲输出上限，与播放缓存配额独立 */
const SONG_FILE_BYTES = 1024 ** 3;
const WORKER_AUDIO_FILE = /^(?:audio|stream)-[0-9a-f-]+\.m4a$/i;

interface AudioEntry {
  readonly path: string;
  readonly size: number;
  readonly download: boolean;
  transfer?: AbortController;
  finish?: AppleStreamFile['finishDownload'];
  release?: () => Promise<void>;
  removing?: Promise<void>;
  read: MusicSourceFile['read'] | null;
  readers: number;
  used: number;
  stale: boolean;
}

export interface ApplePlaybackOptions {
  readonly account: AppleAccount;
  readonly host?: Pick<AppleHost, 'call'>;
  readonly stateDirectory?: string;
  readonly maxAudioFiles?: number;
  readonly maxAudioBytes?: number;
  readonly fetchRange?: typeof fetch;
}

export interface ApplePlayback {
  readonly open: NonNullable<MusicSource['open']>;
  clear(): void;
  dispose(): Promise<void>;
}

function audioRootOf(stateDirectory: string | undefined): string | null {
  return stateDirectory ? resolve(stateDirectory, 'audio') : null;
}

function audioPathOf(root: string | null, path: string): string {
  if (!root) throw new MusicError('settings-unavailable');
  const resolved = resolve(path);
  const within = relative(root, resolved);
  if (!within || within.startsWith('..') || isAbsolute(within))
    throw new MusicError('invalid-upstream');
  return resolved;
}

async function* readRange(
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
      const length = Math.min(AUDIO_READ_CHUNK, end - position + 1);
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

/** 管理 Apple Music 音频流打开、整首回退与状态目录内的临时文件 LRU 回收 */
export function createApplePlayback(options: ApplePlaybackOptions): ApplePlayback {
  const { account, host } = options;
  const audioRoot = audioRootOf(options.stateDirectory);
  const maxAudioFiles = options.maxAudioFiles ?? MAX_AUDIO_FILES;
  const maxAudioBytes = options.maxAudioBytes ?? MAX_AUDIO_BYTES;
  const fetchRange = options.fetchRange ?? fetch;
  const repairAlac: AlacRepairer | undefined = host
    ? async (cookie, items, signal) => {
        const raw = await host.call(
          'alac-repair',
          {
            cookie,
            items: items.map((item) => ({
              packet: Buffer.from(item.packet).toString('base64'),
              ...(item.next ? { next: Buffer.from(item.next).toString('base64') } : {}),
            })),
          },
          signal,
        );
        if (!isRecord(raw) || !Array.isArray(raw.packets)) throw new MusicError('invalid-upstream');
        return raw.packets.map((value) => {
          if (typeof value !== 'string') throw new MusicError('invalid-upstream');
          return new Uint8Array(Buffer.from(value, 'base64'));
        });
      }
    : undefined;
  const lifetime = new AbortController();
  const entries = new Map<string, AudioEntry>();
  const inFlightRemovals = new Set<Promise<void>>();
  let clock = 0;
  let cleaned: Promise<void> | null = null;

  /** 首次打开前清掉上次异常退出遗留在状态目录里的临时音频 */
  function cleanResidue(): Promise<void> {
    cleaned ??= (async () => {
      if (!audioRoot) return;
      const names = await readdir(audioRoot).catch(() => [] as string[]);
      await Promise.all(
        names
          .filter((name) => WORKER_AUDIO_FILE.test(name))
          .map((name) => rm(join(audioRoot, name), { force: true }).catch(() => {})),
      );
    })();
    return cleaned;
  }

  function removeEntry(entry: AudioEntry): Promise<void> {
    if (entry.removing) return entry.removing;
    if (!entry.read) return Promise.resolve();
    // 后端的打开记录可能仍引用该条目，淘汰时一并释放读取闭包持有的分片和完整响应
    entry.read = null;
    entries.delete(entry.path);
    const release = entry.release;
    entry.release = undefined;
    entry.finish = undefined;
    const task = (release ? release() : rm(entry.path, { force: true }))
      .catch(() => {})
      .finally(() => {
        inFlightRemovals.delete(task);
      });
    entry.removing = task;
    inFlightRemovals.add(task);
    return task;
  }

  function prune(opening?: AudioEntry): void {
    for (const entry of [...entries.values()]) {
      if (entry.stale && entry.readers === 0) void removeEntry(entry);
    }
    // 下载文件由单次请求持有，不能挤掉播放缓存，也不能在移交之前被淘汰
    const cached = [...entries.values()].filter((entry) => !entry.download);
    let count = cached.length;
    let totalBytes = cached.reduce((sum, entry) => sum + entry.size, 0);
    if (count <= maxAudioFiles && totalBytes <= maxAudioBytes) return;
    const idle = cached
      .filter((entry) => entry.readers === 0 && entry !== opening)
      .sort((a, b) => a.used - b.used);
    for (const entry of idle) {
      if (count <= maxAudioFiles && totalBytes <= maxAudioBytes) break;
      count -= 1;
      totalBytes -= entry.size;
      void removeEntry(entry);
    }
  }

  function clear(): void {
    for (const entry of entries.values()) {
      entry.stale = true;
      entry.transfer?.abort();
    }
    prune();
  }

  // 取消和程序写完文件可能同时发生。只回收本模块临时目录中尚未登记的输出
  function discardLateAudio(reply: unknown) {
    if (!audioRoot || !isRecord(reply) || typeof reply.path !== 'string') return;
    const path = resolve(reply.path);
    if (dirname(path) !== audioRoot || !WORKER_AUDIO_FILE.test(basename(path)) || entries.has(path))
      return;
    void rm(path, { force: true }).catch(() => {});
  }

  function registerFile(
    path: string,
    size: number,
    quality: MusicQuality,
    actualQuality: MusicQuality | null,
    selection: Pick<MusicSourceFile, 'actualMix' | 'availableMixes'>,
    readImpl: (start: number, end: number, readSignal: AbortSignal) => AsyncIterable<Uint8Array>,
    purpose?: 'download',
    stream?: AppleStreamFile,
  ): MusicSourceFile {
    const entry: AudioEntry = {
      path,
      size,
      download: purpose === 'download',
      release: stream?.close,
      finish: purpose ? stream?.finishDownload : undefined,
      readers: 0,
      used: ++clock,
      stale: false,
      read: readImpl,
    };
    entries.set(path, entry);
    // 其他文件都在读取时，新文件尚未交给首个读者。等读者退出时再收回超出的配额
    prune(entry);
    const stageDownload: NonNullable<MusicSourceFile['stageDownload']> = async (
      destination,
      signal,
      progress,
    ) => {
      if (!entry.read || entry.stale || entry.readers || entry.transfer)
        throw new MusicError('upstream-unavailable');
      entry.transfer = new AbortController();
      const stop = AbortSignal.any([signal, lifetime.signal, entry.transfer.signal]);
      entry.readers += 1;
      try {
        if (stop.aborted) throw new MusicError('cancelled');
        if (entry.finish) {
          try {
            await entry.finish(stop, progress);
          } catch (error) {
            // 开始写入后，服务器忽略范围请求属于上游读取失败，不能按本地磁盘错误暂停队列
            if (error instanceof StreamFallbackError) throw new MusicError('upstream-unavailable');
            throw error;
          }
        }
        if (stop.aborted || entry.stale) throw new MusicError('cancelled');
        await rename(path, destination);
        if (stop.aborted || entry.stale) throw new MusicError('cancelled');
      } finally {
        entry.readers -= 1;
        entry.stale = true;
        await removeEntry(entry);
      }
    };
    return {
      size,
      requestedQuality: quality,
      actualQuality,
      ...selection,
      ...(entry.download ? { stageDownload } : {}),
      async *read(start, end, readSignal) {
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start)
          throw new MusicError('invalid-request');
        const read = entry.read;
        if (!read || entry.stale || entry.transfer) throw new MusicError('upstream-unavailable');
        entry.readers += 1;
        entry.used = ++clock;
        try {
          yield* read(Math.min(start, size), Math.min(end, size - 1), readSignal);
        } catch (error) {
          if (error instanceof MusicError) throw error;
          throw new MusicError('upstream-unavailable');
        } finally {
          entry.readers -= 1;
          entry.used = ++clock;
          prune();
        }
      },
      async close() {
        entry.stale = true;
        entry.transfer?.abort();
        if (entry.readers === 0) await removeEntry(entry);
      },
    };
  }

  async function open(
    ref: MusicRef,
    quality: MusicQuality,
    signal: AbortSignal,
    mix?: SpatialMix,
    purpose?: 'download',
  ): Promise<MusicSourceFile> {
    if (lifetime.signal.aborted || signal.aborted) throw new MusicError('cancelled');
    const mvId = ref.platform === APPLE_PLATFORM ? appleMvIdOf(ref.id) : null;
    if (
      ref.platform !== APPLE_PLATFORM ||
      (!mvId && !isAppleSongId(ref.id)) ||
      !MUSIC_QUALITIES.includes(quality) ||
      (purpose === 'download' && (mvId !== null || mix !== undefined)) ||
      (mix !== undefined && (mvId !== null || !SPATIAL_MIXES.includes(mix)))
    )
      throw new MusicError('invalid-request');
    await cleanResidue();
    const streamOp = mvId ? 'mv-audio-stream' : 'audio-stream';
    const fullOp = mvId ? 'mv-audio' : 'audio';
    const payload = mvId
      ? { id: mvId }
      : { id: ref.id, quality, ...(mix ? { mix } : {}), ...(purpose ? { download: true } : {}) };
    const selected = (reply: unknown) => {
      const report = readAudioMixReport(reply);
      if (mvId || !report?.actualMix || (report.actualMix !== mix && report.actualMix !== 'stereo'))
        return {};
      return { ...report, actualMix: report.actualMix };
    };
    // 歌曲与 MV 音轨均优先尝试分片流式直出，不兼容时回退整轨解密
    if (audioRoot) {
      let planRaw: unknown;
      try {
        planRaw = await account.call(streamOp, payload, signal);
      } catch (error) {
        if (lostAppleLogin(account, error)) clear();
        // 不支持该操作时回退整首解密；明确的授权、限流与取消直接抛出
        if (!(error instanceof MusicError) || error.code !== 'unsupported') throw error;
      }
      if (planRaw !== undefined) {
        const plan = readAppleStreamPlan(planRaw);
        if (plan) {
          const streamed = await openAppleStream(
            plan,
            audioRoot,
            signal,
            lifetime.signal,
            fetchRange,
            repairAlac,
          );
          if (streamed) {
            if (lifetime.signal.aborted || signal.aborted) {
              await streamed.close();
              throw new MusicError('cancelled');
            }
            if (!mvId && streamed.size > SONG_FILE_BYTES) {
              await streamed.close();
              throw new MusicError('audio-too-large');
            }
            return registerFile(
              streamed.path,
              streamed.size,
              quality,
              streamed.actualQuality,
              selected(planRaw),
              (start, end, readSignal) => streamed.read(start, end, readSignal),
              purpose,
              streamed,
            );
          }
        }
      }
    }

    let raw: unknown;
    try {
      raw = await account.call(
        fullOp,
        payload,
        signal,
        AUDIO_ANSWER_TIMEOUT_MS,
        purpose === 'download' ? discardLateAudio : undefined,
      );
    } catch (error) {
      if (lostAppleLogin(account, error)) clear();
      throw error;
    }
    if (!isRecord(raw) || typeof raw.path !== 'string' || !raw.path)
      throw new MusicError('invalid-upstream');
    const path = audioPathOf(audioRoot, raw.path);
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) throw new MusicError('invalid-upstream');
    if (
      signal.aborted ||
      lifetime.signal.aborted ||
      !info.size ||
      (purpose && info.size > SONG_FILE_BYTES)
    ) {
      await rm(path, { force: true }).catch(() => {});
      if (signal.aborted || lifetime.signal.aborted) throw new MusicError('cancelled');
      throw new MusicError(info.size ? 'audio-too-large' : 'invalid-upstream');
    }
    const actualQuality = MUSIC_QUALITIES.find((item) => item === raw.actualQuality) ?? null;
    return registerFile(
      path,
      info.size,
      quality,
      actualQuality,
      selected(raw),
      (start, end, readSignal) => readRange(path, start, end, readSignal),
      purpose,
    );
  }

  return {
    open,
    clear,
    async dispose() {
      lifetime.abort();
      const active = [...entries.values()];
      entries.clear();
      for (const entry of active) {
        entry.stale = true;
        void removeEntry(entry);
      }
      await Promise.all([...inFlightRemovals]);
      if (!audioRoot) return;
      await rm(audioRoot, { recursive: true, force: true }).catch(() => {});
    },
  };
}
