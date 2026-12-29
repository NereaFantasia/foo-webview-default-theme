import { atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';

/** 一份在线内容的读取；由几家合成的，等各家都有了结果才出 */
export type OnlineRead<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly items: T }
  | { readonly status: 'failed' };

export const LOADING = { status: 'loading' } as const;
export const FAILED = { status: 'failed' } as const;

/**
 * 离开页面超过这个时长再回来时重取一次。后端在有效期内答存着的公共推荐与按天的个人推荐，
 * 重取这几类不访问网络
 */
const STALE_MS = 30 * 60_000;

/**
 * 一份内容的读取：取到过的再取失败时保留上一次的，取数途中不重复发。取到后过了 `staleMs` 毫秒才重取，
 * `signal` 撤销后不再写结果
 */
export function createOnlineRead<T>(
  store: Store,
  { signal, now = Date.now }: { readonly signal: AbortSignal; readonly now?: () => number },
  request: (signal: AbortSignal) => Promise<T>,
  staleMs = STALE_MS,
) {
  const state = atom<OnlineRead<T>>(LOADING);
  let fetched = 0;
  let pending = false;
  return {
    state,
    async load() {
      const ready = store.get(state).status === 'ready';
      if (pending || (ready && now() - fetched < staleMs)) return;
      pending = true;
      try {
        const items = await request(signal);
        if (signal.aborted) return;
        fetched = now();
        store.set(state, { status: 'ready', items });
      } catch {
        if (!signal.aborted && store.get(state).status !== 'ready') store.set(state, FAILED);
      } finally {
        pending = false;
      }
    },
  };
}
