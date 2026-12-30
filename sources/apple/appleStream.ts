import { randomUUID } from 'node:crypto';
import { mkdir, open as openFile, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord, MUSIC_QUALITIES, type MusicQuality } from '../../src/server/musicObjects.ts';
import { canRetryMediaRead, createAppleMediaFetch, MOOF_PROBE_BYTES } from './appleMediaFetch.ts';
import {
  buildAppleM4aHeader,
  decryptAppleFragment,
  findAlacRepairCandidates,
  parseAlacCookieInfo,
  readAppleInit,
  readAppleMoof,
  StreamFallbackError,
  type AlacCookieInfo,
  type AppleFragment,
  type AppleInit,
  type AppleM4aLayout,
} from './appleMp4.ts';
import { isAppleMediaUrl } from './appleRecords.ts';

/** 每个文件同时处理的索引数。实际传输还受同一站点的共享连接上限约束 */
const MOOF_WORKERS = 8;
/** 较小的 AAC 首片随索引一次读完。ALAC 首片单独读取，避免阻塞文件头 */
const INLINE_FIRST_SEGMENT_MAX_BYTES = 512 * 1024;
/** 后台顺序预取并解密剩余分片的并发数、每批最多分片数与单批字节上限 */
const AAC_PREFETCH_WORKERS = 4;
const ALAC_PREFETCH_WORKERS = 2;
const PREFETCH_BATCH_SEGMENTS = 4;
const PREFETCH_BATCH_MAX_BYTES = 4 * 1024 * 1024;
const READ_CHUNK = 256 * 1024;

export interface AppleStreamKey {
  readonly key: Uint8Array;
  readonly iv: Uint8Array;
}

export interface AppleStreamSegment {
  readonly url?: string;
  readonly offset: number;
  readonly length: number;
  readonly duration: number;
  readonly keyIndex: number;
}

export interface AppleStreamPlan {
  readonly mediaUrl: string;
  readonly init: Uint8Array;
  readonly keys: readonly AppleStreamKey[];
  readonly defaultKeyIndex: number;
  readonly useSampleDescIndex: boolean;
  readonly codec: 'mp4a' | 'alac';
  readonly actualQuality: MusicQuality | null;
  readonly alacCookie: string | null;
  readonly alacInfo: AlacCookieInfo | null;
  readonly duration: number;
  readonly segments: readonly AppleStreamSegment[];
}

export interface AlacRepairItem {
  readonly packet: Uint8Array;
  readonly next?: Uint8Array;
}

export type AlacRepairer = (
  cookieBase64: string,
  items: readonly AlacRepairItem[],
  signal: AbortSignal,
) => Promise<readonly Uint8Array[]>;

export interface AppleStreamFile {
  readonly path: string;
  readonly size: number;
  readonly actualQuality: MusicQuality | null;
  read(start: number, end: number, signal: AbortSignal): AsyncIterable<Uint8Array>;
  /** 按顺序补齐所有缺段并关闭写句柄，保留原路径供下载移交 */
  finishDownload(signal: AbortSignal, progress: (written: number) => void): Promise<void>;
  close(): Promise<void>;
}

function readStreamKey(raw: unknown): AppleStreamKey | null {
  if (!isRecord(raw) || typeof raw.key !== 'string' || typeof raw.iv !== 'string') return null;
  const key = Buffer.from(raw.key, 'base64');
  const iv = Buffer.from(raw.iv, 'base64');
  if (key.length !== 16 || iv.length !== 16) return null;
  return { key, iv };
}

/** 校验 Go 返回的流式计划；`streamable` 为假时答 null，其余字段非法抛上游无效 */
export function readAppleStreamPlan(raw: unknown): AppleStreamPlan | null {
  if (!isRecord(raw) || typeof raw.streamable !== 'boolean')
    throw new MusicError('invalid-upstream');
  if (!raw.streamable) return null;
  if (
    typeof raw.mediaUrl !== 'string' ||
    typeof raw.init !== 'string' ||
    !Array.isArray(raw.segments) ||
    raw.segments.length === 0
  )
    throw new MusicError('invalid-upstream');
  if (!isAppleMediaUrl(raw.mediaUrl)) throw new MusicError('invalid-upstream');
  const init = Buffer.from(raw.init, 'base64');
  if (init.length < 16) throw new MusicError('invalid-upstream');

  const keys: AppleStreamKey[] = [];
  if (Array.isArray(raw.keys) && raw.keys.length > 0) {
    if (raw.keys.length > 16) throw new MusicError('invalid-upstream');
    for (const item of raw.keys) {
      const parsedKey = readStreamKey(item);
      if (!parsedKey) throw new MusicError('invalid-upstream');
      keys.push(parsedKey);
    }
  } else {
    const single = readStreamKey(raw);
    if (!single) throw new MusicError('invalid-upstream');
    keys.push(single);
  }

  const rawDefault =
    typeof raw.defaultKeyIndex === 'number' && Number.isSafeInteger(raw.defaultKeyIndex)
      ? raw.defaultKeyIndex
      : 0;
  const defaultKeyIndex = rawDefault >= 0 && rawDefault < keys.length ? rawDefault : 0;
  const useSampleDescIndex = raw.useSampleDescIndex === true;
  const codec = raw.codec === 'alac' ? 'alac' : 'mp4a';
  const actualQuality = MUSIC_QUALITIES.find((item) => item === raw.actualQuality) ?? null;
  let alacCookie: string | null = null;
  let alacInfo: AlacCookieInfo | null = null;
  if (codec === 'alac' && typeof raw.alacCookie === 'string') {
    const parsedCookie = parseAlacCookieInfo(Buffer.from(raw.alacCookie, 'base64'));
    if (parsedCookie) {
      alacCookie = raw.alacCookie;
      alacInfo = parsedCookie;
    }
  }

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
        : defaultKeyIndex;
    const keyIndex = rawKeyIndex >= 0 && rawKeyIndex < keys.length ? rawKeyIndex : defaultKeyIndex;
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
    useSampleDescIndex,
    codec,
    actualQuality,
    alacCookie,
    alacInfo,
    duration,
    segments,
  };
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** 定位输出文件偏移 `pos` 所在的分片序号 */
function findSegmentIndex(
  outOffsets: readonly number[],
  fragments: readonly AppleFragment[],
  pos: number,
): number {
  let lo = 0;
  let hi = fragments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const start = outOffsets[mid]!;
    const end = start + fragments[mid]!.sampleBytes;
    if (pos < start) hi = mid - 1;
    else if (pos >= end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

function untilSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new MusicError('cancelled'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new MusicError('cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function keyForFragment(
  plan: AppleStreamPlan,
  segment: AppleStreamSegment,
  fragment: AppleFragment,
): AppleStreamKey {
  if (plan.useSampleDescIndex) {
    const sdi = fragment.sampleDescriptionIndex;
    if (sdi !== null && sdi >= 1 && sdi <= plan.keys.length) return plan.keys[sdi - 1]!;
    return plan.keys[plan.defaultKeyIndex] ?? plan.keys[segment.keyIndex] ?? plan.keys[0]!;
  }
  return plan.keys[segment.keyIndex] ?? plan.keys[plan.defaultKeyIndex] ?? plan.keys[0]!;
}

/** 对解密后的 ALAC 分片执行逃逸帧快速扫描，仅在命中候选帧时经回调送 Go WASM 原地修复 */
async function repairAlacPayload(
  payload: Uint8Array,
  sizes: readonly number[],
  cookie: string,
  alacInfo: AlacCookieInfo | null,
  repairAlac: AlacRepairer,
  signal: AbortSignal,
): Promise<void> {
  const candidates = findAlacRepairCandidates(payload, sizes, alacInfo);
  if (candidates.length === 0) return;
  const offsets: number[] = new Array<number>(sizes.length);
  let cursor = 0;
  for (let i = 0; i < sizes.length; i += 1) {
    offsets[i] = cursor;
    cursor += sizes[i]!;
  }
  const items: AlacRepairItem[] = candidates.map((idx) => {
    const start = offsets[idx]!;
    const packet = payload.subarray(start, start + sizes[idx]!);
    const nextIdx = idx + 1;
    const next =
      nextIdx < sizes.length
        ? payload.subarray(offsets[nextIdx]!, offsets[nextIdx]! + sizes[nextIdx]!)
        : undefined;
    return next ? { packet, next } : { packet };
  });
  const fixed = await repairAlac(cookie, items, signal);
  if (fixed.length !== candidates.length) return;
  for (let i = 0; i < candidates.length; i += 1) {
    const idx = candidates[i]!;
    const bytes = fixed[i]!;
    if (bytes.byteLength === sizes[idx]!) payload.set(bytes, offsets[idx]!);
  }
}

/**
 * 并行读取分片索引，按实际样本大小生成可跳读的 M4A 文件头。读者到达音频区后才向前预取。
 * 封装不支持分片读取时答 null，由调用方回退整轨
 */
export async function openAppleStream(
  plan: AppleStreamPlan,
  audioRoot: string,
  signal: AbortSignal,
  lifetime: AbortSignal,
  request: typeof fetch = fetch,
  repairAlac?: AlacRepairer,
): Promise<AppleStreamFile | null> {
  const streamStop = new AbortController();
  const bgSignal = AbortSignal.any([lifetime, streamStop.signal]);
  const openSignal = AbortSignal.any([signal, bgSignal]);
  let abandoned = new AbortController();
  let mediaSignal = AbortSignal.any([bgSignal, abandoned.signal]);
  const fetchRange = createAppleMediaFetch(request, plan.mediaUrl);
  let init: AppleInit;
  try {
    init = readAppleInit(plan.init);
  } catch (error) {
    if (error instanceof StreamFallbackError) return null;
    throw error;
  }

  const segmentUrlOf = (segment: AppleStreamSegment) => segment.url ?? plan.mediaUrl;
  const inlineFirst =
    plan.codec !== 'alac' &&
    plan.segments[0]!.length > 0 &&
    plan.segments[0]!.length <= INLINE_FIRST_SEGMENT_MAX_BYTES;
  const firstRawBox: { data: Uint8Array | null } = { data: null };
  let earlyFirstPayload: Promise<Uint8Array> | null = null;
  let fragments: AppleFragment[];
  try {
    fragments = await mapLimit(plan.segments, MOOF_WORKERS, async (segment, index) => {
      const segUrl = segmentUrlOf(segment);
      if (index === 0 && inlineFirst) {
        const raw = await fetchRange(segUrl, segment.offset, segment.length, openSignal);
        firstRawBox.data = raw;
        const parsed = readAppleMoof(init, raw, segment);
        if (typeof parsed === 'number') throw new StreamFallbackError('truncated first segment');
        return parsed;
      }
      const initial =
        segment.length > 0 ? Math.min(segment.length, MOOF_PROBE_BYTES) : MOOF_PROBE_BYTES;
      // 单文件清单给出了首片总长。索引和余下字节同时读取，不等索引返回才开始传输音频
      const tail =
        index === 0 && segment.length > initial
          ? fetchRange(segUrl, segment.offset + initial, segment.length - initial, mediaSignal)
          : null;
      tail?.catch(() => {});
      let probeLen = initial;
      let prevBytes = 0;
      for (let pass = 0; pass < 3; pass += 1) {
        const head = await fetchRange(segUrl, segment.offset, probeLen, openSignal, {
          probe: true,
          allowShorter: segment.length === 0,
        });
        const parsed = readAppleMoof(init, head, segment);
        if (typeof parsed !== 'number') {
          if (index === 0) {
            const { dataStart, sampleBytes } = parsed;
            if (tail) {
              earlyFirstPayload = tail.then((rest) => {
                if (dataStart >= initial)
                  return rest.subarray(dataStart - initial, dataStart - initial + sampleBytes);
                const bytes = new Uint8Array(sampleBytes);
                const prefix = Math.min(sampleBytes, initial - dataStart);
                bytes.set(head.subarray(dataStart, dataStart + prefix));
                bytes.set(rest.subarray(0, sampleBytes - prefix), prefix);
                return bytes;
              });
            } else if (head.length >= dataStart + sampleBytes) {
              earlyFirstPayload = Promise.resolve(
                head.subarray(dataStart, dataStart + sampleBytes),
              );
            } else {
              earlyFirstPayload = fetchRange(
                segUrl,
                segment.offset + dataStart,
                sampleBytes,
                mediaSignal,
              );
            }
            earlyFirstPayload.catch(() => {});
          }
          return parsed;
        }
        if (head.byteLength <= prevBytes || parsed <= head.byteLength)
          throw new StreamFallbackError('incomplete moof');
        prevBytes = head.byteLength;
        probeLen = segment.length > 0 ? Math.min(segment.length, parsed) : parsed;
      }
      throw new StreamFallbackError('incomplete moof');
    });
  } catch (error) {
    streamStop.abort();
    if (error instanceof StreamFallbackError) return null;
    throw error;
  }

  let layout: AppleM4aLayout;
  try {
    layout = buildAppleM4aHeader(init, fragments, { forceCo64: plan.codec === 'alac' });
  } catch (error) {
    streamStop.abort();
    if (error instanceof StreamFallbackError) return null;
    throw error;
  }

  async function decryptSegmentPayload(
    payload: Uint8Array,
    segment: AppleStreamSegment,
    fragment: AppleFragment,
    stopSignal: AbortSignal,
  ): Promise<void> {
    const { key, iv } = keyForFragment(plan, segment, fragment);
    decryptAppleFragment(payload, fragment.sizes, key, iv);
    if (plan.codec === 'alac' && plan.alacCookie && repairAlac) {
      await repairAlacPayload(
        payload,
        fragment.sizes,
        plan.alacCookie,
        plan.alacInfo,
        repairAlac,
        stopSignal,
      );
    }
  }

  const firstRaw = firstRawBox.data;
  firstRawBox.data = null;
  const firstFrag = fragments[0]!;
  let firstPlain: Uint8Array | null = null;
  if (inlineFirst) {
    if (!firstRaw) {
      streamStop.abort();
      return null;
    }
    firstPlain = firstRaw.slice(firstFrag.dataStart, firstFrag.dataStart + firstFrag.sampleBytes);
    await decryptSegmentPayload(firstPlain, plan.segments[0]!, firstFrag, openSignal);
  }

  if (openSignal.aborted) {
    streamStop.abort();
    throw new MusicError('cancelled');
  }
  const path = join(audioRoot, `stream-${randomUUID()}.m4a`);
  let handle: FileHandle;
  try {
    await mkdir(audioRoot, { recursive: true });
    handle = await openFile(path, 'wx+', 0o600);
  } catch {
    streamStop.abort();
    throw new MusicError('settings-unavailable');
  }

  const ready = new Array<boolean>(fragments.length).fill(false);
  const inFlight = new Map<number, Promise<void>>();
  let closed = false;
  let activeOps = 0;
  let closeDone: Promise<void> | null = null;
  let wakeClose: (() => void) | null = null;

  async function writeAt(position: number, bytes: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < bytes.byteLength) {
      const { bytesWritten } = await handle.write(
        bytes,
        offset,
        bytes.byteLength - offset,
        position + offset,
      );
      if (bytesWritten <= 0) throw new MusicError('settings-unavailable');
      offset += bytesWritten;
    }
  }

  try {
    await writeAt(0, layout.header);
    if (firstPlain) {
      await writeAt(layout.outOffsets[0]!, firstPlain);
      ready[0] = true;
    }
    if (openSignal.aborted) throw new MusicError('cancelled');
  } catch (error) {
    streamStop.abort();
    await handle.close().catch(() => {});
    await rm(path, { force: true }).catch(() => {});
    throw error;
  }

  async function saveSegment(index: number, bytes: Uint8Array): Promise<void> {
    if (bgSignal.aborted) throw new MusicError('cancelled');
    await decryptSegmentPayload(bytes, plan.segments[index]!, fragments[index]!, bgSignal);
    if (bgSignal.aborted) throw new MusicError('cancelled');
    await writeAt(layout.outOffsets[index]!, bytes);
    ready[index] = true;
  }

  function endOperation(): void {
    activeOps -= 1;
    if (closed && activeOps === 0) wakeClose?.();
  }

  function ensureSegment(index: number): Promise<void> {
    if (ready[index]) return Promise.resolve();
    const existing = inFlight.get(index);
    if (existing) return existing;
    const segment = plan.segments[index]!;
    const fragment = fragments[index]!;
    const pendingFirst = index === 0 ? earlyFirstPayload : null;
    if (pendingFirst) earlyFirstPayload = null;
    activeOps += 1;
    const data =
      pendingFirst ??
      fetchRange(
        segmentUrlOf(segment),
        segment.offset + fragment.dataStart,
        fragment.sampleBytes,
        mediaSignal,
      );
    const task = data
      .then((bytes) => saveSegment(index, bytes))
      .finally(() => {
        inFlight.delete(index);
        endOperation();
      });
    inFlight.set(index, task);
    return task;
  }

  // 预打开时首片可能早于读者失败。只有正式读取才再次尝试，不在后台反复重试
  let firstFailure: unknown = null;
  void ensureSegment(0).catch((error: unknown) => {
    firstFailure = error;
  });

  /** 部分代理只允许较小的范围。合并请求中断后，本次打开的剩余部分按单片读取 */
  let mergeRanges = true;
  const batches = new Map<number, Promise<void>>();
  async function prefetchBatch(indices: readonly number[]): Promise<void> {
    const first = indices[0]!;
    if (indices.length === 1) return ensureSegment(first);
    const last = indices[indices.length - 1]!;
    const start = plan.segments[first]!.offset + fragments[first]!.dataStart;
    const end =
      plan.segments[last]!.offset + fragments[last]!.dataStart + fragments[last]!.sampleBytes;
    const done: (() => void)[] = [];
    let next = 0;
    activeOps += 1;
    const task = fetchRange(segmentUrlOf(plan.segments[first]!), start, end - start, mediaSignal, {
      async progress(bytes) {
        while (next < indices.length) {
          const index = indices[next]!;
          const fragment = fragments[index]!;
          const offset = plan.segments[index]!.offset + fragment.dataStart - start;
          const through = offset + fragment.sampleBytes;
          if (through > bytes.length) break;
          await saveSegment(index, bytes.subarray(offset, through));
          done[next++]!();
        }
      },
    });
    for (const index of indices) {
      const written = new Promise<void>((resolve) => done.push(resolve));
      const waiting = Promise.race([written, task.then(() => {})]);
      waiting.catch(() => {});
      batches.set(index, waiting);
    }
    try {
      await task;
    } catch (error) {
      if (canRetryMediaRead(error)) mergeRanges = false;
      throw error;
    } finally {
      for (const index of indices) batches.delete(index);
      endOperation();
    }
  }

  const workers = plan.codec === 'alac' ? ALAC_PREFETCH_WORKERS : AAC_PREFETCH_WORKERS;
  let prefetching = 0;

  /** 读者向前移动才补充预取。只读文件头或已切走的曲目不会继续整轨下载 */
  function prefetchAfter(current: number, downloading = false): void {
    const until = Math.min(fragments.length, current + 1 + workers * PREFETCH_BATCH_SEGMENTS);
    const busy = (index: number) => ready[index] || inFlight.has(index) || batches.has(index);
    let cursor = current + 1;
    while (prefetching < workers && cursor < until && !bgSignal.aborted) {
      const first = cursor++;
      if (busy(first)) continue;
      // 大分片由下载者读到时单独取，避免几个大响应同时占用缓冲区
      if (downloading && fragments[first]!.sampleBytes > PREFETCH_BATCH_MAX_BYTES) break;
      const batch = [first];
      const firstSeg = plan.segments[first]!;
      const start = firstSeg.offset + fragments[first]!.dataStart;
      // 起播后最先需要的两片单独读，后续再合并相邻范围
      const limit = first < 3 || !mergeRanges ? 1 : PREFETCH_BATCH_SEGMENTS;
      while (cursor < fragments.length && batch.length < limit && !busy(cursor)) {
        const prev = plan.segments[cursor - 1]!;
        const seg = plan.segments[cursor]!;
        const frag = fragments[cursor]!;
        if (
          !seg.length ||
          !prev.length ||
          seg.offset !== prev.offset + prev.length ||
          segmentUrlOf(firstSeg) !== segmentUrlOf(seg) ||
          seg.offset + frag.dataStart + frag.sampleBytes - start > PREFETCH_BATCH_MAX_BYTES
        )
          break;
        batch.push(cursor++);
      }
      prefetching += 1;
      void prefetchBatch(batch)
        .catch(() => {})
        .finally(() => {
          prefetching -= 1;
        });
    }
  }

  async function prepareFirst(start: number, stop: AbortSignal) {
    if (firstFailure && !ready[0] && start < (layout.outOffsets[1] ?? layout.size)) {
      if (
        !canRetryMediaRead(firstFailure) &&
        !(
          firstFailure instanceof MusicError &&
          (firstFailure.code === 'rate-limited' || firstFailure.code === 'cancelled')
        )
      )
        throw firstFailure;
      await untilSignal(ensureSegment(0), stop);
      if (stop.aborted) throw new MusicError('cancelled');
    }
  }

  async function waitForSegment(index: number, stop: AbortSignal) {
    if (stop.aborted || closed) throw new MusicError('cancelled');
    const batch = batches.get(index);
    if (!ready[index] && batch) {
      try {
        await untilSignal(batch, stop);
      } catch (error) {
        if (!canRetryMediaRead(error)) throw error;
      }
    }
    if (stop.aborted || closed) throw new MusicError('cancelled');
    if (!ready[index]) await untilSignal(ensureSegment(index), stop);
    if (stop.aborted || closed) throw new MusicError('cancelled');
  }

  async function* readRange(
    start: number,
    end: number,
    stop: AbortSignal,
  ): AsyncIterable<Uint8Array> {
    let pos = start;
    await prepareFirst(start, stop);
    if (pos < layout.header.byteLength) {
      const headerEnd = Math.min(end + 1, layout.header.byteLength);
      yield layout.header.subarray(pos, headerEnd);
      pos = headerEnd;
    }
    while (pos <= end) {
      if (stop.aborted || closed) throw new MusicError('cancelled');
      const segIdx = findSegmentIndex(layout.outOffsets, fragments, pos);
      if (segIdx < 0) break;
      await waitForSegment(segIdx, stop);
      const segStart = layout.outOffsets[segIdx]!;
      const segEnd = segStart + fragments[segIdx]!.sampleBytes - 1;
      const takeEnd = Math.min(end, segEnd);
      if (end > segEnd) prefetchAfter(segIdx);
      if (segIdx === 0 && firstPlain) {
        yield firstPlain.subarray(pos - segStart, takeEnd - segStart + 1);
        pos = takeEnd + 1;
        continue;
      }
      while (pos <= takeEnd) {
        if (stop.aborted || closed) throw new MusicError('cancelled');
        const length = Math.min(READ_CHUNK, takeEnd - pos + 1);
        const buffer = Buffer.allocUnsafe(length);
        activeOps += 1;
        const { bytesRead } = await handle.read(buffer, 0, length, pos).finally(endOperation);
        if (stop.aborted || closed) throw new MusicError('cancelled');
        if (bytesRead <= 0) throw new MusicError('upstream-unavailable');
        pos += bytesRead;
        yield buffer.subarray(0, bytesRead);
      }
    }
  }

  let readers = 0;
  let idle: NodeJS.Timeout | undefined;
  async function* read(
    start: number,
    end: number,
    readSignal: AbortSignal,
  ): AsyncIterable<Uint8Array> {
    if (closed) throw new MusicError('upstream-unavailable');
    const stop = AbortSignal.any([readSignal, bgSignal]);
    if (stop.aborted) throw new MusicError('cancelled');
    clearTimeout(idle);
    readers += 1;
    try {
      yield* readRange(start, end, stop);
    } finally {
      readers -= 1;
      // 拖动也会取消原请求。给紧随其后的新范围留出接管时间，不中止其他读者共用的传输
      if (readers === 0 && readSignal.aborted && !bgSignal.aborted && activeOps > 0) {
        idle = setTimeout(() => {
          abandoned.abort();
          abandoned = new AbortController();
          mediaSignal = AbortSignal.any([bgSignal, abandoned.signal]);
        }, 200);
        idle.unref();
      }
    }
  }

  function closeHandle(): Promise<void> {
    closeDone ??= (async () => {
      closed = true;
      clearTimeout(idle);
      streamStop.abort();
      if (activeOps > 0) {
        await new Promise<void>((resolve) => {
          wakeClose = resolve;
        });
      }
      await handle.close();
    })();
    return closeDone;
  }

  async function finishDownload(signal: AbortSignal, progress: (written: number) => void) {
    if (closed || readers) throw new MusicError('upstream-unavailable');
    const stop = AbortSignal.any([signal, bgSignal]);
    if (stop.aborted) throw new MusicError('cancelled');
    await prepareFirst(0, stop);
    // 预取可能先写入后面的偏移，文件大小不能表示已经填满的范围
    for (let i = 0; i < fragments.length; i += 1) {
      await waitForSegment(i, stop);
      progress(layout.outOffsets[i]! + fragments[i]!.sampleBytes);
      if (stop.aborted) throw new MusicError('cancelled');
      prefetchAfter(i, true);
    }
    await closeHandle();
  }

  async function close() {
    await closeHandle().catch(() => {});
    await rm(path, { force: true }).catch(() => {});
  }

  return {
    path,
    size: layout.size,
    actualQuality: plan.actualQuality,
    read,
    finishDownload,
    close,
  };
}
