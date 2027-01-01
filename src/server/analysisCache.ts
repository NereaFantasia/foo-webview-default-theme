import { serviceKey } from '../kit/serviceKey.ts';
import { readAnalysisCacheGet, type AnalysisCacheKind } from './analysisCacheProtocol.ts';
import type { BackendConnection } from './backendConnection.ts';
import { readStoreUsage, type StoreUsage } from './storeUsage.ts';

/** 本地服务里的整轨分析缓存。各方法在本地服务没连着、出错或应答不合格时拒绝 */
export interface AnalysisCacheClient {
  /** 没存过答 null */
  get(key: string, signal?: AbortSignal): Promise<string | null>;
  put(key: string, data: string): Promise<void>;
  usage(): Promise<StoreUsage>;
  clear(): Promise<void>;
}

export const analysisCacheKey = serviceKey<AnalysisCacheClient>('analysisCache');

const REQUEST_TIMEOUT_MS = 5000;

export function startAnalysisCache(
  backend: Pick<BackendConnection, 'request'>,
  kind: AnalysisCacheKind = 'analysis',
): AnalysisCacheClient {
  const send = (action: string, body: unknown, signal?: AbortSignal) =>
    backend.request(`/${kind}/${action}`, body, { timeoutMs: REQUEST_TIMEOUT_MS, signal });
  return {
    async get(key, signal) {
      const reply = readAnalysisCacheGet(await send('get', { key }, signal));
      if (!reply) throw new Error('整轨分析缓存的应答无效');
      return reply.data;
    },
    async put(key, data) {
      await send('put', { key, data });
    },
    async usage() {
      const usage = readStoreUsage(await send('stats', {}));
      if (!usage) throw new Error('整轨分析缓存的占用无效');
      return usage;
    },
    async clear() {
      await send('clear', {});
    },
  };
}
