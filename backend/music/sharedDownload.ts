import { lstat, mkdir, open as openFile, readdir, rm, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord } from '../../src/server/musicObjects.ts';
import type { MusicResource } from '../../src/server/musicProtocol.ts';
import type { MusicSourceBytes } from '../../src/server/musicSource.ts';

/** 下载领先最远那个读者的字节数，超出就暂停：没人读的文件最多白下这么多 */
const LEAD_BYTES = 32 * 1024 * 1024;
/** 读者要的位置在某条连接前方这么多字节之内时，等它下到，不另起连接 */
const AHEAD_BYTES = 2 * 1024 * 1024;
/** 每个文件同时最多几条连接：两个读者各自跳读时各用一条，不互相掐断 */
const MAX_CONNECTIONS = 2;
/** 留在磁盘上的文件数：正在放的与下一首 */
const KEPT_FILES = 2;
/** 地址到期前这么久就重新取 */
const EXPIRY_MARGIN_MS = 60_000;
/** 这么久收不到数据就断开重连 */
const IDLE_MS = 15_000;
/** 连续失败时的重试间隔；都用完还失败，等在这段的读取报上游不可用 */
const RETRY_DELAYS_MS = [500, 1000, 2000];
const READ_CHUNK = 256 * 1024;
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/;

/** 一个文件的上游 */
export interface SharedSource {
  /** `stale` 是打不开或快到期的上一份地址；为 null 时可以答缓存里的 */
  resolve(stale: MusicResource | null): Promise<MusicResource>;
  /** 按范围打开地址，答响应头就绪的应答 */
  open(url: string, range: string, signal: AbortSignal): Promise<IncomingMessage>;
}

export interface SharedDownloads {
  /** 预取和音画共享下载第一次写入前，必须先清理上次运行的临时文件。失败后下次调用可重试 */
  prepareDirectory(): Promise<string>;
  /** 启动时未能清理的音频文件字节数。目录不可读时报告失败 */
  staleBytes(): Promise<number>;
  /**
   * 同一个键的几个读者共用一份下载，数据写进临时文件。打开时向上游要文件大小，从开头起下载；
   * 之后按读者的位置补下缺的段，领先读者太多时暂停
   */
  open(key: string, source: SharedSource): Promise<MusicSourceBytes>;
  /** 丢掉没有读者的文件，下次打开重新取地址 */
  clear(): void;
  dispose(): Promise<void>;
}

interface Connection {
  /** 下一个要写的位置 */
  pos: number;
  readonly abort: AbortController;
}

interface SharedFile {
  readonly key: string;
  readonly path: string;
  readonly handle: FileHandle;
  readonly size: number;
  readonly source: SharedSource;
  resource: MusicResource;
  refreshing: Promise<MusicResource> | null;
  /** 已下载的段，左闭右开，按起点排序、互不相邻 */
  readonly done: [number, number][];
  readonly connections: Set<Connection>;
  /** 正在读的位置；没有读者时下载按最后一次读到的位置暂停 */
  readonly readers: Set<{ pos: number }>;
  lastRead: number;
  /** 连接放弃时加一，等在缺口上的读取据此报错 */
  failures: number;
  /** 等数据的读者：写进新数据或连接结束时叫醒 */
  readonly waiters: Set<() => void>;
  /** 领先太多而暂停的连接：读者前进时叫醒 */
  readonly paused: Set<() => void>;
  downloaded: number;
  used: number;
}

/** `pos` 所在已下载段的终点；不在已下载段里时答 `pos` */
function coveredUntil(file: SharedFile, pos: number): number {
  for (const [start, end] of file.done) if (start <= pos && pos < end) return end;
  return pos;
}

function mark(file: SharedFile, start: number, end: number): void {
  file.done.push([start, end]);
  file.done.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const span of file.done) {
    const last = merged.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([span[0], span[1]]);
  }
  file.done.splice(0, file.done.length, ...merged);
}

function wake(waiters: Set<() => void>): void {
  for (const resume of waiters) resume();
  waiters.clear();
}

function changed(waiters: Set<() => void>, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resume, fail) => {
    const done = () => {
      signal.removeEventListener('abort', stop);
      resume();
    };
    const stop = () => {
      waiters.delete(done);
      fail(signal.reason);
    };
    if (signal.aborted) return fail(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    waiters.add(done);
  });
}

const leader = (file: SharedFile) =>
  Math.max(file.lastRead, ...[...file.readers].map((reader) => reader.pos));

function expiring(resource: MusicResource): boolean {
  return resource.expiresAt !== null && Date.now() >= resource.expiresAt - EXPIRY_MARGIN_MS;
}

/** 几条连接同时发现地址失效时只重取一次 */
function refresh(file: SharedFile, stale: MusicResource): Promise<MusicResource> {
  if (file.resource !== stale) return Promise.resolve(file.resource);
  file.refreshing ??= file.source.resolve(stale).then(
    (fresh) => {
      file.resource = fresh;
      file.refreshing = null;
      return fresh;
    },
    (error: unknown) => {
      file.refreshing = null;
      throw error;
    },
  );
  return file.refreshing;
}

/** 地址失效：重新取地址后再要 */
const gone = (response: IncomingMessage) => [403, 404, 410].includes(response.statusCode ?? 0);

/** 应答要正好从 `pos` 接上，文件大小不变；不符时答 null */
function spanStart(response: IncomingMessage, size: number | null): number | null {
  const match = CONTENT_RANGE.exec(response.headers['content-range'] ?? '');
  if (response.statusCode !== 206 || !match) return null;
  if (size !== null && Number(match[3]) !== size) return null;
  return Number(match[1]);
}

export async function createSharedDownloads(
  directory: string,
  log: (message: string) => void,
): Promise<SharedDownloads> {
  const lifetime = new AbortController();
  let prepared: Promise<string> | undefined;
  let ready = false;

  async function existingDirectory() {
    const info = await lstat(directory).catch((error: unknown) => {
      if (isRecord(error) && error.code === 'ENOENT') return null;
      throw error;
    });
    if (info && !info.isDirectory()) throw new Error('播放临时目录被其他文件占用');
    return info !== null;
  }

  async function initialize() {
    lifetime.signal.throwIfAborted();
    if (await existingDirectory()) await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });
    ready = true;
    return directory;
  }

  // 两个下载可能同时重试。目录一旦可用就不再清理，避免删除另一位读者正在使用的文件
  function prepareDirectory() {
    prepared ??= initialize().catch((error: unknown) => {
      prepared = undefined;
      throw error;
    });
    return prepared;
  }

  await prepareDirectory().catch(() => log('播放临时目录不可用，需要写入时重试'));
  const files = new Map<string, Promise<SharedFile>>();
  let serial = 0;
  let clock = 0;

  /** 从 `conn.pos` 起下到文件尾，碰到已下载的段就停；领先读者太多时断开，等读者跟上再接着要 */
  async function run(file: SharedFile, conn: Connection, first: IncomingMessage | null) {
    const signal = AbortSignal.any([lifetime.signal, conn.abort.signal]);
    let response = first;
    let failures = 0;
    try {
      while (conn.pos < file.size && coveredUntil(file, conn.pos) === conn.pos) {
        if (conn.pos > leader(file) + LEAD_BYTES) {
          response?.destroy();
          response = null;
          await changed(file.paused, signal);
          continue;
        }
        try {
          if (!response) {
            const resource = expiring(file.resource)
              ? await refresh(file, file.resource)
              : file.resource;
            response = await file.source.open(resource.url, `bytes=${conn.pos}-`, signal);
            if (gone(response)) {
              response.resume();
              response = null;
              if (failures >= RETRY_DELAYS_MS.length) throw new MusicError('unplayable');
              failures += 1;
              await refresh(file, resource);
              continue;
            }
            if (spanStart(response, file.size) !== conn.pos) {
              response.destroy();
              throw new MusicError('unplayable');
            }
          }
          response.setTimeout(IDLE_MS, () => response?.destroy(new MusicError('timeout')));
          for await (const chunk of response) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
            await file.handle.write(bytes, 0, bytes.length, conn.pos);
            mark(file, conn.pos, conn.pos + bytes.length);
            conn.pos += bytes.length;
            file.downloaded += bytes.length;
            failures = 0;
            wake(file.waiters);
            if (coveredUntil(file, conn.pos) !== conn.pos || conn.pos > leader(file) + LEAD_BYTES)
              break;
          }
          response.destroy();
          response = null;
        } catch (error) {
          response?.destroy();
          response = null;
          signal.throwIfAborted();
          const fatal = error instanceof MusicError && error.code !== 'timeout';
          if (fatal || failures >= RETRY_DELAYS_MS.length) throw error;
          await delay(RETRY_DELAYS_MS[failures], undefined, { signal });
          failures += 1;
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        file.failures += 1;
        log(`共享下载 ${file.key} 在 ${conn.pos} 处放弃：${String(error)}`);
      }
    } finally {
      response?.destroy();
      file.connections.delete(conn);
      wake(file.waiters);
    }
  }

  function connect(file: SharedFile, pos: number, first: IncomingMessage | null = null): void {
    if (file.connections.size >= MAX_CONNECTIONS) {
      const [oldest] = file.connections;
      oldest?.abort.abort();
      if (oldest) file.connections.delete(oldest);
    }
    const conn: Connection = { pos, abort: new AbortController() };
    file.connections.add(conn);
    void run(file, conn, first);
  }

  async function* read(file: SharedFile, start: number, end: number, signal: AbortSignal) {
    const reader = { pos: start };
    file.readers.add(reader);
    file.used = ++clock;
    try {
      while (reader.pos <= end) {
        signal.throwIfAborted();
        const until = Math.min(coveredUntil(file, reader.pos), end + 1, reader.pos + READ_CHUNK);
        if (until > reader.pos) {
          const buffer = Buffer.allocUnsafe(until - reader.pos);
          const { bytesRead } = await file.handle.read(buffer, 0, buffer.length, reader.pos);
          if (!bytesRead) throw new MusicError('upstream-unavailable');
          reader.pos += bytesRead;
          wake(file.paused);
          yield buffer.subarray(0, bytesRead);
          continue;
        }
        const failures = file.failures;
        const pos = reader.pos;
        if (![...file.connections].some((conn) => conn.pos <= pos && pos <= conn.pos + AHEAD_BYTES))
          connect(file, pos);
        // 暂停着的连接按读者的新位置重判
        wake(file.paused);
        await changed(file.waiters, signal);
        if (file.failures !== failures && coveredUntil(file, reader.pos) === reader.pos)
          throw new MusicError('upstream-unavailable');
      }
    } finally {
      file.readers.delete(reader);
      file.lastRead = Math.max(file.lastRead, reader.pos);
      file.used = ++clock;
    }
  }

  async function drop(file: SharedFile): Promise<void> {
    for (const conn of file.connections) conn.abort.abort();
    file.connections.clear();
    wake(file.waiters);
    wake(file.paused);
    log(`共享下载 ${file.key}：上游下载 ${file.downloaded} 字节，文件 ${file.size} 字节`);
    await file.handle.close().catch(() => undefined);
    await rm(file.path, { force: true }).catch(() => undefined);
  }

  /** 超出留存数时丢掉最久没用、没有读者的文件 */
  async function trim(keep: number): Promise<void> {
    const settled = await Promise.all([...files.values()].map((file) => file.catch(() => null)));
    const idle = settled
      .filter((file): file is SharedFile => file !== null && file.readers.size === 0)
      .sort((a, b) => a.used - b.used);
    for (const file of idle.slice(0, Math.max(0, files.size - keep))) {
      files.delete(file.key);
      await drop(file);
    }
  }

  async function create(key: string, source: SharedSource): Promise<SharedFile> {
    let resource = await source.resolve(null);
    let first = await source.open(resource.url, 'bytes=0-', lifetime.signal);
    // 缓存里的地址可能已经失效，重取一次
    if (gone(first)) {
      first.resume();
      resource = await source.resolve(resource);
      first = await source.open(resource.url, 'bytes=0-', lifetime.signal);
    }
    const match = CONTENT_RANGE.exec(first.headers['content-range'] ?? '');
    if (spanStart(first, null) !== 0 || !match) {
      first.destroy();
      throw new MusicError('unplayable');
    }
    serial += 1;
    const path = join(directory, `${serial}.part`);
    const handle = await openFile(path, 'w+').catch((error: unknown) => {
      first.destroy();
      throw error;
    });
    const file: SharedFile = {
      key,
      path,
      handle,
      size: Number(match[3]),
      source,
      resource,
      refreshing: null,
      done: [],
      connections: new Set(),
      readers: new Set(),
      lastRead: 0,
      failures: 0,
      waiters: new Set(),
      paused: new Set(),
      downloaded: 0,
      used: ++clock,
    };
    connect(file, 0, first);
    return file;
  }

  return {
    prepareDirectory,
    async staleBytes() {
      if (ready) return 0;
      try {
        if (!(await existingDirectory())) return 0;
        let total = 0;
        for (const name of await readdir(directory)) {
          if (!/^track-.*\.part$/.test(name)) continue;
          const info = await lstat(join(directory, name));
          if (info.isFile()) total += info.size;
        }
        return ready ? 0 : total;
      } catch (error) {
        // 枚举后文件可能已被并发的初始化删除。只有确认目录已清空才能按零计
        if (!prepared) throw error;
        await prepared;
        return 0;
      }
    },
    async open(key, source) {
      if (!ready) await prepareDirectory();
      lifetime.signal.throwIfAborted();
      let file = files.get(key);
      if (!file) {
        file = create(key, source);
        files.set(key, file);
        const pending = file;
        pending.catch(() => {
          if (files.get(key) === pending) files.delete(key);
        });
      }
      const opened = await file;
      opened.used = ++clock;
      void trim(KEPT_FILES);
      return {
        size: opened.size,
        read: (start, end, signal) => read(opened, start, end, signal),
      };
    },
    clear() {
      void trim(0);
    },
    async dispose() {
      lifetime.abort();
      // 目录清理仍在进行时，等它结束再让下一次启动接管
      await prepared?.catch(() => undefined);
      const settled = await Promise.all([...files.values()].map((file) => file.catch(() => null)));
      files.clear();
      for (const file of settled) if (file) await drop(file);
    },
  };
}
