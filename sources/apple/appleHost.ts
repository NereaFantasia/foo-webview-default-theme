import type { Worker } from 'node:worker_threads';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord } from '../../src/server/musicObjects.ts';
import { MUSIC_FAILURE_CODES } from '../../src/server/musicProtocol.ts';

/** 普通操作的答复上限；解密输出等长操作由调用方另给更长的时限 */
const ANSWER_TIMEOUT_MS = 45_000;

type WorkerReply = MusicError | { readonly data: unknown } | 'progress';

export interface AppleHostOptions {
  readonly spawn: () => Worker;
  /** Worker 启动时读取、之后不再更新的环境；与启动时不同时，下一次请求在没有未完成请求时另起一个 */
  readonly environment?: () => string;
  readonly log: (message: string) => void;
  readonly answerTimeoutMs?: number;
}

/**
 * 管理运行 Apple 程序的 Worker：第一次请求时启动，各请求共用。Worker 退出或停止响应时，未完成的请求失败，
 * 下一次请求另起一个
 */
export function startAppleHost(options: AppleHostOptions) {
  let worker: Worker | null = null;
  let startedWith = '';
  let latest = 0;
  let disposed = false;
  const pending = new Map<number, (outcome: WorkerReply) => void>();

  function failAll(code: 'cancelled' | 'upstream-unavailable'): void {
    for (const settle of [...pending.values()]) settle(new MusicError(code));
  }

  function retire(current: Worker, reason: string): void {
    if (worker !== current) return;
    worker = null;
    options.log(`Worker 已停止：${reason}`);
    failAll('upstream-unavailable');
    void current.terminate();
  }

  function open(): Worker {
    startedWith = options.environment?.() ?? '';
    const current = options.spawn();
    current.on('message', (message: unknown) => {
      if (!isRecord(message) || typeof message.id !== 'number') return;
      if (message.progress === true) {
        pending.get(message.id)?.('progress');
        return;
      }
      const code = message.code;
      pending.get(message.id)?.(
        code === undefined
          ? { data: message.data }
          : new MusicError(
              MUSIC_FAILURE_CODES.find((item) => item === code) ?? 'upstream-unavailable',
            ),
      );
    });
    current.on('error', (error) =>
      retire(current, error instanceof Error ? error.message : '未知错误'),
    );
    current.on('exit', (code) => retire(current, `退出码 ${code}`));
    return current;
  }

  return {
    async call(
      operation: string,
      input: unknown,
      signal: AbortSignal,
      answerTimeoutMs?: number,
      discard?: (data: unknown) => void,
    ): Promise<unknown> {
      if (disposed || signal.aborted) throw new MusicError('cancelled');
      if (worker && !pending.size && startedWith !== (options.environment?.() ?? ''))
        retire(worker, '网络代理已更改');
      const current = (worker ??= open());
      const id = ++latest;
      const download = operation === 'audio' && isRecord(input) && input.download === true;
      return new Promise((resolve, reject) => {
        const settle = (outcome: WorkerReply) => {
          if (outcome === 'progress') {
            if (download && !signal.aborted) timer.refresh();
            return;
          }
          pending.delete(id);
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          if (outcome instanceof MusicError) reject(outcome);
          else if (signal.aborted && discard) discard(outcome.data);
          else resolve(outcome.data);
        };
        const cancel = () => {
          current.postMessage({ id });
          // 调用方立即收到取消。即使临近超时，也给迟到的文件留出完整的清理等待期
          if (discard) {
            timer.refresh();
            reject(new MusicError('cancelled'));
          } else settle(new MusicError('cancelled'));
        };
        const timer = setTimeout(
          () => {
            settle(new MusicError('timeout'));
            if (!signal.aborted) retire(current, '没有响应');
          },
          answerTimeoutMs ?? options.answerTimeoutMs ?? ANSWER_TIMEOUT_MS,
        );
        pending.set(id, settle);
        signal.addEventListener('abort', cancel);
        current.postMessage({ id, operation, input });
      });
    },
    async dispose(): Promise<void> {
      disposed = true;
      const current = worker;
      worker = null;
      failAll('cancelled');
      await current?.terminate();
    },
  };
}

export type AppleHost = ReturnType<typeof startAppleHost>;
