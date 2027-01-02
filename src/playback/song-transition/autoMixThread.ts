import type { arrange, blend } from './autoMix.ts';
import type { MixJob } from './autoMixWorker.ts';

/** 渲染时下一首要比排好的那一段多备这么长，秒。混响最长约 7 秒 */
export const SPARE_S = 12;

/** 规划与渲染一次过渡的后台线程 */
export interface AutoMixThread {
  arrange(...args: Parameters<typeof arrange>): Promise<ReturnType<typeof arrange>>;
  blend(...args: Parameters<typeof blend>): Promise<ReturnType<typeof blend>>;
  /** 结束线程，未完成的工作失败 */
  close(): void;
}

export function openAutoMixThread(): AutoMixThread {
  const worker = new Worker(new URL('./autoMixWorker.ts', import.meta.url), { type: 'module' });
  let abandon = () => {};
  /** 同一时间只做一项 */
  function work<T>(job: MixJob): Promise<T> {
    return new Promise((resolve, reject) => {
      abandon = () => reject(new Error('混音线程已关闭'));
      worker.onmessage = ({ data }: MessageEvent<T>) => resolve(data);
      worker.onerror = (event) => reject(new Error(event.message || '混音线程出错'));
      worker.postMessage(job);
    });
  }
  return {
    arrange: (...args) => work({ kind: 'arrange', args }),
    blend: (...args) => work({ kind: 'blend', args }),
    close() {
      worker.terminate();
      abandon();
    },
  };
}
