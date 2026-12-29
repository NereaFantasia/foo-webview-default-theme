import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { MusicError } from '../../src/server/musicError.ts';
import type { MusicSourceBytes } from '../../src/server/musicSource.ts';

// foobar2000 等待响应头约 11 秒后会断开。给本机重连留出余量，最多接续三次
const WAIT_MS = 7000;
const MAX_REDIRECTS = 3;
const RECONNECT_MS = 1500;

export interface MvOpening {
  readonly address: string;
  readonly client: AbortController;
  readonly redirects: number;
  readonly pending?: Promise<MusicSourceBytes>;
}

/** 每次重定向只移交当前读者。另一段范围即使用同一个文件，也有自己的取消信号 */
export function createMvStartup() {
  const waiting = new Map<string, { opening: MvOpening; timer: NodeJS.Timeout }>();

  function take(address: string, token: string | null): MvOpening | undefined {
    if (token === null) return { address, client: new AbortController(), redirects: 0 };
    const entry = waiting.get(token);
    if (!entry || entry.opening.address !== address) return undefined;
    waiting.delete(token);
    clearTimeout(entry.timer);
    return entry.opening;
  }

  async function wait(
    start: MvOpening,
    pending: Promise<MusicSourceBytes>,
    signal: AbortSignal,
    response: ServerResponse,
    stop: () => void,
  ): Promise<MusicSourceBytes | null> {
    if (signal.aborted) return null;
    let wake!: () => void;
    const elapsed = new Promise<null>((resolve) => {
      wake = () => resolve(null);
    });
    const timer = setTimeout(wake, WAIT_MS);
    timer.unref();
    signal.addEventListener('abort', wake, { once: true });
    try {
      const file = await Promise.race([pending, elapsed]);
      if (file || signal.aborted) return file;
      if (start.redirects >= MAX_REDIRECTS) throw new MusicError('timeout');

      // 主动结束旧响应时保留打开操作。客户端没跟随时，按普通断开释放这个读者
      const token = randomUUID();
      const release = setTimeout(() => {
        waiting.delete(token);
        stop();
      }, RECONNECT_MS);
      release.unref();
      waiting.set(token, {
        opening: { ...start, redirects: start.redirects + 1, pending },
        timer: release,
      });
      response.off('close', stop);
      response.writeHead(307, {
        Location: `${start.address}&resume=${token}`,
        'Cache-Control': 'no-store',
      });
      response.end();
      return null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', wake);
    }
  }

  function clear(): void {
    for (const { opening, timer } of waiting.values()) {
      clearTimeout(timer);
      opening.client.abort();
    }
    waiting.clear();
  }

  return { take, wait, clear };
}
