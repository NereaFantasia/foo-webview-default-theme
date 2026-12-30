import { setTimeout as delay } from 'node:timers/promises';
import { MusicError } from '../../src/server/musicError.ts';
import { StreamFallbackError } from './appleMp4.ts';

const MEDIA_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.3';
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i;
/** 单片索引的首次探测字节数，超过时按实际长度补读 */
export const MOOF_PROBE_BYTES = 4096;
const RETRY_DELAYS_MS = [120, 350];
/** 视频正文连续断开但仍在收到数据时，多给一次续传机会 */
const VIDEO_RESUME_MS = 700;
/** 只限制无进展的时间。建连慢时保留原请求，合并预取停住时尽快让读者按片重取 */
const FIRST_BYTE_MS = 15_000;
const IDLE_MS = 3500;
const BATCH_IDLE_MS = 2200;
const PROBE_HEDGE_MS = 750;
const PAYLOAD_HEDGE_MS = 1500;
/** 代理对同一目标最多开八条连接。常规请求共用七条，另一条优先补读 */
const PRIMARY_SLOTS = 7;
/** 同站点同时取 MV 的索引和画面时，声音至少还能用两个常规名额 */
const VIDEO_SLOTS = 5;
/** 不支持 Range 时只共享小文件，较大的交给整轨读取，避免每个索引各下载一份 */
const WHOLE_FILE_LIMIT = 16 * 1024 * 1024;
export const SEGMENT_LIMIT = 64 * 1024 * 1024;

interface ReadOptions {
  readonly probe?: boolean;
  readonly allowShorter?: boolean;
  /** 应答给出资源总长时告知，主备两条连接都可能调用 */
  readonly size?: (total: number) => void;
  /** 返回这次交给封装器的首片样本表末尾偏移，尚未交出时为零 */
  readonly inspect?: (prefix: Uint8Array) => number;
  /** 已连续收到的前缀。只在合并读取时使用，单片写完即可供播放器读取 */
  readonly progress?: (prefix: Uint8Array) => Promise<void>;
}

class Refused extends MusicError {
  constructor() {
    super('upstream-unavailable');
  }
}

export const canRetryMediaRead = (error: unknown): boolean =>
  !(error instanceof Refused || error instanceof StreamFallbackError) &&
  (!(error instanceof MusicError) ||
    error.code === 'upstream-unavailable' ||
    error.code === 'timeout');

const COOLDOWNS = new WeakMap<typeof fetch, Map<string, number>>();

interface Pool {
  active: number;
  readonly waiting: Set<() => void>;
}

const POOLS = new WeakMap<typeof fetch, Map<string, Pool>>();
const spareKey = (host: string) => host + '/spare';

/** 同一目标的曲目共用名额。拿到名额再计时，避免排队中的索引一次发出大量重复请求 */
async function withSlot<T>(
  request: typeof fetch,
  key: string,
  signal: AbortSignal,
  limit: number,
  read: () => Promise<T>,
): Promise<T> {
  if (signal.aborted) throw new MusicError('cancelled');
  const pools = POOLS.get(request) ?? new Map<string, Pool>();
  POOLS.set(request, pools);
  const pool = pools.get(key) ?? { active: 0, waiting: new Set<() => void>() };
  pools.set(key, pool);
  if (pool.active < limit) pool.active += 1;
  else {
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        signal.removeEventListener('abort', cancel);
        resolve();
      };
      const cancel = () => {
        pool.waiting.delete(enter);
        reject(new MusicError('cancelled'));
      };
      pool.waiting.add(enter);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }
  try {
    if (signal.aborted) throw new MusicError('cancelled');
    return await read();
  } finally {
    const next = pool.waiting.values().next().value;
    if (next) {
      pool.waiting.delete(next);
      next();
    } else {
      pool.active -= 1;
      if (!pool.active) pools.delete(key);
    }
  }
}

function cooldown(request: typeof fetch, host: string, retryAfter: string | null): void {
  const now = Date.now();
  const ms =
    retryAfter && /^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : Date.parse(retryAfter ?? '') - now;
  const until = now + (Number.isFinite(ms) ? Math.min(60_000, Math.max(1000, ms)) : 5000);
  const hosts = COOLDOWNS.get(request) ?? new Map<string, number>();
  for (const [name, at] of hosts) if (at <= now) hosts.delete(name);
  hosts.set(host, Math.max(until, hosts.get(host) ?? 0));
  COOLDOWNS.set(request, hosts);
}

function discard(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

async function readWhole(response: Response, limit: number, touch: () => void) {
  const tooLarge = () => new StreamFallbackError('媒体服务器未按范围返回数据');
  if (Number(response.headers.get('content-length')) > limit) {
    discard(response);
    throw tooLarge();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    if (!chunk.length) continue;
    touch();
    size += chunk.length;
    if (size > limit) throw tooLarge();
    chunks.push(chunk);
  }
  if (!size) throw new MusicError('upstream-unavailable');
  return Buffer.concat(chunks, size);
}

interface WholeResponse {
  readonly tag: string | null;
  readonly pending: Promise<Uint8Array>;
  bytes?: Uint8Array;
}

interface PublishedPrefix {
  readonly offset: number;
  readonly bytes: Uint8Array;
  readonly total: number | undefined;
  readonly tag: string | null;
}

function checkWhole(all: Uint8Array, tag: string | null, prefix: PublishedPrefix): void {
  const { offset, bytes, total } = prefix;
  if (
    (total !== undefined && total !== all.length) ||
    (prefix.tag && tag && prefix.tag !== tag) ||
    Buffer.compare(all.subarray(offset, offset + bytes.length), bytes) !== 0
  )
    throw new MusicError('invalid-upstream');
}

/** 只在同一次打开内复用忽略 Range 的完整响应 */
export function createAppleMediaFetch(
  request: typeof fetch,
  mediaUrl: string,
  kind: 'audio' | 'video' = 'audio',
) {
  let whole: WholeResponse | null = null;
  let published: PublishedPrefix | undefined;

  return async function read(
    url: string,
    start: number,
    length: number,
    signal: AbortSignal,
    options: ReadOptions = {},
  ): Promise<Uint8Array> {
    const host = new URL(url).host;
    if (length > SEGMENT_LIMIT || !Number.isSafeInteger(start + length))
      throw new StreamFallbackError('分片范围超出上限');
    const end = start + length - 1;
    const shared = url === mediaUrl && length > 0;
    function verify(all: Uint8Array, tag: string | null, from: number) {
      try {
        checkWhole(all, tag, {
          offset: start + from,
          bytes: data.subarray(from, received),
          total: resourceSize,
          tag: etag,
        });
      } catch (error) {
        if (whole?.bytes === all) whole = null;
        throw error;
      }
    }
    const slice = async (body: Promise<Uint8Array>, tag: string | null) => {
      const all = await body;
      if (signal.aborted) throw new MusicError('cancelled');
      options.size?.(all.length);
      if (start >= all.length || (!options.allowShorter && end >= all.length))
        throw new MusicError('invalid-upstream');
      if (options.inspect && received) verify(all, tag, 0);
      const bytes = Uint8Array.from(all.subarray(start, end + 1));
      await options.progress?.(bytes);
      return bytes;
    };

    async function transfer(
      parent: AbortSignal,
      other?: AbortController,
      startMs = FIRST_BYTE_MS,
    ): Promise<Uint8Array> {
      if (parent.aborted) throw new MusicError('cancelled');
      if ((COOLDOWNS.get(request)?.get(host) ?? 0) > Date.now())
        throw new MusicError('rate-limited');
      if (shared && whole) return slice(whole.pending, whole.tag);
      const stop = new AbortController();
      const scope = AbortSignal.any([parent, stop.signal]);
      const expire = () => {
        if (startMs === FIRST_BYTE_MS && !received) other?.abort();
        stop.abort();
      };
      let timer = setTimeout(expire, options.progress ? BATCH_IDLE_MS : startMs);
      let started = false;
      const touch = () => {
        if (started) return timer.refresh();
        started = true;
        other?.abort();
        clearTimeout(timer);
        timer = setTimeout(expire, options.progress ? BATCH_IDLE_MS : IDLE_MS);
      };
      const from = start + received;
      try {
        const response = await request(url, {
          method: 'GET',
          headers: {
            'User-Agent': MEDIA_USER_AGENT,
            Accept: '*/*',
            ...(length ? { Range: 'bytes=' + from + '-' + end } : {}),
          },
          redirect: 'manual',
          signal: scope,
        });
        if (scope.aborted) {
          discard(response);
          throw new MusicError('cancelled');
        }
        const { status } = response;
        if (status !== 200 && status !== 206) {
          discard(response);
          if (status === 429) {
            cooldown(request, host, response.headers.get('retry-after'));
            throw new MusicError('rate-limited');
          }
          if (status === 401 || status === 403 || status === 404 || status === 410)
            throw new Refused();
          throw new MusicError('upstream-unavailable');
        }
        if (!length) return await readWhole(response, SEGMENT_LIMIT, touch);
        if (status === 200 && !shared && options.probe && start === 0) {
          // 独立分片有时忽略 Range，续传遇到 200 也从响应开头覆盖，不能把两次的前缀拼在一起
          let prefix = 0;
          const total = Number(response.headers.get('content-length'));
          if (total) options.size?.(total);
          for await (const chunk of response.body ?? []) {
            if (scope.aborted) throw new MusicError('timeout');
            if (!chunk.byteLength) continue;
            touch();
            const take = Math.min(length - prefix, chunk.byteLength);
            data.set(chunk.subarray(0, take), prefix);
            prefix += take;
            received = prefix;
            if (prefix === length) return data;
          }
          if (options.allowShorter && prefix) {
            options.size?.(prefix);
            return data.subarray(0, prefix);
          }
          throw new MusicError('upstream-unavailable');
        }
        const tag = response.headers.get('etag');
        if (status === 200) {
          if (!shared) return await slice(readWhole(response, SEGMENT_LIMIT, touch), tag);
          if (whole) discard(response);
          else {
            // 首片样本表先到时，共享完整响应之前先核对已交出的前缀
            const result: WholeResponse = {
              tag,
              pending: readWhole(response, WHOLE_FILE_LIMIT, touch)
                .then((all) => {
                  if (published) checkWhole(all, tag, published);
                  result.bytes = all;
                  return all;
                })
                .catch((error: unknown) => {
                  if (whole === result) whole = null;
                  throw error;
                }),
            };
            whole = result;
          }
          return await slice(whole.pending, whole.tag);
        }
        const span = response.headers.get('content-range');
        const match = span && CONTENT_RANGE.exec(span);
        const total = match && match[3] !== '*' ? Number(match[3]) : undefined;
        if (
          (received > 0 &&
            (!match ||
              (resourceSize !== undefined && total !== resourceSize) ||
              (etag && tag && etag !== tag))) ||
          (span &&
            (!match ||
              Number(match[1]) !== from ||
              Number(match[2]) > end ||
              Number(match[2]) < from ||
              (total !== undefined && (!Number.isSafeInteger(total) || Number(match[2]) >= total))))
        ) {
          discard(response);
          throw new MusicError('invalid-upstream');
        }
        if (total !== undefined) options.size?.(total);
        const limit = match ? Number(match[2]) - start + 1 : length;
        for await (const chunk of response.body ?? []) {
          if (scope.aborted) throw new MusicError('timeout');
          if (!chunk.byteLength) continue;
          if (received + chunk.byteLength > limit) throw new MusicError('invalid-upstream');
          // 主备连接可能以相反的顺序送达响应头和正文。续传只认实际提供前缀的那一份
          if (!received) {
            resourceSize = total;
            etag = tag;
          }
          touch();
          data.set(chunk, received);
          received += chunk.byteLength;
          // 整文件先到时，反过来在交出样本表之前核对；首个块不一定包含完整的表
          if (shared && options.inspect && !published && whole?.bytes) {
            verify(whole.bytes, whole.tag, verified);
            verified = received;
          }
          const through = options.inspect?.(data.subarray(0, received));
          if (shared && through && !published) {
            // 只留已交出的样本表，不保留整片正文；后续写入文件前正文会被原地处理
            published = {
              offset: start,
              bytes: data.slice(0, through),
              total: resourceSize,
              tag: etag,
            };
          }
          if (options.progress) await options.progress(data.subarray(0, received));
        }
        if (received === length) return data;
        if (options.allowShorter && received && (!match || received === limit))
          return data.subarray(0, received);
        throw new MusicError('upstream-unavailable');
      } catch (error) {
        if (parent.aborted) throw new MusicError('cancelled');
        if (stop.signal.aborted) throw new MusicError('timeout');
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }

    const data = new Uint8Array(length);
    let received = 0;
    let verified = 0;
    let resourceSize: number | undefined;
    let etag: string | null = null;

    async function firstRead(): Promise<Uint8Array> {
      const main = new AbortController();
      const spare = new AbortController();
      const scope = AbortSignal.any([signal, main.signal]);
      const wait = options.probe ? PROBE_HEDGE_MS : PAYLOAD_HEDGE_MS;
      try {
        const first = transfer(scope, spare);
        const early = await Promise.race([first, delay(wait, null, { signal: scope })]);
        if (early !== null) return early;
        if (spare.signal.aborted || whole) return await first;
        const spareSignal = AbortSignal.any([signal, spare.signal]);
        const second = withSlot(request, spareKey(host), spareSignal, 1, () =>
          transfer(spareSignal, main, IDLE_MS),
        );
        return await Promise.any([first, second]).catch((errors: AggregateError) => {
          if (main.signal.aborted) throw errors.errors[1];
          if (spare.signal.aborted) throw errors.errors[0];
          throw errors.errors.find((err) => !canRetryMediaRead(err)) ?? errors.errors[0];
        });
      } finally {
        main.abort();
        spare.abort();
      }
    }

    function acquire(): Promise<Uint8Array> {
      return withSlot(request, host, signal, PRIMARY_SLOTS, () =>
        !received && !options.progress ? firstRead() : transfer(signal),
      );
    }

    for (let attempt = 0; ; attempt += 1) {
      const before = received;
      // 没有补读时小索引可以借用空闲连接。迟迟收不到正文就归还，回到常规队列重试
      const pools = POOLS.get(request);
      const borrow =
        kind === 'audio' &&
        attempt === 0 &&
        options.probe &&
        length <= MOOF_PROBE_BYTES &&
        pools?.get(host)?.active === PRIMARY_SLOTS &&
        !pools.has(spareKey(host));
      try {
        if (borrow)
          return await withSlot(request, spareKey(host), signal, 1, () =>
            transfer(signal, undefined, PROBE_HEDGE_MS),
          );
        if (kind === 'video')
          return await withSlot(request, host + '/video', signal, VIDEO_SLOTS, acquire);
        return await acquire();
      } catch (error) {
        if (signal.aborted) throw new MusicError('cancelled');
        if (!canRetryMediaRead(error)) throw error;
        const wait =
          RETRY_DELAYS_MS[attempt] ??
          (attempt === RETRY_DELAYS_MS.length &&
          kind === 'video' &&
          !options.probe &&
          received > before
            ? VIDEO_RESUME_MS
            : undefined);
        if (
          wait === undefined ||
          options.progress ||
          (!borrow && error instanceof MusicError && error.code === 'timeout' && !received) ||
          (received === length && length > 0)
        )
          throw error instanceof MusicError ? error : new MusicError('upstream-unavailable');
        // 同一前缀反复中断时改用原范围。首片索引已经交出后不能再换掉它的前缀
        if (
          before > 0 &&
          !options.inspect &&
          attempt + 1 === RETRY_DELAYS_MS.length &&
          received < length / 2
        )
          received = 0;
        await delay(wait, undefined, { signal }).catch(() => {
          throw new MusicError('cancelled');
        });
      }
    }
  };
}
