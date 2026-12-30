import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { isRecord } from '../../src/server/musicObjects.ts';
import { createAppleFetch } from './appleNet.ts';
import { isAppleMediaHost } from './appleRecords.ts';
import { createAppleVault, createNativeFs, type DpapiBackend } from './appleVault.ts';

/** 普通上游应答的字节上限；音视频分段在 ALAC Hi-Res 与 MV 下可达数十 MB，单独放宽 */
const BODY_LIMIT = 16 * 1024 * 1024;
const MEDIA_BODY_LIMIT = 64 * 1024 * 1024;
const BYTE_RANGE = /^bytes=(\d+)-(\d+)$/i;

/** GET 连续没有正文数据时才发备用请求。大分片允许更长的间隔，单位为毫秒 */
const SPARE_MS = 1500;
const MEDIA_SPARE_MS = 3500;

type RunOperation = (id: number, operation: string, input: string) => void;
type CancelOperation = (id: number) => void;
/** 不带参数表示没有取到应答 */
type FetchDone = (status?: number, headers?: [string, string][], body?: Uint8Array) => void;

/** `wasm/bridge_js.go` 的 `main` 使用的接口，约定见那里 */
interface AppleBridge {
  readonly savedToken: string;
  readonly nativeDir: string;
  ready(run: RunOperation, cancel: CancelOperation): void;
  reply(id: number, code: string, result: string): void;
  downloadProgress(id: number): void;
  saveToken(token: string): void;
  vaultSeal(purpose: string, plaintext: Uint8Array): { data?: Uint8Array; error?: string };
  vaultOpen(purpose: string, raw: Uint8Array): { data?: Uint8Array; kind?: 'locked' | 'corrupt' };
  fetch(
    url: string,
    method: string,
    headers: [string, string][],
    body: Uint8Array<ArrayBuffer> | null,
    done: FetchDone,
  ): () => void;
  /** 音视频解密输出到状态目录里的临时文件，Go 一侧只拿路径并按偏移写入 */
  audioOpen(kind?: string): string;
  audioWrite(path: string, position: number, bytes: Uint8Array): string;
  audioClose(path: string): string;
  audioDiscard(path: string): void;
}

declare global {
  /** Go 附带的 wasm_exec.js 定义的加载器 */
  var Go: new () => {
    readonly importObject: object;
    /** 程序退出时兑现 */
    run(instance: object): Promise<void>;
  };
  /** 工程的类型库不含 WebAssembly，只声明用到的部分 */
  const WebAssembly: {
    instantiate(program: Uint8Array, imports: object): Promise<{ readonly instance: object }>;
  };
  var appleBridge: AppleBridge | undefined;
  var fs: Record<string, unknown> | undefined;
}

/**
 * 开发者令牌在状态目录里的文件。令牌来自 Apple 的公开网页，与账号无关；
 * 存下来是为了重启后不必再下载几 MB 的网页与脚本
 */
const TOKEN_FILE = 'developer-token';

/** 与 `appleHost.ts` 通信的端口 */
export interface ApplePort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
}

/** 文件清单和初始化段都要完整读完才能使用，只有响应头不能说明连接仍有进展 */
async function readAnswer(
  ask: (signal: AbortSignal) => Promise<Response>,
  signal: AbortSignal,
  limit: number,
  spareMs?: number,
  rangeBytes?: number,
) {
  let initial: NodeJS.Timeout | undefined;
  let recovery: NodeJS.Timeout | undefined;
  const receive = async (stop: AbortSignal) => {
    const response = await ask(stop);
    if (!response.ok && response.status < 500) {
      clearTimeout(initial);
      initial = undefined;
    }
    // 按申请的范围预留缓冲。忽略范围的完整响应不读入内存，空正文仍由调用方按状态和长度判断
    if (
      rangeBytes !== undefined &&
      (!response.ok ||
        rangeBytes > limit ||
        Number(response.headers.get('content-length')) > rangeBytes)
    ) {
      void response.body?.cancel().catch(() => {});
      return { response, content: Buffer.alloc(0) };
    }
    const range = rangeBytes === undefined ? null : Buffer.allocUnsafe(rangeBytes);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      if (!chunk.byteLength) continue;
      if (response.ok) {
        initial?.refresh();
        recovery?.refresh();
      }
      if (range) {
        if (size + chunk.byteLength > range.length) return { response, content: Buffer.alloc(0) };
        range.set(chunk, size);
      } else {
        if (size + chunk.byteLength > limit) throw new Error('上游应答过大');
        chunks.push(chunk);
      }
      size += chunk.byteLength;
    }
    return { response, content: range ? range.subarray(0, size) : Buffer.concat(chunks, size) };
  };
  if (spareMs === undefined) return receive(signal);
  const main = new AbortController();
  const first = receive(AbortSignal.any([signal, main.signal]));
  const stalled = new Promise<null>((resolve) => {
    initial = setTimeout(() => {
      initial = undefined;
      resolve(null);
    }, spareMs);
    initial.unref();
  });
  try {
    const early = await Promise.race([first, stalled]);
    if (early) return early;
    signal.throwIfAborted();
    const spare = new AbortController();
    const second = receive(AbortSignal.any([signal, spare.signal]));
    const { answer, loser, other } = await Promise.any([
      first.then((answer) => ({ answer, loser: spare, other: second })),
      second.then((answer) => ({ answer, loser: main, other: first })),
    ]);
    // 临时错误先到时，让另一条仍在传输的连接有机会完成
    if (answer.response.status >= 500) {
      const deadline = new Promise<null>((resolve) => {
        recovery = setTimeout(() => resolve(null), spareMs);
        recovery.unref();
      });
      const recovered = await Promise.race([other.catch(() => null), deadline]);
      if (recovered) return recovered;
    }
    loser.abort();
    return answer;
  } finally {
    clearTimeout(initial);
    clearTimeout(recovery);
  }
}

/** 没有存过或内容不是令牌时答空串；因其他原因读不出时答 null，这次运行也不写回 */
async function readToken(path: string): Promise<string | null> {
  try {
    const text = await readFile(path, 'utf8');
    return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(text) ? text : '';
  } catch (error) {
    return isRecord(error) && error.code === 'ENOENT' ? '' : null;
  }
}

async function writeToken(path: string, token: string): Promise<void> {
  await writeFile(`${path}.tmp`, token, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

/**
 * 装载 `app` 目录里的程序并处理端口上的请求，`state` 是包的状态目录。程序是常驻的，正常情况下不返回；
 * 装载失败或程序退出时拒绝。端口上的消息在程序就绪之前留在队列里
 */
export async function serveApple(
  port: ApplePort,
  app: string,
  state: string,
  request?: typeof fetch,
  dpapi?: DpapiBackend,
): Promise<never> {
  const upstream = request ?? createAppleFetch();
  const tokenPath = join(state, TOKEN_FILE);
  const savedToken = await readToken(tokenPath);
  const audioDirectory = join(state, 'audio');
  const videoDirectory = join(state, 'video');
  const nativeDirectory = join(state, 'native');
  const vault = createAppleVault(nativeDirectory, dpapi);
  const audioFiles = new Map<string, number>();
  const program = await readFile(join(app, 'apple.wasm'));
  globalThis.fs = createNativeFs(nativeDirectory);
  createRequire(join(app, 'wasm_exec.js'))('./wasm_exec.js');
  const go = new globalThis.Go();
  const { instance } = await WebAssembly.instantiate(program, go.importObject);
  globalThis.appleBridge = {
    savedToken: savedToken ?? '',
    nativeDir: '/native',
    ready(run, cancel) {
      port.on('message', (message) => {
        if (!isRecord(message) || typeof message.id !== 'number') return;
        if (typeof message.operation === 'string')
          run(message.id, message.operation, JSON.stringify(message.input));
        else cancel(message.id);
      });
    },
    reply(id, code, result) {
      port.postMessage(code ? { id, code } : { id, data: JSON.parse(result) });
    },
    downloadProgress(id) {
      port.postMessage({ id, progress: true });
    },
    saveToken(token) {
      // 存不下只影响下次启动的速度，不影响这次的请求
      if (savedToken !== null) writeToken(tokenPath, token).catch(() => {});
    },
    vaultSeal(purpose, plaintext) {
      try {
        return { data: vault.seal(purpose, plaintext) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : '封存凭据失败' };
      }
    },
    vaultOpen(purpose, raw) {
      const opened = vault.open(purpose, raw);
      return opened.ok ? { data: opened.data } : { kind: opened.kind };
    },
    fetch(url, method, headers, body, done) {
      const controller = new AbortController();
      const { signal } = controller;
      // 跳转交给上游库处理：它只在 Apple 的域名之间转交凭据；GET/HEAD 不传 body 以符合 Fetch 规范
      const requestBody = method === 'GET' || method === 'HEAD' ? undefined : (body ?? undefined);
      const ask = (stop: AbortSignal) =>
        upstream(url, { method, headers, body: requestBody, redirect: 'manual', signal: stop });
      // 音画清单也来自媒体站点。起播前要依次读完清单，停滞时不必等到大分片的补读时限
      const target = (() => {
        try {
          return new URL(url);
        } catch {
          return null;
        }
      })();
      const isMedia = target !== null && isAppleMediaHost(target.hostname);
      const limit = isMedia ? MEDIA_BODY_LIMIT : BODY_LIMIT;
      const wait = isMedia && !target.pathname.endsWith('.m3u8') ? MEDIA_SPARE_MS : SPARE_MS;
      const range =
        isMedia && method === 'GET'
          ? BYTE_RANGE.exec(headers.find(([name]) => name.toLowerCase() === 'range')?.[1] ?? '')
          : null;
      const length = range ? Number(range[2]) - Number(range[1]) + 1 : 0;
      const answer = readAnswer(
        ask,
        signal,
        limit,
        method === 'GET' ? wait : undefined,
        Number.isSafeInteger(length) && length > 0 ? length : undefined,
      );
      answer.then(
        ({ response, content }) => done(response.status, [...response.headers], content),
        () => done(),
      );
      return () => controller.abort();
    },
    audioOpen(kind) {
      try {
        const isVideo = kind === 'video';
        const dir = isVideo ? videoDirectory : audioDirectory;
        mkdirSync(dir, { recursive: true });
        const path = join(dir, isVideo ? `video-${randomUUID()}.mp4` : `audio-${randomUUID()}.m4a`);
        audioFiles.set(path, openSync(path, 'wx+', 0o600));
        return path;
      } catch {
        return '';
      }
    },
    audioWrite(path, position, bytes) {
      const fd = audioFiles.get(path);
      if (fd === undefined) return 'audio file is not open';
      if (!Number.isSafeInteger(position) || position < 0) return 'invalid audio position';
      try {
        let offset = 0;
        while (offset < bytes.byteLength) {
          const written = writeSync(
            fd,
            bytes,
            offset,
            bytes.byteLength - offset,
            position + offset,
          );
          if (written <= 0) return 'audio write made no progress';
          offset += written;
        }
        return '';
      } catch (error) {
        return error instanceof Error ? error.message : 'audio write failed';
      }
    },
    audioClose(path) {
      const fd = audioFiles.get(path);
      if (fd === undefined) return 'audio file is not open';
      audioFiles.delete(path);
      try {
        closeSync(fd);
        return '';
      } catch (error) {
        return error instanceof Error ? error.message : 'audio close failed';
      }
    },
    audioDiscard(path) {
      const fd = audioFiles.get(path);
      if (fd !== undefined) {
        audioFiles.delete(path);
        try {
          closeSync(fd);
        } catch {
          // 关闭失败时仍尝试删除临时文件
        }
      }
      try {
        unlinkSync(path);
      } catch {
        // 文件可能尚未创建或已被清理
      }
    },
  };
  try {
    await go.run(instance);
  } finally {
    vault.dispose();
  }
  throw new Error('程序意外退出');
}
