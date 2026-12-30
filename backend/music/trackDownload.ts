// 把一首的音频整个写成临时文件，核对大小，按内容认出格式
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open as openFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  NOT_BETTER,
  type MusicDownload,
  type MusicDownloadProgress,
} from '../../src/server/musicDownload.ts';
import { MusicError } from '../../src/server/musicError.ts';
import {
  isMvTrack,
  isRecord,
  MUSIC_QUALITIES,
  type MusicPlatform,
  type MusicQuality,
  type MusicRef,
} from '../../src/server/musicObjects.ts';
import { MUSIC_FAILURE_CODES, type MusicDownloadRequest } from '../../src/server/musicProtocol.ts';
import type { MusicSourceFile } from '../../src/server/musicSource.ts';
import { qualityRank } from './localTracks.ts';
import type { sourceFor } from './sourcePackages.ts';
import { openUpstream } from './upstreamOpen.ts';

/** 这么久收不到数据就放弃 */
const IDLE_MS = 15_000;
/** 包直接交出文件时可能要先拉分片、解密与修复，空闲时限放宽 */
const OPEN_IDLE_MS = 45_000;

export interface DownloadBody {
  /** 整个文件的字节数；上游没报时为 null */
  readonly size: number | null;
  readonly chunks: AsyncIterable<Uint8Array>;
}

interface DownloadTransfer {
  readonly size: number;
  readonly stageDownload: NonNullable<MusicSourceFile['stageDownload']>;
}

/** `signal` 中止后，打开与读取都要结束 */
export type DownloadOpener = (signal: AbortSignal) => Promise<DownloadBody | DownloadTransfer>;

export type DownloadedFile = Omit<MusicDownload, 'quality'>;

/** 平台给出下载地址时的打开方式；`trustedOrigin` 的含义同 `openUpstream` */
export function openAddress(url: string, trustedOrigin: string | null): DownloadOpener {
  return async (signal) => {
    const response = await openUpstream(url, undefined, signal, trustedOrigin);
    if (response.statusCode !== 200) {
      response.resume();
      throw new MusicError('unplayable');
    }
    const length = Number(response.headers['content-length']);
    return { size: Number.isSafeInteger(length) && length >= 0 ? length : null, chunks: response };
  };
}

function network(error: unknown): MusicError {
  if (error instanceof MusicError) return error;
  const code = isRecord(error)
    ? MUSIC_FAILURE_CODES.find((item) => item === error.code)
    : undefined;
  return new MusicError(code ?? 'upstream-unavailable');
}

/** 读取上游时的错误归为网络错误，写盘的错误不经过这里 */
async function* fromUpstream(chunks: AsyncIterable<Uint8Array>) {
  try {
    yield* chunks;
  } catch (error) {
    throw network(error);
  }
}

/** 按文件开头认格式 */
async function sniff(path: string): Promise<DownloadedFile['extension']> {
  const file = await openFile(path, 'r');
  try {
    const at = async (position: number) => {
      const buffer = Buffer.alloc(10);
      await file.read(buffer, 0, buffer.length, position);
      return buffer;
    };
    const head = await at(0);
    if (head.toString('latin1', 0, 4) === 'fLaC') return 'flac';
    if (head.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
    if (head.toString('latin1', 0, 3) === 'ID3') {
      // FLAC 前面可能垫着 ID3v2 标签。长度是 4 个 7 位字节，不含 10 字节的头
      const length = (head[6]! << 21) | (head[7]! << 14) | (head[8]! << 7) | head[9]!;
      return (await at(10 + length)).toString('latin1', 0, 4) === 'fLaC' ? 'flac' : 'mp3';
    }
    // MPEG 帧同步加 Layer III；ADTS 的层位是 0
    if (head[0] === 0xff && (head[1]! & 0xe6) === 0xe2) return 'mp3';
    throw new MusicError('invalid-upstream');
  } finally {
    await file.close();
  }
}

/**
 * 在 `directory` 里写一个新文件。没下全、超时、取消或内容不是音频时抛 `MusicError`，
 * 写盘失败抛原始错误。抛出时不留下文件
 */
export async function downloadTrack(
  directory: string,
  open: DownloadOpener,
  signal: AbortSignal,
  progress?: (received: number, size: number | null) => void,
  idleMs = IDLE_MS,
): Promise<DownloadedFile> {
  await mkdir(directory, { recursive: true });
  const base = join(directory, randomBytes(12).toString('hex'));
  const part = `${base}.part`;
  const idle = new AbortController();
  const timer = setTimeout(() => idle.abort(), idleMs);
  const combined = AbortSignal.any([signal, idle.signal]);
  let pending = part;
  try {
    combined.throwIfAborted();
    const body = await open(combined).catch((error: unknown) => {
      throw network(error);
    });
    const { size } = body;
    let received = 0;
    const advance = (written: number) => {
      if (combined.aborted || written <= received) return;
      if (!Number.isSafeInteger(written) || (size !== null && written > size))
        throw new MusicError('upstream-unavailable');
      received = written;
      timer.refresh();
      progress?.(received, size);
    };
    if ('stageDownload' in body) {
      if (!Number.isSafeInteger(body.size) || body.size <= 0)
        throw new MusicError('invalid-upstream');
      let transferring = true;
      try {
        await body.stageDownload(part, combined, (written) => {
          if (transferring) advance(written);
        });
      } catch (error) {
        // 来源包内的 MusicError 属于另一个模块实例。保留它的错误码，文件系统错误仍按写盘失败处理
        if (isRecord(error) && MUSIC_FAILURE_CODES.some((code) => code === error.code))
          throw network(error);
        throw error;
      } finally {
        transferring = false;
      }
      combined.throwIfAborted();
      const info = await lstat(part);
      if (!info.isFile() || info.nlink !== 1) throw new MusicError('invalid-upstream');
      if (info.size !== body.size) throw new MusicError('upstream-unavailable');
      advance(info.size);
    } else {
      const file = await openFile(part, 'wx');
      try {
        for await (const chunk of fromUpstream(body.chunks)) {
          combined.throwIfAborted();
          await file.writeFile(chunk);
          advance(received + chunk.length);
        }
      } finally {
        await file.close();
      }
    }
    combined.throwIfAborted();
    if (size !== null && received !== size) throw new MusicError('upstream-unavailable');
    const extension = await sniff(part);
    const path = `${base}.${extension}`;
    combined.throwIfAborted();
    await rename(part, path);
    pending = path;
    combined.throwIfAborted();
    return { path, extension, bytes: received };
  } catch (error) {
    await rm(pending, { force: true });
    if (signal.aborted) throw new MusicError('cancelled');
    if (idle.signal.aborted) throw new MusicError('timeout');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

type Source = NonNullable<ReturnType<typeof sourceFor>>;

/** 只有明确超出大小限制才换档。升级时，低于或等于原音质的版本不必打开 */
async function openDownloadFile(
  source: Source,
  { ref, quality, above }: MusicDownloadRequest,
  signal: AbortSignal,
): Promise<MusicSourceFile | typeof NOT_BETTER> {
  let tier = quality;
  for (;;) {
    if (signal.aborted) throw new MusicError('cancelled');
    try {
      return await source.open(ref, tier, signal, 'download');
    } catch (error) {
      if (signal.aborted) throw new MusicError('cancelled');
      if (!(error instanceof MusicError)) throw error;
      if (tier !== quality && error.code === 'no-compatible-audio')
        throw new MusicError('audio-too-large');
      if (error.code !== 'audio-too-large') throw error;
      const lower = MUSIC_QUALITIES.slice(0, qualityRank(tier))
        .reverse()
        .find((level) => source.capabilities.qualities.includes(level));
      if (!lower) throw error;
      if (above && qualityRank(lower) <= qualityRank(above)) return NOT_BETTER;
      tier = lower;
    }
  }
}

interface OpenedDownload {
  readonly open: DownloadOpener;
  readonly quality: MusicQuality | null;
  readonly idleMs?: number;
  readonly close?: () => Promise<void> | void;
}

/** 只取平台自己给的完整版本，不用解灰与音源脚本补全的 */
async function openSource(
  source: Source,
  input: MusicDownloadRequest,
  signal: AbortSignal,
): Promise<OpenedDownload | typeof NOT_BETTER> {
  if (source.opens) {
    const file = await openDownloadFile(source, input, signal);
    if (file === NOT_BETTER) return file;
    return {
      quality: file.actualQuality,
      idleMs: OPEN_IDLE_MS,
      open: async (stop) =>
        file.stageDownload
          ? { size: file.size, stageDownload: file.stageDownload.bind(file) }
          : { size: file.size, chunks: file.read(0, file.size - 1, stop) },
      close: () => file.close?.(),
    };
  }
  const { ref, quality } = input;
  const found = await source.resolve(ref, quality, signal, [], true);
  if (found.unblocked || found.sourceName) throw new MusicError('unplayable');
  return { quality: found.actualQuality, open: openAddress(found.url, source.trustedOrigin()) };
}

/** 把曲目下载到 `directory`，启动时清掉上次留在里面的文件 */
export async function startTrackDownloads(
  directory: string,
  sourceOf: (platform: MusicPlatform) => Source | null,
) {
  await rm(directory, { recursive: true, force: true }).catch(() => {});
  /** 键是 `平台:ID` */
  const running = new Map<string, MusicDownloadProgress>();
  const keyOf = (ref: MusicRef) => `${ref.platform}:${ref.id}`;
  return {
    /**
     * 写不进 `directory` 时答 null，其余失败抛 `MusicError`。
     * 给了 `above`、平台报的音质又不高于它或没有报时，不下载，答 `NOT_BETTER`
     */
    async run(
      input: MusicDownloadRequest,
      signal: AbortSignal,
    ): Promise<MusicDownload | typeof NOT_BETTER | null> {
      const { ref, above } = input;
      const source = sourceOf(ref.platform);
      // 平台自己的包没装时，由音源脚本的包代为提供
      if (!source || source.fallback) throw new MusicError('not-installed');
      if (isMvTrack(ref) || !source.capabilities.download) throw new MusicError('unsupported');
      const key = keyOf(ref);
      try {
        const opened = await openSource(source, input, signal);
        if (opened === NOT_BETTER) return opened;
        try {
          if (
            above &&
            (opened.quality === null || qualityRank(opened.quality) <= qualityRank(above))
          )
            return NOT_BETTER;
          const file = await downloadTrack(
            directory,
            opened.open,
            signal,
            (received, size) => running.set(key, { received, size }),
            opened.idleMs,
          );
          return { ...file, quality: opened.quality };
        } finally {
          await Promise.resolve(opened.close?.()).catch(() => {});
        }
      } catch (error) {
        if (error instanceof MusicError) throw error;
        console.error(
          `下载 ${key} 写不进临时目录：${error instanceof Error ? error.message : error}`,
        );
        return null;
      } finally {
        running.delete(key);
      }
    },
    /** 没有在下载这一首时答 null */
    progress: (ref: MusicRef) => running.get(keyOf(ref)) ?? null,
  };
}
