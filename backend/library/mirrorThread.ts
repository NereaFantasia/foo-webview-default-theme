import type { MessagePort, Worker } from 'node:worker_threads';
import type { LibraryMirrorAction } from '../../src/server/libraryMirrorProtocol.ts';
import { startLibraryMirror } from './libraryMirror.ts';

/** 请求体原样交给线程，由线程解析 */
interface MirrorRequest {
  readonly id: number;
  readonly action: LibraryMirrorAction;
  readonly body: Uint8Array;
}

export interface MirrorAnswer {
  /** 为 false 时 `body` 是 `{ error }` */
  readonly ok: boolean;
  /** 序列化好的 JSON */
  readonly body: Uint8Array<ArrayBuffer>;
}

/** 在线程里处理媒体库镜像的请求，按收到的先后逐个完成 */
export function serveLibraryMirror(port: MessagePort, state: string): void {
  const mirror = startLibraryMirror(state);
  port.on('message', ({ id, action, body }: MirrorRequest) => {
    let ok = true;
    let value: unknown;
    try {
      value = mirror.request(action, JSON.parse(new TextDecoder().decode(body) || '{}'));
    } catch (error) {
      ok = false;
      value = { error: error instanceof Error ? error.message : '媒体库镜像请求失败' };
    }
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    port.postMessage({ id, ok, body: bytes }, [bytes.buffer]);
  });
}

/**
 * 管理运行媒体库镜像的线程。整库的排序、归并与 SQLite 读写都在线程里进行，不阻塞同一进程里的音频与封面请求。
 * 线程退出时未完成的请求失败，下一次请求另起一个
 */
export function startMirrorThread(spawn: () => Worker) {
  const pending = new Map<
    number,
    { readonly resolve: (answer: MirrorAnswer) => void; readonly reject: (error: Error) => void }
  >();
  let latest = 0;
  let worker: Worker | undefined = open();

  function open(): Worker {
    const current = spawn();
    // 启动失败时进程要能自行退出
    current.unref();
    current.on('message', ({ id, ...answer }: MirrorAnswer & { readonly id: number }) => {
      pending.get(id)?.resolve(answer);
      pending.delete(id);
    });
    current.on('error', (error) => console.error('媒体库镜像的线程出错：', error));
    current.on('exit', () => {
      worker = undefined;
      for (const { reject } of pending.values()) reject(new Error('媒体库镜像的线程已退出'));
      pending.clear();
    });
    return current;
  }

  return {
    request(action: LibraryMirrorAction, body: Uint8Array): Promise<MirrorAnswer> {
      return new Promise((resolve, reject) => {
        worker ??= open();
        const id = ++latest;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, action, body } satisfies MirrorRequest);
      });
    },
    /** 终止线程并等它放开数据库文件，没提交的写入回滚 */
    async dispose(): Promise<void> {
      await worker?.terminate();
    },
  };
}
