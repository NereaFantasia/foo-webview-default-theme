import { execFile } from 'node:child_process';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { PassThrough, type Duplex, type Readable } from 'node:stream';
import tls from 'node:tls';
import { promisify } from 'node:util';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import {
  parseProxyEndpoint,
  SYSTEM_PROXY,
  type ProxySetting,
} from '../src/server/networkProxyProtocol.ts';

const execFileAsync = promisify(execFile);

const WIN_INET_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const REG_TIMEOUT_MS = 2000;
const CACHE_TTL_MS = 15_000;
const MAX_REDIRECTS = 20;
const PROXY_MAX_SOCKETS = 8;
const PROXY_IDLE_TIMEOUT_MS = 30_000;
const PROXY_CONNECT_TIMEOUT_MS = 15_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

export interface ProxyConfig {
  readonly http: URL | null;
  readonly https: URL | null;
  readonly bypass: readonly string[];
}

const DIRECT: ProxyConfig = { http: null, https: null, bypass: [] };

function splitRules(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[;,\s]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** 解析 Windows `reg query` 输出的 Internet Settings 代理配置；未启用时答 null */
export function parseWindowsProxyOutput(output: string): ProxyConfig | null {
  let enabled = false;
  let server = '';
  let override = '';
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(ProxyEnable|ProxyServer|ProxyOverride)\s+REG_\w+\s+(.*)$/i.exec(line);
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (key === 'proxyenable') {
      const num = Number.parseInt(value, value.startsWith('0x') ? 16 : 10);
      enabled = num === 1;
    } else if (key === 'proxyserver') {
      server = value;
    } else if (key === 'proxyoverride') {
      override = value;
    }
  }
  if (!enabled || !server) return null;

  let httpProxy: URL | null = null;
  let httpsProxy: URL | null = null;
  if (server.includes('=')) {
    for (const part of server.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const scheme = part.slice(0, idx).trim().toLowerCase();
      const endpoint = parseProxyEndpoint(part.slice(idx + 1));
      if (!endpoint) continue;
      if (scheme === 'http') httpProxy = endpoint;
      else if (scheme === 'https') httpsProxy = endpoint;
    }
  } else {
    const shared = parseProxyEndpoint(server);
    httpProxy = shared;
    httpsProxy = shared;
  }
  if (!httpProxy && !httpsProxy) return null;
  return { http: httpProxy, https: httpsProxy, bypass: splitRules(override) };
}

/** 读取环境变量代理配置；未显式设置 HTTP/HTTPS 代理时答 null */
export function readEnvProxyConfig(env: NodeJS.ProcessEnv = process.env): ProxyConfig | null {
  const httpRaw = env.HTTP_PROXY || env.http_proxy || '';
  const httpsRaw = env.HTTPS_PROXY || env.https_proxy || '';
  const httpProxy = httpRaw ? parseProxyEndpoint(httpRaw) : null;
  const httpsProxy = httpsRaw ? parseProxyEndpoint(httpsRaw) : null;
  if (!httpProxy && !httpsProxy) return null;
  return {
    http: httpProxy,
    https: httpsProxy,
    bypass: splitRules(env.NO_PROXY || env.no_proxy),
  };
}

function wildcardToRegExp(rule: string): RegExp {
  const escaped = rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

/** 判断目标主机是否应绕过代理；回环地址始终直连 */
export function isProxyBypassed(hostname: string, bypass: readonly string[]): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host === '::1' || /^127\./.test(host)) return true;
  for (const raw of bypass) {
    const rule = raw.trim().toLowerCase();
    if (!rule) continue;
    if (rule === '*') return true;
    if (rule === '<local>') {
      if (!host.includes('.')) return true;
      continue;
    }
    const clean = rule.includes(']:')
      ? rule.slice(1, rule.indexOf(']:'))
      : rule.includes(':') && !rule.includes('::')
        ? rule.slice(0, rule.indexOf(':'))
        : rule;
    if (clean.includes('*')) {
      if (wildcardToRegExp(clean).test(host)) return true;
      continue;
    }
    if (clean.startsWith('.')) {
      if (host.endsWith(clean) || host === clean.slice(1)) return true;
      continue;
    }
    if (host === clean || host.endsWith(`.${clean}`)) return true;
  }
  return false;
}

/** 按目标地址选出应走的代理地址；直连时答 null */
export function proxyUrlFor(target: URL, config: ProxyConfig): URL | null {
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
  if (isProxyBypassed(target.hostname, config.bypass)) return null;
  return target.protocol === 'https:' ? config.https : config.http;
}

/** 把 Windows `ProxyOverride` 转为 `NO_PROXY` 可识别的逗号表，供子 Worker 的 `--use-env-proxy` 使用 */
export function toNoProxyList(bypass: readonly string[]): string {
  const items = new Set<string>(['localhost', '127.0.0.1', '::1']);
  for (const raw of bypass) {
    const rule = raw.trim().toLowerCase();
    if (!rule || rule === '<local>' || rule === '*' || /^127\./.test(rule)) continue;
    if (rule.startsWith('*.') && !rule.slice(2).includes('*')) items.add(rule.slice(1));
    else if (!rule.includes('*')) items.add(rule);
  }
  return [...items].join(',');
}

async function queryWindowsRegistry(): Promise<ProxyConfig | null> {
  try {
    const { stdout } = await execFileAsync('reg.exe', ['query', WIN_INET_KEY], {
      timeout: REG_TIMEOUT_MS,
      windowsHide: true,
      encoding: 'utf8',
    });
    return parseWindowsProxyOutput(stdout);
  } catch {
    return null;
  }
}

export async function readSystemProxyConfig(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  queryWin: () => Promise<ProxyConfig | null> = queryWindowsRegistry,
): Promise<ProxyConfig> {
  const fromEnv = readEnvProxyConfig(env);
  if (fromEnv) return fromEnv;
  if (platform === 'win32') return (await queryWin()) ?? DIRECT;
  return DIRECT;
}

function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function proxyAuthHeader(proxy: URL): string | undefined {
  if (!proxy.username && !proxy.password) return undefined;
  const user = decodeURIComponent(proxy.username);
  const pass = decodeURIComponent(proxy.password);
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

function openConnectTunnel(
  proxy: URL,
  targetHost: string,
  targetPort: number,
  signal: AbortSignal | undefined,
  servername = targetHost,
): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const authority = `${targetHost.includes(':') ? `[${targetHost}]` : targetHost}:${targetPort}`;
    const auth = proxyAuthHeader(proxy);
    const transport = proxy.protocol === 'https:' ? https : http;
    let settled = false;
    let activeTls: tls.TLSSocket | null = null;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const connectReq = transport.request({
      host: proxy.hostname,
      port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: authority,
      headers: {
        Host: authority,
        ...(auth ? { 'Proxy-Authorization': auth } : {}),
      },
      agent: false,
    });
    const onAbort = () => {
      connectReq.destroy();
      activeTls?.destroy();
      done(() => reject(abortError()));
    };
    const onConnectClose = () => done(() => reject(new Error('代理 CONNECT 连接提前关闭')));
    signal?.addEventListener('abort', onAbort, { once: true });
    connectReq.on('error', (error) => done(() => reject(error)));
    connectReq.once('close', onConnectClose);
    connectReq.once('connect', (res, socket, head) => {
      connectReq.off('close', onConnectClose);
      if (res.statusCode !== 200) {
        socket.destroy();
        return done(() => reject(new Error(`代理 CONNECT 失败：HTTP ${res.statusCode ?? 0}`)));
      }
      if (settled || signal?.aborted) {
        socket.destroy();
        return done(() => reject(abortError()));
      }
      if (head.length > 0) socket.unshift(head);
      const tlsSocket = tls.connect({ socket, servername });
      activeTls = tlsSocket;
      tlsSocket.once('error', (error) => done(() => reject(error)));
      tlsSocket.once('close', () => done(() => reject(new Error('代理 TLS 隧道提前关闭'))));
      tlsSocket.once('secureConnect', () => done(() => resolve(tlsSocket)));
    });
    connectReq.end();
  });
}

function toNodeHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

interface TunnelOptions extends https.RequestOptions {
  /** Node 在调用代理的 createConnection 前已取走请求本身的 signal */
  readonly tunnelSignal?: AbortSignal;
}

interface OriginLoad {
  active: number;
  readonly waiting: Set<() => void>;
}

/** 同一代理下按目标站点复用 HTTPS 隧道。建连前统一排队，避免连接池再次排队时沿用已取消的隧道信号 */
class ProxyHttpsAgent extends https.Agent {
  private readonly proxy: URL;
  private readonly loads = new Map<string, OriginLoad>();

  constructor(proxy: URL) {
    super({
      keepAlive: true,
      keepAliveMsecs: 15_000,
      maxFreeSockets: PROXY_MAX_SOCKETS,
      timeout: PROXY_IDLE_TIMEOUT_MS,
    });
    this.proxy = proxy;
  }

  /** 从开始建连到读完响应体占一个名额，排队的请求取消后不再建连 */
  async acquire(origin: string, signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) throw abortError();
    const load = this.loads.get(origin) ?? { active: 0, waiting: new Set<() => void>() };
    this.loads.set(origin, load);
    if (load.active < PROXY_MAX_SOCKETS) load.active += 1;
    else {
      await new Promise<void>((resolve, reject) => {
        const resume = () => {
          signal.removeEventListener('abort', cancel);
          resolve();
        };
        const cancel = () => {
          load.waiting.delete(resume);
          reject(abortError());
        };
        load.waiting.add(resume);
        signal.addEventListener('abort', cancel, { once: true });
      });
    }
    return () => {
      const next = load.waiting.values().next().value;
      if (next) {
        load.waiting.delete(next);
        next();
      } else {
        load.active -= 1;
        if (load.active === 0) this.loads.delete(origin);
      }
    };
  }

  override createConnection(
    options: TunnelOptions,
    callback?: (err: Error | null, stream: Duplex) => void,
  ): Duplex | null | undefined {
    const host = String(options.host ?? options.hostname ?? '');
    const port = Number(options.port) || 443;
    const servername =
      typeof options.servername === 'string' && options.servername ? options.servername : host;
    const timeout = AbortSignal.timeout(PROXY_CONNECT_TIMEOUT_MS);
    const signal = options.tunnelSignal
      ? AbortSignal.any([timeout, options.tunnelSignal])
      : timeout;
    openConnectTunnel(this.proxy, host, port, signal, servername).then(
      (socket) => callback?.(null, socket),
      (error: unknown) => {
        const failed = new PassThrough();
        failed.destroy();
        callback?.(error instanceof Error ? error : new Error(String(error)), failed);
      },
    );
    return undefined;
  }
}

async function sendSingleHop(
  target: URL,
  proxy: URL,
  method: string,
  headers: Headers,
  body: Uint8Array | null,
  signal: AbortSignal,
  httpsAgent: ProxyHttpsAgent,
): Promise<IncomingMessage> {
  const release =
    target.protocol === 'https:' ? await httpsAgent.acquire(target.origin, signal) : null;
  return new Promise<IncomingMessage>((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const nodeHeaders = toNodeHeaders(headers);
    if (body && !headers.has('content-length'))
      nodeHeaders['content-length'] = String(body.byteLength);
    let settled = false;
    let activeReq: http.ClientRequest | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      activeReq?.destroy();
      finish(() => reject(abortError()));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const dispatch = (req: http.ClientRequest) => {
      activeReq = req;
      // 取消异步建连时，同一个请求可能先报中止，随后又报连接重置。只结算一次，保留错误监听
      req.on('error', (error) => finish(() => reject(error)));
      req.once('close', () => finish(() => reject(new Error('代理请求连接提前关闭'))));
      req.once('response', (res) => {
        if (settled) {
          res.destroy();
          return;
        }
        if (release) res.once('close', release);
        finish(() => resolve(res));
      });
      if (body && body.byteLength > 0) req.end(body);
      else req.end();
    };

    if (target.protocol === 'https:') {
      const targetPort = Number(target.port) || 443;
      const options: TunnelOptions = {
        protocol: 'https:',
        hostname: target.hostname,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        method,
        headers: { Host: target.host, ...nodeHeaders },
        agent: httpsAgent,
        tunnelSignal: signal,
      };
      dispatch(https.request(options));
      return;
    }

    const auth = proxyAuthHeader(proxy);
    const transport = proxy.protocol === 'https:' ? https : http;
    dispatch(
      transport.request({
        host: proxy.hostname,
        port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
        method,
        path: target.href,
        headers: {
          Host: target.host,
          ...nodeHeaders,
          ...(auth ? { 'Proxy-Authorization': auth } : {}),
        },
        agent: false,
      }),
    );
  }).catch((error: unknown) => {
    release?.();
    throw error;
  });
}

const absorbError = () => {};

function destroySafely(stream: Readable, res: IncomingMessage): void {
  // 销毁后底层 socket 仍可能晚一拍抛出连接重置，挂空监听避免触发未捕获异常
  stream.on('error', absorbError);
  if (res !== stream) res.on('error', absorbError);
  stream.destroy();
  if (res !== stream) res.destroy();
}

function toWebStream(
  stream: Readable,
  res: IncomingMessage,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  let settled = false;
  let cleanup: (() => void) | undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const finishError = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup?.();
        controller.error(error);
      };
      const finishClose = () => {
        if (settled) return;
        settled = true;
        cleanup?.();
        controller.close();
      };
      const onData = (chunk: Buffer | Uint8Array | string) => {
        if (settled) return;
        const bytes =
          typeof chunk === 'string'
            ? Buffer.from(chunk)
            : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        controller.enqueue(bytes);
      };
      const onEnd = () => finishClose();
      const onError = (error: unknown) => finishError(error);
      const onAborted = () => {
        finishError(signal?.aborted ? abortError() : new Error('上游响应连接提前中断'));
        destroySafely(stream, res);
      };
      const onStreamClose = () => {
        if (settled) return;
        if (signal?.aborted) finishError(abortError());
        else if (stream.readableEnded && res.complete) finishClose();
        else finishError(new Error('上游响应未完整结束'));
      };
      const onResClose = () => {
        if (settled || res.complete) return;
        finishError(signal?.aborted ? abortError() : new Error('上游响应未完整结束'));
        destroySafely(stream, res);
      };
      const onAbort = () => {
        finishError(abortError());
        destroySafely(stream, res);
      };
      cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
        stream.off('data', onData);
        stream.off('end', onEnd);
        stream.off('error', onError);
        stream.off('close', onStreamClose);
        res.off('aborted', onAborted);
        if (res !== stream) res.off('close', onResClose);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      if (stream.destroyed) {
        onStreamClose();
        return;
      }
      stream.on('data', onData);
      stream.once('end', onEnd);
      stream.once('error', onError);
      stream.once('close', onStreamClose);
      res.once('aborted', onAborted);
      if (res !== stream) res.once('close', onResClose);
      signal?.addEventListener('abort', onAbort, { once: true });
    },
    cancel() {
      settled = true;
      cleanup?.();
      destroySafely(stream, res);
    },
  });
}

function buildResponse(res: IncomingMessage, method: string, signal?: AbortSignal): Response {
  const status = res.statusCode ?? 200;
  const headers = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const item of value) headers.append(key, item);
    else headers.append(key, value);
  }
  if (method === 'HEAD' || NULL_BODY_STATUSES.has(status)) {
    res.resume();
    return new Response(null, { status, statusText: res.statusMessage ?? '', headers });
  }
  let stream: Readable = res;
  const encoding = headers.get('content-encoding')?.trim().toLowerCase() ?? '';
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    stream = res.pipe(createGunzip());
    headers.delete('content-encoding');
    headers.delete('content-length');
  } else if (encoding === 'deflate') {
    stream = res.pipe(createInflate());
    headers.delete('content-encoding');
    headers.delete('content-length');
  } else if (encoding === 'br') {
    stream = res.pipe(createBrotliDecompress());
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  return new Response(toWebStream(stream, res, signal), {
    status,
    statusText: res.statusMessage ?? '',
    headers,
  });
}

/** 构造带系统代理支持的 `fetch`；目标直连或命中绕过规则时直接交给 `baseFetch` */
export function createProxyFetch(
  baseFetch: typeof fetch,
  getConfig: () => Promise<ProxyConfig>,
): typeof fetch {
  const httpsAgents = new Map<string, ProxyHttpsAgent>();
  const httpsAgentFor = (proxy: URL): ProxyHttpsAgent => {
    const key = proxy.href;
    const existing = httpsAgents.get(key);
    if (existing) return existing;
    if (httpsAgents.size >= 4) {
      const oldest = httpsAgents.keys().next().value;
      if (oldest !== undefined) {
        httpsAgents.get(oldest)?.destroy();
        httpsAgents.delete(oldest);
      }
    }
    const agent = new ProxyHttpsAgent(proxy);
    httpsAgents.set(key, agent);
    return agent;
  };
  return async (input, init) => {
    const request = new Request(input, init);
    const signal = init?.signal ?? request.signal;
    let target = new URL(request.url);
    const config = await getConfig();
    let proxy = proxyUrlFor(target, config);
    if (!proxy) return baseFetch(input, init);

    let method = request.method.toUpperCase();
    const headers = new Headers(request.headers);
    let body: Uint8Array | null =
      method !== 'GET' && method !== 'HEAD' && request.body
        ? new Uint8Array(await request.arrayBuffer())
        : null;

    for (let hop = 0; ; hop += 1) {
      if (!proxy) {
        return baseFetch(target, {
          method,
          headers,
          ...(body ? { body: Buffer.from(body) } : {}),
          redirect: request.redirect,
          signal,
        });
      }
      const res = await sendSingleHop(
        target,
        proxy,
        method,
        headers,
        body,
        signal,
        httpsAgentFor(proxy),
      );
      const status = res.statusCode ?? 200;
      const location = res.headers.location;
      if (location && REDIRECT_STATUSES.has(status)) {
        if (request.redirect === 'manual') return buildResponse(res, method, signal);
        res.resume();
        if (request.redirect === 'error') throw new TypeError('Unexpected redirect');
        if (hop >= MAX_REDIRECTS) throw new TypeError('Too many redirects');
        const next = new URL(location, target);
        if (next.origin !== target.origin) {
          headers.delete('authorization');
          headers.delete('cookie');
        }
        if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
          method = 'GET';
          body = null;
          headers.delete('content-length');
          headers.delete('content-type');
        }
        target = next;
        proxy = proxyUrlFor(target, config);
        continue;
      }
      return buildResponse(res, method, signal);
    }
  };
}

/** 设置代理时改写的环境变量；带 `--use-env-proxy` 启动的来源包 Worker 与它们的请求库会读取 */
const PROXY_VARIABLES = [
  'HTTP_PROXY',
  'http_proxy',
  'HTTPS_PROXY',
  'https_proxy',
  'ALL_PROXY',
  'all_proxy',
  'NO_PROXY',
  'no_proxy',
];

export interface SystemProxyGuard {
  /** 换成另一种代理设置，之后的请求照新的走 */
  use(setting: ProxySetting): Promise<void>;
  restore(): void;
}

/**
 * 为后端进程安装带代理支持的全局 `fetch`，并把所用的代理同步到环境变量，供来源包的 Worker 继承。
 * 跟随系统时，启动前已有的代理环境变量优先于 Windows 系统代理
 */
export async function installSystemProxy(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  queryWin: () => Promise<ProxyConfig | null> = queryWindowsRegistry,
  initial: ProxySetting = SYSTEM_PROXY,
): Promise<SystemProxyGuard> {
  const given = PROXY_VARIABLES.map((name) => [name, env[name]] as const);
  const fromEnv = readEnvProxyConfig(env);
  let setting = initial;
  let cached: { readonly at: number; readonly config: ProxyConfig } | null = null;
  let refreshing: Promise<ProxyConfig> | undefined;

  function syncEnv(config: ProxyConfig): void {
    // Windows 的环境变量不分大小写，要全部删完再写
    for (const name of PROXY_VARIABLES) delete env[name];
    if (setting.mode === 'system' && (fromEnv || (!config.http && !config.https))) {
      for (const [name, value] of given) if (value !== undefined) env[name] = value;
      return;
    }
    if (config.http) env.HTTP_PROXY = config.http.href;
    if (config.https) env.HTTPS_PROXY = config.https.href;
    if (config.http || config.https) env.NO_PROXY = toNoProxyList(config.bypass);
  }

  async function configOf({ mode, url }: ProxySetting): Promise<ProxyConfig> {
    if (mode === 'system')
      return fromEnv ?? (platform === 'win32' ? await queryWin() : null) ?? DIRECT;
    const endpoint = mode === 'custom' ? parseProxyEndpoint(url) : null;
    return { http: endpoint, https: endpoint, bypass: [] };
  }

  async function refresh(): Promise<ProxyConfig> {
    for (;;) {
      const mine = setting;
      const config = await configOf(mine);
      // 查询途中换了设置，按新的再来一次
      if (mine !== setting) continue;
      cached = { at: Date.now(), config };
      syncEnv(config);
      return config;
    }
  }

  async function getConfig(): Promise<ProxyConfig> {
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.config;
    // 多片同时开始读取时只启动一个注册表查询进程
    refreshing ??= refresh().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  }

  await getConfig();
  const original = globalThis.fetch;
  globalThis.fetch = createProxyFetch(original, getConfig);
  return {
    async use(next) {
      setting = next;
      cached = null;
      await getConfig();
    },
    restore() {
      globalThis.fetch = original;
    },
  };
}
