import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { connectedWithin, type BackendConnection } from '../server/backendConnection.ts';
import {
  COVER_CACHE_KEY,
  COVER_ENTRY_BYTES,
  COVER_ETAG,
  COVER_IMAGE_TYPE,
  COVER_LOOKUP_LIMIT,
  coverImagePath,
  readCoverLookup,
} from '../server/coverCacheProtocol.ts';
import { readStoreUsage, type StoreUsage } from '../server/storeUsage.ts';

/** 同一轮查询的收集时长，毫秒：宿主答地址时各张分散在不同的任务里 */
const BATCH_MS = 10;
/** 用户停手多久之后才在后台向宿主取图，毫秒 */
const IDLE_MS = 1000;
/** 后台队列的长度上限，满了丢掉最早排进来的 */
const QUEUE_LIMIT = 1000;
const REQUEST_TIMEOUT_MS = 5000;
/** 算作用户还在操作的事件；滚动用捕获阶段收到各个滚动区的 */
const INPUT_EVENTS = ['pointerdown', 'wheel', 'scroll', 'touchstart'] as const;

export interface CoverThumbs {
  /**
   * 宿主封面地址对应的显示地址：存着的答回环上的缩略图地址，其余（没存、不是宿主封面地址、后端没连上、查询失败）
   * 答原地址。启动时后端还没连上先等一次。答了缩略图地址的，本次启动第一次用到时在后台向宿主核对一次
   */
  local(url: string): Promise<string>;
  /** 宿主地址已成功显示：用户停手后取一份存起来。本次启动排过的不再排 */
  keep(url: string): void;
  /** `local` 答的缩略图地址加载失败：丢掉记下的这一条，之后的 `local` 重新查询 */
  forget(url: string): void;
  /** 后台核对发现宿主那边的图换了或没了，以原地址调 `listener`，之后 `local` 答新的结果。答退订的函数 */
  subscribe(listener: (url: string) => void): () => void;
  /** 本地服务里存着的缩略图的张数与字节数；后端没连上或读不出时抛出 */
  usage(): Promise<StoreUsage>;
  /**
   * 清空存着的缩略图：答过缩略图地址的各张都通知订阅方，之后 `local` 答原地址，显示过的照常再存一份。
   * 后端没连上或清不掉时抛出
   */
  clear(): Promise<void>;
  dispose(): void;
}

export interface CoverThumbsOptions {
  /** 向宿主取图，缺省 `fetch` */
  readonly request?: (url: string, init?: RequestInit) => Promise<Response>;
  /** 等到用户停手；缺省按文档上的输入与滚动计时 */
  readonly idle?: () => Promise<void>;
}

interface Hit {
  readonly id: number;
  readonly etag: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

function watchInput(): { idle(): Promise<void>; stop(): void } {
  let last = performance.now();
  const mark = () => {
    last = performance.now();
  };
  for (const name of INPUT_EVENTS)
    document.addEventListener(name, mark, { capture: true, passive: true });
  return {
    async idle() {
      for (let wait = IDLE_MS; wait > 0; wait = last + IDLE_MS - performance.now())
        await sleep(wait);
    },
    stop() {
      for (const name of INPUT_EVENTS) document.removeEventListener(name, mark, { capture: true });
    },
  };
}

/**
 * 本地封面的持久缩略图：宿主的封面每次启动都要重新解码，存在本地服务里的缩略图从回环地址直接出。
 * 向宿主取图存档与核对都排进一条后台队列，一次一张，等用户停手才做，不与前台的封面抢宿主的取图队列
 */
export function startCoverThumbs(
  store: Store,
  backend: Pick<BackendConnection, 'request' | 'port' | 'failed'>,
  options: CoverThumbsOptions = {},
): CoverThumbs {
  const request = options.request ?? ((url, init) => fetch(url, init));
  const input = options.idle ? null : watchInput();
  const idle = options.idle ?? (() => input?.idle() ?? Promise.resolve());
  const connected = connectedWithin(store, backend);
  /** 本次启动查到存着的，按原地址 */
  const hits = new Map<string, Hit>();
  /** 本次启动排进过后台队列的原地址 */
  const queued = new Set<string>();
  const jobs: { readonly url: string; readonly check: boolean }[] = [];
  const waiting = new Map<string, ((shown: string) => void)[]>();
  const listeners = new Set<(url: string) => void>();
  let read = '';
  let batch: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let disposed = false;

  const send = (path: string, body: unknown) =>
    backend.request(path, body, { timeoutMs: REQUEST_TIMEOUT_MS });

  function shownOf(url: string): string | undefined {
    const hit = hits.get(url);
    const port = store.get(backend.port);
    if (!hit || port === null || !read) return undefined;
    enqueue(url, true);
    return `http://127.0.0.1:${String(port)}${coverImagePath(hit.id, read)}`;
  }

  async function lookup(urls: string[]): Promise<void> {
    if (!(await connected()) || disposed) return;
    try {
      const reply = readCoverLookup(await send('/covers/lookup', { keys: urls }));
      if (!reply) return;
      read = reply.read;
      for (const hit of reply.hits) hits.set(hit.key, { id: hit.id, etag: hit.etag });
    } catch {
      // 查不到就照旧向宿主取
    }
  }

  async function flush(): Promise<void> {
    batch = undefined;
    const entries = [...waiting];
    waiting.clear();
    for (let at = 0; at < entries.length; at += COVER_LOOKUP_LIMIT) {
      const chunk = entries.slice(at, at + COVER_LOOKUP_LIMIT);
      await lookup(chunk.map(([url]) => url));
      for (const [url, resolvers] of chunk) {
        const shown = (!disposed && shownOf(url)) || url;
        for (const resolve of resolvers) resolve(shown);
      }
    }
  }

  function enqueue(url: string, check: boolean): void {
    if (disposed || queued.has(url)) return;
    queued.add(url);
    jobs.push({ url, check });
    if (jobs.length > QUEUE_LIMIT) jobs.shift();
    if (!running) void run();
  }

  async function run(): Promise<void> {
    running = true;
    try {
      while (jobs.length > 0 && !disposed) {
        await idle();
        const job = jobs.shift();
        if (!job || disposed || !(await connected())) break;
        try {
          await (job.check ? verify(job.url) : save(job.url));
        } catch {
          // 这一张本次启动不再试
        }
      }
    } finally {
      running = false;
    }
  }

  /** 把宿主答的图交给本地服务存下；类型、大小或 ETag 不合格的不存 */
  async function put(url: string, response: Response): Promise<void> {
    const blob = await response.blob();
    const etag = response.headers.get('ETag') ?? '';
    if (blob.size === 0 || blob.size > COVER_ENTRY_BYTES || !COVER_IMAGE_TYPE.test(blob.type))
      return;
    if (!COVER_ETAG.test(etag)) return;
    await send('/covers/put', { key: url, etag, type: blob.type, data: await base64(blob) });
  }

  async function save(url: string): Promise<void> {
    if (hits.has(url)) return;
    const response = await request(url);
    if (response.ok) await put(url, response);
  }

  /** 带存档时的 ETag 问宿主：没变（304）不动；换了（200）存新的；没了（404）删掉。后两种通知订阅方 */
  async function verify(url: string): Promise<void> {
    const hit = hits.get(url);
    if (!hit) return;
    const response = await request(url, { headers: { 'If-None-Match': hit.etag } });
    if (response.status === 304) return;
    if (response.status === 404) await send('/covers/drop', { key: url });
    else if (response.ok) await put(url, response);
    else return;
    hits.delete(url);
    for (const listener of listeners) listener(url);
  }

  return {
    local(url) {
      if (disposed || !COVER_CACHE_KEY.test(url)) return Promise.resolve(url);
      const shown = shownOf(url);
      if (shown) return Promise.resolve(shown);
      return new Promise((resolve) => {
        const list = waiting.get(url);
        if (list) list.push(resolve);
        else waiting.set(url, [resolve]);
        batch ??= setTimeout(() => void flush(), BATCH_MS);
      });
    },
    keep(url) {
      if (COVER_CACHE_KEY.test(url) && !hits.has(url)) enqueue(url, false);
    },
    forget(url) {
      hits.delete(url);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async usage() {
      const usage = readStoreUsage(await send('/covers/stats', {}));
      if (!usage) throw new Error('缩略图占用的应答无效');
      return usage;
    },
    async clear() {
      await send('/covers/clear', {});
      const shown = [...hits.keys()];
      hits.clear();
      queued.clear();
      jobs.length = 0;
      for (const url of shown) for (const listener of listeners) listener(url);
    },
    dispose() {
      disposed = true;
      clearTimeout(batch);
      input?.stop();
      jobs.length = 0;
      for (const [url, resolvers] of waiting) for (const resolve of resolvers) resolve(url);
      waiting.clear();
    },
  };
}

export const coverThumbsKey = serviceKey<CoverThumbs>('coverThumbs');
