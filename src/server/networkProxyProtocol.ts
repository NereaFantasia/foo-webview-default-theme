export const PROXY_MODES = ['system', 'direct', 'custom'] as const;
export type ProxyMode = (typeof PROXY_MODES)[number];

/** 在线音乐服务访问网络时用的代理，保存在后端 */
export interface ProxySetting {
  readonly mode: ProxyMode;
  /** 自定义代理的地址，可以含账号密码。换成其他方式后保留；没填过是空串 */
  readonly url: string;
}

export const SYSTEM_PROXY: ProxySetting = { mode: 'system', url: '' };
export const NETWORK_PROXY_PATH = '/network/proxy';

/** 解析 HTTP 代理地址，省略协议时按 `http://`。其他协议与没有主机名的地址返回 null */
export function parseProxyEndpoint(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 校验保存过的值与请求内容。选了自定义而地址无效时返回 null */
export function readProxySetting(value: unknown): ProxySetting | null {
  if (typeof value !== 'object' || value === null) return null;
  const mode = PROXY_MODES.find((item) => item === Reflect.get(value, 'mode'));
  const url: unknown = Reflect.get(value, 'url');
  if (!mode || typeof url !== 'string') return null;
  if (url ? !parseProxyEndpoint(url) : mode === 'custom') return null;
  return { mode, url };
}
