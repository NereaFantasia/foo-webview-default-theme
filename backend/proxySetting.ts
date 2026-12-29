import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  readProxySetting,
  SYSTEM_PROXY,
  type ProxySetting,
} from '../src/server/networkProxyProtocol.ts';
import { writeStateFile } from './music/stateFile.ts';
import type { SystemProxyGuard } from './systemProxy.ts';

export const PROXY_SETTING_FILE = 'network-proxy.v1.json';

export interface ProxyControl {
  current(): ProxySetting;
  /** 先保存再生效；写不进去时抛出，原来的设置照用 */
  save(setting: ProxySetting): Promise<void>;
}

/** 按保存过的设置装上代理。文件不存在、读不出或内容无效时跟随系统，不写回 */
export async function startProxyControl(
  state: string,
  install: (setting: ProxySetting) => Promise<Pick<SystemProxyGuard, 'use'>>,
): Promise<ProxyControl> {
  const path = join(state, PROXY_SETTING_FILE);
  let setting = await readFile(path, 'utf8')
    .then((text) => readProxySetting(JSON.parse(text)) ?? SYSTEM_PROXY)
    .catch(() => SYSTEM_PROXY);
  const proxy = await install(setting);
  return {
    current: () => setting,
    async save(next) {
      await writeStateFile(path, next);
      setting = next;
      await proxy.use(next);
    },
  };
}
