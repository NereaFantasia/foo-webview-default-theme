import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { addAbortSignal, type Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { GainSlot } from './m4aReplayGain.ts';
import { createTrackStorage, type TrackBuffer, type TrackDirectory } from './trackBuffer.ts';

/**
 * 预取整首音频，供播放和整轨分析重复读取。分析要把同一首读好几遍（波形、分频与 BPM、DR），
 * 而宿主的解码接口都是自己打开地址，既不共用播放时已解出的数据，也不能边下边分析。
 * 因此由页面先通知后端留下这一首。下载的数据由所有读者共用，小文件分块留在内存中，大文件写入临时目录。
 * 地址不能变：宿主只对已入队的地址缓存了技术信息
 *
 * 正在播放和即将播放的曲目（`onlinePrefetch.ts`）也用这条通知，往回拖时复用已下载的部分。
 * 来源包直接交出的文件仍经包读取
 *
 * 只在页面通知时才下载：没有通知的曲目照旧逐次转发，fb2k 入队时的探测也不会触发整首下载。
 * 通知之后没有读者、又没下完时，过一段时间就撤掉（说明跳过了这首）。下完的保留一段时间，供重复的读取使用。
 * 长度未知或过大的不留，读取退回逐次向上游请求
 */

/** 单首最多留这么多字节，更大的（高解析无损）不留 */
const MAX_TRACK_BYTES = 256 * 1024 * 1024;
/** 当前曲目和下一首共用这两个名额。新预取只替换没有读者且最久未用的一首 */
const MAX_HELD = 2;
/** 没有读者时，没下完的等 `ABANDON_MS` 就撤掉，下完的保留 `KEEP_MS`，毫秒 */
const ABANDON_MS = 45_000;
const KEEP_MS = 3 * 60_000;
/** 上游中途断开后，等这么久再从已下载的字节处续传，毫秒。连续失败超过这几次就放弃，下载到新数据后重新计数 */
const RESUME_DELAYS_MS = [500, 1000, 2000];
/** 每次写给读者的最大字节数，使背压按这个粒度起作用 */
const WRITE_BYTES = 1024 * 1024;
/**
 * 还在下载时，读取的起点超出已下载的部分这么多就不等下载，由调用方逐次转发。
 * 长的曲目整首下完要好一阵，往前拖到还没下到的地方时直接向上游取更快
 */
const AHEAD_BYTES = 1024 * 1024;
/** 近距离跳读最多等预取追上这么久，单位为毫秒。顺序读取不受此限制 */
const SEEK_WAIT_MS = 250;

/** 从 `offset` 起打开上游。应答必须正好从 `offset` 接上且总长已知，否则返回 null */
export type HoldOpener = (
  offset: number,
  signal: AbortSignal,
) => Promise<{
  body: Readable;
  total: number;
  type: string | null;
  gainSlot?: GainSlot | undefined;
} | null>;

interface Held {
  readonly total: number;
  readonly type: string | null;
  readonly gainSlot?: GainSlot | undefined;
  readonly data: TrackBuffer;
  state: 'filling' | 'done' | 'failed' | 'storage-error';
}

/** 重新取地址时可能换了音源。长度相同的音频也要核对格式和增益标签的版本 */
function canResume(entry: Held, next: Pick<Held, 'total' | 'type' | 'gainSlot'>): boolean {
  return (
    next.total === entry.total &&
    next.type === entry.type &&
    next.gainSlot?.version === entry.gainSlot?.version
  );
}

/** 从请求打开到读完只占一个名额，上游应答的顺序不影响淘汰顺序 */
interface Slot {
  readonly key: string;
  readonly open: HoldOpener;
  track: Held | null;
  readers: number;
  dropWhenIdle?: boolean;
  timer: NodeJS.Timeout | undefined;
  /** 中止这一首的下载。`signal` 还会随整个模块的释放一起中止 */
  readonly stop: AbortController;
  readonly signal: AbortSignal;
  /** 临时文件失效只中止预取。更换来源还要中止已开始的逐段续读 */
  readonly source: AbortSignal;
  readonly waiters: Set<() => void>;
}

type ByteRange = { start: number; end: number } | 'unsatisfiable' | null;

/** 单段 Range，两端都含。没带或不认识的写法（多段）返回 null，按整首给出。落在整首之外返回 `unsatisfiable` */
function rangeOf(header: string | undefined, total: number): ByteRange {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (match[1] === '' && match[2] === '')) return null;
  const start = match[1] === '' ? Math.max(0, total - Number(match[2])) : Number(match[1]);
  const end =
    match[1] === '' || match[2] === '' ? total - 1 : Math.min(Number(match[2]), total - 1);
  return start >= total || start > end ? 'unsatisfiable' : { start, end };
}

/** 跳读时等目标字节，其他请求等首次打开或下一段数据。断开时立即撤销等待 */
function waitForData(slot: Slot, response: ServerResponse, target?: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      slot.waiters.delete(wake);
      response.off('close', finish);
      resolve();
    };
    const wake = () => {
      const track = slot.track;
      if (target !== undefined && track?.state === 'filling' && track.data.filled <= target) return;
      finish();
    };
    const timer = target === undefined ? undefined : setTimeout(finish, SEEK_WAIT_MS);
    slot.waiters.add(wake);
    response.once('close', finish);
  });
}

export function createTrackHold(directory?: TrackDirectory) {
  const lifetime = new AbortController();
  let source = new AbortController();
  const held = new Map<string, Slot>();
  // 缓存失效后，已开始的响应仍可能使用旧文件。最后一位读者结束前保留原名额
  const retiring = new Set<Slot>();
  const storage = createTrackStorage(directory, MAX_HELD);

  function release(slot: Slot): void {
    if (!slot.track || held.get(slot.key) === slot) return;
    if (slot.readers) {
      retiring.add(slot);
      return;
    }
    retiring.delete(slot);
    storage.close(slot.track.data);
    slot.track = null;
  }

  function notify(slot: Slot): void {
    for (const wake of slot.waiters) wake();
  }

  function discard(slot: Slot): void {
    clearTimeout(slot.timer);
    if (held.get(slot.key) === slot) held.delete(slot.key);
    if (slot.track?.state !== 'done') {
      if (slot.track?.state === 'filling') slot.track.state = 'failed';
      slot.stop.abort();
    }
    notify(slot);
    release(slot);
  }

  /** 清除请求优先于保留时间，仍有读者时延后到最后一个响应结束 */
  function arm(slot: Slot): void {
    clearTimeout(slot.timer);
    if (slot.readers > 0 || held.get(slot.key) !== slot) return;
    if (slot.dropWhenIdle) return discard(slot);
    slot.timer = setTimeout(
      () => discard(slot),
      slot.track?.state === 'done' ? KEEP_MS : ABANDON_MS,
    );
    slot.timer.unref();
  }

  /** 下一首可能比当前曲目更早登记。读取和再次预取都更新顺序，避免换曲后先淘汰正在放的曲目 */
  function retain(slot: Slot): void {
    held.delete(slot.key);
    held.set(slot.key, slot);
    arm(slot);
  }

  /** 上游断开时从已经写完的字节处续传，存储失败时直接改由来源提供数据 */
  async function fill(slot: Slot, entry: Held, first: Readable): Promise<void> {
    const { signal, open } = slot;
    let body: Readable | null = first;
    try {
      for (let failures = 0; entry.data.filled < entry.total;) {
        try {
          if (!body) {
            const next = await open(entry.data.filled, signal);
            if (signal.aborted || !next || !canResume(entry, next)) {
              next?.body.destroy();
              throw new Error('续传接不上');
            }
            body = next.body;
          }
          for await (const chunk of addAbortSignal(signal, body)) {
            signal.throwIfAborted();
            const bytes =
              chunk instanceof Uint8Array
                ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
                : Buffer.from(String(chunk));
            if (!bytes.length) continue;
            try {
              await entry.data.append(bytes);
            } catch {
              entry.state = 'storage-error';
              discard(slot);
              return;
            }
            signal.throwIfAborted();
            failures = 0;
            notify(slot);
            if (entry.data.filled >= entry.total) break;
          }
        } catch {
          signal.throwIfAborted();
        }
        body?.destroy();
        body = null;
        if (entry.data.filled >= entry.total) break;
        if (failures >= RESUME_DELAYS_MS.length) throw new Error('上游不可用');
        await delay(RESUME_DELAYS_MS[failures] ?? 0, undefined, { signal });
        failures += 1;
      }
      entry.state = 'done';
    } catch {
      body?.destroy();
      discard(slot);
    } finally {
      notify(slot);
      arm(slot);
    }
  }

  /** 名额都有人用时跳过这次预取，播放仍可逐次转发 */
  function makeRoom(): boolean {
    if (held.size + retiring.size < MAX_HELD) return true;
    for (const slot of held.values()) {
      if (slot.readers > 0) continue;
      discard(slot);
      return true;
    }
    return false;
  }

  /** 打开失败时让读者退回逐次转发，由那条路径报告错误 */
  async function begin(slot: Slot): Promise<void> {
    const { signal, open } = slot;
    try {
      const opened = await open(0, signal);
      if (
        !opened ||
        signal.aborted ||
        !Number.isSafeInteger(opened.total) ||
        opened.total <= 0 ||
        opened.total > MAX_TRACK_BYTES
      ) {
        opened?.body.destroy();
        discard(slot);
        return;
      }
      // 建文件期间，上游可能断开，旧名额也可能已被下一次预取替换
      const onError = () => discard(slot);
      opened.body.once('error', onError);
      const data = await storage.create(opened.total, signal);
      opened.body.off('error', onError);
      if (!data || signal.aborted) {
        opened.body.destroy();
        if (data) storage.close(data);
        discard(slot);
        return;
      }
      slot.track = {
        total: opened.total,
        type: opened.type,
        gainSlot: opened.gainSlot,
        data,
        state: 'filling',
      };
      notify(slot);
      void fill(slot, slot.track, opened.body);
    } catch {
      discard(slot);
    }
  }

  function clear(): void {
    const previous = source;
    source = new AbortController();
    for (const slot of [...held.values()]) discard(slot);
    previous.abort();
  }

  const has = (key: string): boolean => held.has(key);

  /** 清除预取时，已经开始的读者仍可读到结尾。空闲文件在清除操作返回前关闭 */
  async function clearIdle(): Promise<void> {
    for (const slot of held.values()) {
      if (slot.readers) slot.dropWhenIdle = true;
      else discard(slot);
    }
    await storage.flush();
  }

  async function reply(slot: Slot, entry: Held, range: ByteRange, response: ServerResponse) {
    if (range === 'unsatisfiable') {
      response.writeHead(416, {
        'Content-Range': `bytes */${entry.total}`,
        'Cache-Control': 'no-store',
      });
      response.end();
      return true;
    }
    const { start, end } = range ?? { start: 0, end: entry.total - 1 };
    // 预读的文件可能早于整曲测量。每个响应单独选择标签，不覆盖仍在读取的内存
    const tag = entry.gainSlot;
    const patch =
      tag && start < tag.offset + tag.length && end >= tag.offset
        ? { at: tag.offset, bytes: tag.bytes() }
        : null;
    const client = new AbortController();
    const connected = AbortSignal.any([client.signal, lifetime.signal]);
    const stop = () => client.abort();
    response.once('close', stop);
    let at = start;

    async function write(bytes: Buffer, signal = connected) {
      if (!response.headersSent) {
        response.writeHead(range ? 206 : 200, {
          ...(entry.type ? { 'Content-Type': entry.type } : {}),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          'Content-Length': end - start + 1,
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${entry.total}` } : {}),
        });
      }
      const from = at;
      const limit = Math.min(end + 1, from + bytes.length);
      while (at < limit) {
        signal.throwIfAborted();
        let upto = Math.min(limit, at + WRITE_BYTES);
        if (patch && at < patch.at) upto = Math.min(upto, patch.at);
        const inside = patch && at >= patch.at && at < patch.at + patch.bytes.length;
        if (inside) upto = Math.min(upto, patch.at + patch.bytes.length);
        const accepted = response.write(
          inside
            ? patch.bytes.subarray(at - patch.at, upto - patch.at)
            : bytes.subarray(at - from, upto - from),
        );
        at = upto;
        if (!accepted) await once(response, 'drain', { signal });
      }
    }

    // 临时文件失效时，响应可能已发出一部分。每个读者按自己的进度续读，仍使用发响应头时的增益
    async function resume() {
      const signal = AbortSignal.any([connected, slot.source]);
      for (let failures = 0; at <= end;) {
        signal.throwIfAborted();
        const next = await slot.open(at, signal).catch(() => null);
        if (next && (signal.aborted || !canResume(entry, next))) {
          next.body.destroy();
          throw new Error('无法接续当前音频');
        }
        if (next) {
          try {
            for await (const part of addAbortSignal(signal, next.body)) {
              const bytes =
                part instanceof Uint8Array
                  ? Buffer.from(part.buffer, part.byteOffset, part.byteLength)
                  : Buffer.from(String(part));
              if (!bytes.length) continue;
              await write(bytes, signal);
              if (at > end) return;
              failures = 0;
            }
          } catch (error) {
            if (response.destroyed || signal.aborted || at > end) throw error;
          }
        }
        const wait = RESUME_DELAYS_MS[failures++];
        if (wait === undefined) throw new Error('来源返回的音频不完整');
        await delay(wait, undefined, { signal });
      }
    }

    try {
      while (at <= end) {
        if (response.destroyed) return true;
        if (entry.state === 'storage-error') {
          if (!response.headersSent) return false;
          await resume();
          break;
        }
        if (at >= entry.data.filled) {
          if (entry.state === 'failed') throw new Error('音频预取已中断');
          await waitForData(slot, response);
          continue;
        }
        let bytes: Buffer;
        try {
          bytes = await entry.data.read(at, Math.min(entry.data.filled, end + 1));
        } catch {
          entry.state = 'storage-error';
          discard(slot);
          continue;
        }
        if (!response.destroyed) await write(bytes);
      }
      response.end();
    } catch {
      if (!response.headersSent && !response.destroyed && !connected.aborted) return false;
      response.destroy();
    } finally {
      response.off('close', stop);
    }
    return true;
  }

  return {
    diskBytes: storage.diskBytes,
    clearIdle,
    /** 这首已通知过，可能还在等待上游或下载中 */
    has,
    /** 重复通知延长保留时间，沿用原来的下载。立即返回，下载在后台进行 */
    prepare(key: string, open: HoldOpener): void {
      if (lifetime.signal.aborted) return;
      const existing = held.get(key);
      if (existing) return retain(existing);
      if (!makeRoom()) return;
      const stop = new AbortController();
      const slot: Slot = {
        key,
        open,
        stop,
        signal: AbortSignal.any([lifetime.signal, stop.signal]),
        source: source.signal,
        track: null,
        readers: 0,
        timer: undefined,
        waiters: new Set(),
      };
      retain(slot);
      void begin(slot);
    },
    /**
     * 用预取的内容响应请求，还在等上游应答的就等待。
     * 曲目没留住、跳读距离过远或等待超时，返回 false。此时尚未写响应，调用方可按原范围转发
     */
    async serve(key: string, request: IncomingMessage, response: ServerResponse): Promise<boolean> {
      if (response.destroyed) return true;
      const slot = held.get(key);
      if (!slot) return false;
      slot.readers += 1;
      retain(slot);
      try {
        if (!slot.track) await waitForData(slot, response);
        if (response.destroyed) return true;
        const entry = slot.track;
        if (!entry || entry.state === 'failed' || entry.state === 'storage-error') return false;
        const range = rangeOf(request.headers.range, entry.total);
        if (range && range !== 'unsatisfiable' && range.start > entry.data.filled) {
          if (range.start > entry.data.filled + AHEAD_BYTES) return false;
          await waitForData(slot, response, range.start);
          if (response.destroyed) return true;
          if (range.start >= entry.data.filled || slot.signal.aborted) return false;
        }
        return await reply(slot, entry, range, response);
      } finally {
        slot.readers -= 1;
        release(slot);
        arm(slot);
      }
    },
    /** 全部丢弃，在途的下载中止 */
    clear,
    dispose(): void {
      lifetime.abort();
      clear();
    },
  };
}
