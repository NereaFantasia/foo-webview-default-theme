import { randomUUID } from 'node:crypto';
import { mkdir, open as openFile, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord } from '../../src/server/musicObjects.ts';
import type { MusicVideoKeyframes } from '../../src/server/musicVideo.ts';
import { createAppleMediaFetch, SEGMENT_LIMIT } from './appleMediaFetch.ts';
import { StreamFallbackError } from './appleMp4.ts';
import { isAppleMediaUrl } from './appleRecords.ts';
import type { AppleStreamKey, AppleStreamSegment } from './appleStream.ts';
import {
  appleVideoKeyframes,
  buildAppleVideoHead,
  cleanAppleVideoMoof,
  decryptAppleVideoFragment,
  readAppleVideoInit,
  readAppleVideoMoof,
  rewriteAppleVideoSamples,
  SLOT_ALIGN,
  type AppleVideoFragment,
  type AppleVideoGroup,
  type AppleVideoInit,
} from './appleVideoMp4.ts';

/** 视频 `moof` 携带 `senc` 子样本表，首次探测 16 KB 以覆盖多数 6 秒分片 */
const MOOF_PROBE_BYTES = 16 * 1024;
const MOOF_PROBE_PASSES = 3;
/** 当前片取完后提前取的片数 */
const PREFETCH_SEGMENTS = 2;
/** 帧预览的索引同时探测的片数。视频连接的名额有五个，留三个给当前片与预取的两片 */
const INDEX_WORKERS = 2;
const READ_CHUNK = 256 * 1024;
const FREE_HEADER = 8;
/** 没标长度的分片在成片里占的字节数。只是编号，不占内存与磁盘，取单片下载的上限 */
const UNKNOWN_SLOT_BYTES = SEGMENT_LIMIT;
const RELEASE_GRACE_MS = 2000;

export type AppleVideoScheme = 'cbcs' | 'cbc1' | 'cbc2' | 'none';

export interface AppleVideoStreamPlan {
  readonly mediaUrl: string;
  readonly init: Uint8Array;
  readonly keys: readonly AppleStreamKey[];
  readonly defaultKeyIndex: number;
  readonly useSampleDescIndex: boolean;
  readonly scheme: AppleVideoScheme;
  readonly cryptByteBlock: number;
  readonly skipByteBlock: number;
  readonly perSampleIVSize: number;
  readonly codec: string;
  readonly duration: number;
  readonly segments: readonly AppleStreamSegment[];
}

export interface AppleVideoStreamFile {
  readonly path: string;
  readonly size: number;
  /** 已写进临时文件的字节数 */
  stored(): number;
  keyframes(): Promise<MusicVideoKeyframes | null>;
  read(start: number, end: number, signal: AbortSignal): AsyncIterable<Uint8Array>;
  close(): Promise<void>;
}

function readStreamKey(raw: unknown): AppleStreamKey | null {
  if (!isRecord(raw) || typeof raw.key !== 'string' || typeof raw.iv !== 'string') return null;
  const key = Buffer.from(raw.key, 'base64');
  const iv = Buffer.from(raw.iv, 'base64');
  if (key.length !== 16 || iv.length !== 16) return null;
  return { key, iv };
}

/** 校验 Go 返回的 MV 视频流式计划；`streamable` 为假时答 null，其余字段非法抛上游无效 */
export function readAppleVideoStreamPlan(raw: unknown): AppleVideoStreamPlan | null {
  if (!isRecord(raw) || typeof raw.streamable !== 'boolean')
    throw new MusicError('invalid-upstream');
  if (!raw.streamable) return null;
  if (
    typeof raw.mediaUrl !== 'string' ||
    !isAppleMediaUrl(raw.mediaUrl) ||
    typeof raw.init !== 'string' ||
    !Array.isArray(raw.segments) ||
    raw.segments.length === 0
  )
    throw new MusicError('invalid-upstream');
  const init = Uint8Array.from(Buffer.from(raw.init, 'base64'));
  if (init.length < 16) throw new MusicError('invalid-upstream');

  const scheme: AppleVideoScheme =
    raw.scheme === 'cbcs' || raw.scheme === 'cbc1' || raw.scheme === 'cbc2' || raw.scheme === 'none'
      ? raw.scheme
      : 'cbcs';
  const keys: AppleStreamKey[] = [];
  if (scheme !== 'none') {
    if (!Array.isArray(raw.keys) || raw.keys.length === 0 || raw.keys.length > 16)
      throw new MusicError('invalid-upstream');
    for (const item of raw.keys) {
      const parsedKey = readStreamKey(item);
      if (!parsedKey) throw new MusicError('invalid-upstream');
      keys.push(parsedKey);
    }
  }
  const rawDefault =
    typeof raw.defaultKeyIndex === 'number' && Number.isSafeInteger(raw.defaultKeyIndex)
      ? raw.defaultKeyIndex
      : 0;
  const defaultKeyIndex =
    keys.length > 0 && rawDefault >= 0 && rawDefault < keys.length ? rawDefault : 0;
  const cryptByteBlock =
    typeof raw.cryptByteBlock === 'number' &&
    Number.isInteger(raw.cryptByteBlock) &&
    raw.cryptByteBlock >= 0 &&
    raw.cryptByteBlock <= 255
      ? raw.cryptByteBlock
      : 0;
  const skipByteBlock =
    typeof raw.skipByteBlock === 'number' &&
    Number.isInteger(raw.skipByteBlock) &&
    raw.skipByteBlock >= 0 &&
    raw.skipByteBlock <= 255
      ? raw.skipByteBlock
      : 0;
  const perSampleIVSize =
    raw.perSampleIVSize === 0 || raw.perSampleIVSize === 8 || raw.perSampleIVSize === 16
      ? raw.perSampleIVSize
      : 0;

  const segments: AppleStreamSegment[] = [];
  for (const item of raw.segments) {
    if (
      !isRecord(item) ||
      typeof item.offset !== 'number' ||
      typeof item.length !== 'number' ||
      !Number.isSafeInteger(item.offset) ||
      !Number.isSafeInteger(item.length) ||
      item.offset < 0 ||
      item.length < 0
    )
      throw new MusicError('invalid-upstream');
    const url = typeof item.url === 'string' && item.url ? item.url : undefined;
    if (url !== undefined && !isAppleMediaUrl(url)) throw new MusicError('invalid-upstream');
    if (item.length === 0 && !url) throw new MusicError('invalid-upstream');
    const duration =
      typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration >= 0
        ? item.duration
        : 0;
    const rawKeyIndex =
      typeof item.keyIndex === 'number' && Number.isSafeInteger(item.keyIndex)
        ? item.keyIndex
        : scheme === 'none'
          ? -1
          : defaultKeyIndex;
    const keyIndex =
      rawKeyIndex === -1
        ? -1
        : rawKeyIndex >= 0 && rawKeyIndex < keys.length
          ? rawKeyIndex
          : defaultKeyIndex;
    segments.push({
      ...(url ? { url } : {}),
      offset: item.offset,
      length: item.length,
      duration,
      keyIndex,
    });
  }
  const duration =
    typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration >= 0
      ? raw.duration
      : 0;
  return {
    mediaUrl: raw.mediaUrl,
    init,
    keys,
    defaultKeyIndex,
    useSampleDescIndex: raw.useSampleDescIndex === true,
    scheme,
    cryptByteBlock,
    skipByteBlock,
    perSampleIVSize,
    codec: typeof raw.codec === 'string' && raw.codec ? raw.codec : 'avc1',
    duration,
    segments,
  };
}

export function untilSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new MusicError('cancelled'));
  return new Promise<T>((resolveValue, reject) => {
    const onAbort = () => reject(new MusicError('cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolveValue(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function keyForVideoFragment(
  plan: AppleVideoStreamPlan,
  segment: AppleStreamSegment,
  fragment: AppleVideoFragment,
): AppleStreamKey | null {
  if (plan.scheme === 'none' || segment.keyIndex < 0 || plan.keys.length === 0) return null;
  if (plan.useSampleDescIndex) {
    const sdi = fragment.sampleDescriptionIndex;
    if (sdi !== null && sdi >= 1 && sdi <= plan.keys.length) return plan.keys[sdi - 1]!;
    return plan.keys[plan.defaultKeyIndex] ?? plan.keys[segment.keyIndex] ?? plan.keys[0]!;
  }
  return plan.keys[segment.keyIndex] ?? plan.keys[plan.defaultKeyIndex] ?? plan.keys[0]!;
}

/** 一片的取用进度 */
interface Part {
  /** 分片的字节数，还不知道时为零 */
  length: number;
  /** 已解析到分片的哪里 */
  next: number;
  readonly groups: AppleVideoGroup[];
  /** 已存下的各组：`at` 是在这一片里的位置，`position` 是在临时文件里的位置 */
  readonly chunks: { readonly at: number; readonly position: number; readonly length: number }[];
  /** 已存下、可以交给读者的字节数 */
  bytes: number;
  /** 各组按解析的先后写入。传输取消时已解析的也写完，下次从后一组接着取 */
  writing: Promise<void>;
  done: boolean;
  transfer: Transfer | null;
  readonly wake: Set<() => void>;
}

interface Transfer {
  readonly stop: AbortController;
  readonly task: Promise<void>;
  users: number;
  idle?: NodeJS.Timeout;
}

const FILLER = new Uint8Array(READ_CHUNK);

/** 分片实际数据之后的填充，播放器按 `free` 跳过 */
function freeHeader(size: number): Uint8Array {
  const bytes = Buffer.from('....free', 'latin1');
  bytes.writeUInt32BE(size);
  return bytes;
}

/**
 * 打开后立即可读：开头的目录按清单拼出，各片播到哪里取到哪里，首帧只等第一片的第一组画面。
 * 每片在成片里占固定的一段，实际数据之后填充 `free`，所以不必先知道各片多大。
 * 首片的封装不能这样读时答 null，由调用方回退整份下载
 */
export async function openAppleVideoStream(
  plan: AppleVideoStreamPlan,
  videoRoot: string,
  signal: AbortSignal,
  lifetime: AbortSignal,
  request: typeof fetch = fetch,
): Promise<AppleVideoStreamFile | null> {
  const streamStop = new AbortController();
  const bgSignal = AbortSignal.any([lifetime, streamStop.signal]);
  const fetchRange = createAppleMediaFetch(request, plan.mediaUrl, 'video');
  let init: AppleVideoInit;
  let head: Uint8Array;
  const slots = plan.segments.map(({ length, duration }) => ({
    size: length ? Math.ceil((length + FREE_HEADER) / SLOT_ALIGN) * SLOT_ALIGN : UNKNOWN_SLOT_BYTES,
    duration,
  }));
  if (slots.some((slot) => !slot.duration)) return null;
  try {
    init = readAppleVideoInit(plan.init);
    head = buildAppleVideoHead(init, slots);
  } catch (error) {
    if (error instanceof StreamFallbackError) return null;
    throw error;
  }
  const starts: number[] = [];
  let size = head.byteLength;
  for (const slot of slots) {
    starts.push(size);
    size += slot.size;
  }

  if (signal.aborted) throw new MusicError('cancelled');
  const path = join(videoRoot, `vstream-${randomUUID()}.mp4`);
  let handle: FileHandle;
  try {
    await mkdir(videoRoot, { recursive: true });
    handle = await openFile(path, 'wx+', 0o600);
  } catch {
    throw new MusicError('settings-unavailable');
  }

  const parts = plan.segments.map(({ length }): Part => ({
    length,
    next: 0,
    groups: [],
    chunks: [],
    bytes: 0,
    writing: Promise.resolve(),
    done: false,
    transfer: null,
    wake: new Set(),
  }));
  /** 临时文件按到达的先后追加，与成片里的位置无关 */
  let stored = 0;
  /** 首组画面的解码时刻，成片从这里算起 */
  let epoch: number | null = null;
  let closing: Promise<void> | undefined;

  async function store(part: Part, group: Uint8Array): Promise<void> {
    const position = stored;
    stored += group.byteLength;
    let offset = 0;
    while (offset < group.byteLength) {
      const { bytesWritten } = await handle.write(
        group,
        offset,
        group.byteLength - offset,
        position + offset,
      );
      if (bytesWritten <= 0) throw new MusicError('settings-unavailable');
      offset += bytesWritten;
    }
    part.chunks.push({ at: part.bytes, position, length: group.byteLength });
    part.bytes += group.byteLength;
    for (const wake of [...part.wake]) wake();
  }

  /** 独立地址的分片没有标长度，由首次探测的应答给出 */
  async function measure(index: number, stop: AbortSignal): Promise<void> {
    const part = parts[index]!;
    if (part.length) return;
    await probe(index, 0, stop);
    if (!part.length) throw new StreamFallbackError('unknown segment size');
    if (part.length + FREE_HEADER > slots[index]!.size)
      throw new StreamFallbackError('segment too large');
  }

  /** 从分片的 `at` 处读一组的样本表，不取画面 */
  async function probe(index: number, at: number, stop: AbortSignal): Promise<AppleVideoFragment> {
    const source = plan.segments[index]!;
    const part = parts[index]!;
    let length = MOOF_PROBE_BYTES;
    for (let pass = 0; ; pass++) {
      if (part.length) length = Math.min(length, part.length - at);
      const bytes = await fetchRange(
        source.url ?? plan.mediaUrl,
        source.offset + at,
        length,
        stop,
        {
          probe: true,
          allowShorter: !part.length,
          size: (total) => {
            part.length ||= total - source.offset;
          },
        },
      );
      const limit = (part.length || Number.MAX_SAFE_INTEGER) - at;
      const parsed = readAppleVideoMoof(init, bytes, limit, plan.perSampleIVSize);
      if (typeof parsed !== 'number') return parsed;
      if (pass + 1 >= MOOF_PROBE_PASSES || parsed <= bytes.byteLength || bytes.byteLength < length)
        throw new StreamFallbackError('incomplete moof');
      length = parsed;
    }
  }

  /** 取完一片。每到齐一组就解开、存下并交给读者，中断后从缺的那一组接着取 */
  async function load(index: number, stop: AbortSignal): Promise<void> {
    const part = parts[index]!;
    if (part.done) return;
    await measure(index, stop);
    const source = plan.segments[index]!;
    const from = part.next;
    const remaining = part.length - from;
    let needed = 0;
    const take = (prefix: Uint8Array): 0 => {
      while (part.length - part.next >= FREE_HEADER) {
        const rest = prefix.subarray(part.next - from);
        if (rest.byteLength < Math.max(needed, FREE_HEADER)) break;
        const fragment = readAppleVideoMoof(
          init,
          rest,
          part.length - part.next,
          plan.perSampleIVSize,
        );
        needed = typeof fragment === 'number' ? fragment : fragment.end;
        if (typeof fragment === 'number' || rest.byteLength < fragment.end) {
          if (needed > rest.byteLength) break;
          throw new StreamFallbackError('incomplete moof');
        }
        needed = 0;
        const group = rest.slice(fragment.start, fragment.end);
        epoch ??= fragment.decodeTime ?? 0;
        const key = keyForVideoFragment(plan, source, fragment);
        if (key)
          rewriteAppleVideoSamples(group, fragment, (samples) =>
            decryptAppleVideoFragment(samples, fragment, key.key, key.iv, plan),
          );
        cleanAppleVideoMoof(group, init.trackId, epoch);
        const last = part.groups.at(-1);
        const offset = last
          ? last.offset + last.fragment.end - last.fragment.start
          : starts[index]!;
        part.groups.push({ fragment, offset });
        part.next += fragment.end;
        part.writing = part.writing.then(() => store(part, group));
        // 读者等的是这次传输，写入失败随它一起报
        part.writing.catch(() => {});
      }
      return 0;
    };
    if (remaining >= FREE_HEADER) {
      const url = source.url ?? plan.mediaUrl;
      take(await fetchRange(url, source.offset + from, remaining, stop, { inspect: take }));
    }
    await part.writing;
    if (part.length - part.next >= FREE_HEADER) throw new StreamFallbackError('incomplete moof');
    part.done = true;
  }

  function acquire(index: number): Transfer {
    const part = parts[index]!;
    if (part.transfer) {
      clearTimeout(part.transfer.idle);
      part.transfer.users += 1;
      return part.transfer;
    }
    const stop = new AbortController();
    const task = load(index, AbortSignal.any([bgSignal, stop.signal])).finally(() => {
      if (part.transfer?.stop === stop) part.transfer = null;
    });
    // 后面的片可能先失败，读者读到这里时再接收结果
    task.catch(() => {});
    part.transfer = { stop, task, users: 1 };
    return part.transfer;
  }

  /** 播放器读完一片会断开、按目录另发一次请求，留一点时间让它接上，不重复下载 */
  function release(index: number, transfer: Transfer): void {
    transfer.users -= 1;
    if (transfer.users) return;
    transfer.idle = setTimeout(() => {
      if (parts[index]!.transfer === transfer) parts[index]!.transfer = null;
      transfer.stop.abort();
    }, RELEASE_GRACE_MS);
    transfer.idle.unref();
  }

  /** 等这一片有新的内容可读；取完、失败或 `stop` 中止时也返回 */
  async function progress(part: Part, transfer: Transfer, stop: AbortSignal): Promise<void> {
    let wake!: () => void;
    const more = new Promise<void>((resolve) => {
      wake = resolve;
    });
    part.wake.add(wake);
    try {
      await untilSignal(Promise.race([more, transfer.task]), stop);
    } finally {
      part.wake.delete(wake);
    }
  }

  try {
    const first = acquire(0);
    try {
      await progress(parts[0]!, first, AbortSignal.any([signal, bgSignal]));
    } finally {
      release(0, first);
    }
  } catch (error) {
    await close();
    if (error instanceof StreamFallbackError) return null;
    throw error;
  }

  /** 每个读者只保留当前片与少量后续分片，探测文件头和读取单个关键帧不会触发整份下载 */
  async function* read(
    start: number,
    end: number,
    readSignal: AbortSignal,
  ): AsyncIterable<Uint8Array> {
    const stop = AbortSignal.any([readSignal, bgSignal]);
    const held = new Map<number, Transfer>();
    const leave = () => {
      for (const [index, transfer] of held) release(index, transfer);
      held.clear();
    };
    if (stop.aborted) throw new MusicError('cancelled');
    stop.addEventListener('abort', leave, { once: true });
    try {
      let pos = start;
      if (pos < head.byteLength) {
        const through = Math.min(end + 1, head.byteLength);
        yield head.subarray(pos, through);
        pos = through;
      }
      let index = 0;
      while (index + 1 < starts.length && starts[index + 1]! <= pos) index += 1;
      while (pos <= end) {
        if (stop.aborted) throw new MusicError('cancelled');
        const part = parts[index]!;
        const at = pos - starts[index]!;
        const slot = slots[index]!.size;
        if (at >= slot) {
          index += 1;
          continue;
        }
        if (at >= part.bytes && !part.done) {
          const transfer = held.get(index) ?? acquire(index);
          held.set(index, transfer);
          await progress(part, transfer, stop);
          continue;
        }
        if (part.done) {
          const current = held.get(index);
          if (current) release(index, current);
          held.delete(index);
          for (let next = index + 1; next <= index + PREFETCH_SEGMENTS; next++) {
            if (next >= parts.length || starts[next]! > end) break;
            if (!parts[next]!.done && !held.has(next)) held.set(next, acquire(next));
          }
        }
        const left = Math.min(end - pos + 1, slot - at, READ_CHUNK);
        if (at >= part.bytes) {
          const into = at - part.bytes;
          const filler = into < FREE_HEADER ? freeHeader(slot - part.bytes).subarray(into) : FILLER;
          const bytes = filler.subarray(0, left);
          pos += bytes.byteLength;
          yield bytes;
          continue;
        }
        let chunk = part.chunks[0]!;
        for (const item of part.chunks) if (item.at <= at) chunk = item;
        const buffer = Buffer.allocUnsafe(Math.min(left, chunk.at + chunk.length - at));
        const { bytesRead } = await handle.read(
          buffer,
          0,
          buffer.byteLength,
          chunk.position + at - chunk.at,
        );
        if (stop.aborted) throw new MusicError('cancelled');
        if (!bytesRead) throw new MusicError('upstream-unavailable');
        pos += bytesRead;
        yield buffer.subarray(0, bytesRead);
      }
    } finally {
      stop.removeEventListener('abort', leave);
      leave();
    }
  }

  /** 帧预览要全部关键帧的位置。各片的样本表逐组探测，已取到的片直接用，与播放并行、只占少量请求 */
  async function indexKeyframes(): Promise<MusicVideoKeyframes | null> {
    const groups = parts.map((): AppleVideoGroup[] => []);
    let cursor = 0;
    const worker = async () => {
      while (cursor < parts.length) {
        const index = cursor++;
        const part = parts[index]!;
        await measure(index, bgSignal);
        const list = (groups[index] = [...part.groups]);
        let { next } = part;
        while (part.length - next >= FREE_HEADER) {
          const fragment = await probe(index, next, bgSignal);
          const last = list.at(-1);
          const offset = last
            ? last.offset + last.fragment.end - last.fragment.start
            : starts[index]!;
          list.push({ fragment, offset });
          next += fragment.end;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(INDEX_WORKERS, parts.length) }, worker));
    return appleVideoKeyframes(init, groups.flat(), size);
  }

  function close(): Promise<void> {
    closing ??= (async () => {
      streamStop.abort();
      // FileHandle 等待已提交的读写完成。不能等待已交出数据、可能不再继续的读取器
      await handle.close().catch(() => {});
      await rm(path, { force: true }).catch(() => {});
    })();
    return closing;
  }

  let keyframes: Promise<MusicVideoKeyframes | null> | undefined;
  return {
    path,
    size,
    stored: () => stored,
    read,
    close,
    keyframes() {
      keyframes ??= indexKeyframes().catch(() => {
        // 偶发的网络失败不让这份文件一直没有预览
        keyframes = undefined;
        return null;
      });
      return keyframes;
    },
  };
}
