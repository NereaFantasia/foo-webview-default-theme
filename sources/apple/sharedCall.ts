import { MusicError } from '../../src/server/musicError.ts';

/**
 * 同时要同一份答复的几处合用一次请求，答完即丢，不留缓存。`key` 区分参数不同的请求。
 * 一处撤销时只让它自己先返回，其余几处照常等到答复
 */
export function shareCalls<T>(load: (key: string, signal: AbortSignal) => Promise<T>) {
  const running = new Map<string, Promise<T>>();
  return (key: string, signal: AbortSignal): Promise<T> => {
    if (signal.aborted) return Promise.reject(new MusicError('cancelled'));
    let work = running.get(key);
    if (!work) {
      // 请求本身的时限由宿主进程管
      work = load(key, new AbortController().signal).finally(() => running.delete(key));
      running.set(key, work);
    }
    const shared = work;
    return new Promise<T>((resolve, reject) => {
      const stop = () => reject(new MusicError('cancelled'));
      signal.addEventListener('abort', stop, { once: true });
      void shared.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
  };
}
