import { serviceKey } from '../kit/serviceKey.ts';
import type { BackendConnection } from './backendConnection.ts';
import { NETWORK_PROXY_PATH, readProxySetting, type ProxySetting } from './networkProxyProtocol.ts';

export interface NetworkProxyService {
  /** 后端的连接状态。端口变了是换了一个后端进程，要重读 */
  readonly backend: Pick<BackendConnection, 'port' | 'failed'>;
  read(): Promise<ProxySetting>;
  /** 保存并立即生效，返回后端采用的设置 */
  save(setting: ProxySetting): Promise<ProxySetting>;
}

export function createNetworkProxy(
  connection: Pick<BackendConnection, 'request' | 'port' | 'failed'>,
): NetworkProxyService {
  async function request(body: object): Promise<ProxySetting> {
    const answer = readProxySetting(await connection.request(NETWORK_PROXY_PATH, body));
    if (!answer) throw new Error('网络代理设置的答复无效');
    return answer;
  }
  return {
    backend: connection,
    read: () => request({}),
    save: (setting) => request(setting),
  };
}

export const networkProxyKey = serviceKey<NetworkProxyService>('networkProxy');
