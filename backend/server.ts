import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir, readFile, realpath, rename, unlink, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import type { Worker } from 'node:worker_threads';
import { startPluginController } from './plugin-update/controller.ts';
import { startMusicService } from './music/musicService.ts';
import type { ComponentPackage } from './music/componentInstall.ts';
import { isRecord } from '../src/server/musicObjects.ts';
import { NETWORK_PROXY_PATH, readProxySetting } from '../src/server/networkProxyProtocol.ts';
import { DISK_SPACE_PATH, type DiskSpace } from '../src/server/diskSpace.ts';
import { diskVolume } from './diskVolume.ts';
import type { ProxyControl } from './proxySetting.ts';
import { CHECK_FAILURE_HEADER } from '../src/server/onlineAddress.ts';
import { startAlbumLookups } from './library/albumLookups.ts';
import { startLyricsCache } from './lyrics/lyricsCache.ts';
import { ListenHistoryWriteError, startListenHistory } from './history/listenHistory.ts';
import { startMirrorThread } from './library/mirrorThread.ts';
import { startCoverCache } from './covers/coverCache.ts';
import { startAnalysisCache } from './analysis/analysisCache.ts';
import { startTrackDetails } from './music/trackDetailsStore.ts';
import {
  DOWNLOAD_DETAILS_ACTIONS,
  DOWNLOAD_DETAILS_BODY_LIMIT,
  type DownloadDetailsAction,
} from '../src/server/downloadDetails.ts';
import {
  ALBUM_LOOKUPS_ACTIONS,
  ALBUM_LOOKUPS_BODY_LIMIT,
  type AlbumLookupsAction,
} from '../src/server/albumLookupsProtocol.ts';
import { LYRICS_CACHE_ACTIONS, type LyricsCacheAction } from '../src/server/lyricsCacheProtocol.ts';
import {
  LISTEN_HISTORY_ACTIONS,
  type ListenHistoryAction,
} from '../src/server/listenHistoryProtocol.ts';
import {
  COVER_CACHE_ACTIONS,
  COVER_CACHE_BODY_LIMIT,
  type CoverCacheAction,
} from '../src/server/coverCacheProtocol.ts';
import {
  ANALYSIS_CACHE_ACTIONS,
  ANALYSIS_CACHE_BODY_LIMIT,
  SPECTROGRAM_BODY_LIMIT,
  type AnalysisCacheKind,
  type AnalysisCacheAction,
} from '../src/server/analysisCacheProtocol.ts';
import {
  LIBRARY_MIRROR_ACTIONS,
  LIBRARY_MIRROR_BODY_LIMIT,
  type LibraryMirrorAction,
} from '../src/server/libraryMirrorProtocol.ts';
import { recentLines } from './diagnostics.ts';
import {
  BACKEND_DIAGNOSTICS_PATH,
  BACKEND_ORIGIN,
  BACKEND_PROTOCOL,
  type BackendDiagnostics,
  isBackendId,
  type BackendDescriptor,
  type BackendIdentity,
} from '../src/server/backendProtocol.ts';

export interface BackendOptions extends BackendIdentity {
  readonly directory: string;
  readonly launchId: string;
  readonly parentAlive?: () => boolean;
  /** 启动运行媒体库镜像的线程，线程里调 `serveLibraryMirror`；`state` 是状态目录 */
  readonly mirrorWorker: (state: string) => Worker;
  /** 随后端发布的来源包描述；没有描述的包不能下载 */
  readonly packages?: readonly ComponentPackage[];
  /** 开发时直接加载的来源包构建目录，不经下载与安装 */
  readonly sourceDirectories?: readonly string[];
  /**
   * 额外接受的页面来源：只有手动起后端联调（开发服务器页面经 URL 覆盖加载）才给；
   * 主题自身的引导永远只认 `BACKEND_ORIGIN`
   */
  readonly extraOrigins?: readonly string[];
  /** 手动联调时定死令牌，免去每次重抄；省略时每次启动随机 */
  readonly token?: string;
  /** 在线音乐服务的网络代理设置；省略时不提供读写它的路由 */
  readonly proxy?: ProxyControl;
}

export interface BackendServer {
  readonly descriptor: BackendDescriptor;
  close(): Promise<void>;
}

async function atomic(path: string, text: string): Promise<void> {
  const temp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temp, text, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

/** 读不出或不像端口时答 0，即由系统另选 */
async function lastPort(path: string): Promise<number> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    const port = typeof value === 'object' && value !== null && 'port' in value ? value.port : 0;
    return typeof port === 'number' && Number.isSafeInteger(port) && port > 0 && port < 65536
      ? port
      : 0;
  } catch {
    return 0;
  }
}

function originAllowed(origin: string | undefined, extra: readonly string[]): origin is string {
  return origin === BACKEND_ORIGIN || (origin !== undefined && extra.includes(origin));
}

function authenticated(
  request: IncomingMessage,
  token: string,
  port: number,
  extraOrigins: readonly string[],
): boolean {
  const authorization = request.headers.authorization;
  if (
    !originAllowed(request.headers.origin, extraOrigins) ||
    request.headers.host !== `127.0.0.1:${port}` ||
    typeof authorization !== 'string'
  )
    return false;
  const actual = Buffer.from(authorization);
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** `body` 是序列化好的 JSON */
function send(response: ServerResponse, status: number, body?: string | Uint8Array): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function respond(response: ServerResponse, status: number, value?: unknown): void {
  send(response, status, value === undefined ? undefined : JSON.stringify(value));
}

/** 端口只绑定回环；同源校验与随机令牌共同拒绝其他网页的请求 */
export async function startBackend(options: BackendOptions): Promise<BackendServer> {
  if (
    !/^\d+\.\d+\.\d+$/.test(options.version) ||
    !isBackendId(options.installId) ||
    !isBackendId(options.sessionId) ||
    !isBackendId(options.launchId)
  )
    throw new Error('后端启动身份无效');
  const directory = await realpath(options.directory);
  const state = join(directory, 'state');
  await mkdir(state, { recursive: true });
  if ((await realpath(state)).toLowerCase() !== state.toLowerCase())
    throw new Error('后端状态目录不能重定向到其他位置');
  const descriptorPath = join(state, `backend-run-${options.launchId}.json`);
  const locatorPath = join(state, `backend-${options.sessionId}.json`);
  const stopPath = join(state, `backend-stop-${options.launchId}.json`);
  const extraOrigins = options.extraOrigins ?? [];
  const token = options.token ?? randomBytes(32).toString('hex');
  const parentPid = process.ppid;
  const parentAlive =
    options.parentAlive ??
    (() => {
      try {
        process.kill(parentPid, 0);
        return true;
      } catch {
        return false;
      }
    });
  let closing: Promise<void> | undefined;
  let port = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let checking = false;
  const plugins = startPluginController({ ...options, directory });
  const analysisCache = startAnalysisCache(state);
  const music = await startMusicService(state, {
    appleDynamics: analysisCache.appleDynamics,
    // 卸载了上游库进过后端进程的包时，答复前删掉页面找后端用的两份记录，页面读不到就另起新进程；
    // 答复发出后关闭，与 /shutdown 走同一流程
    retire,
    exit: () => void close(),
    sourceDirectories: options.sourceDirectories ?? [],
    packages: {
      components: join(directory, 'components'),
      descriptors: options.packages ?? [],
      legacyLxData: join(directory, 'lxserver'),
    },
  });
  const albumLookups = startAlbumLookups(state);
  const lyricsCache = startLyricsCache(state);
  const listenHistory = startListenHistory(state);
  const libraryMirror = startMirrorThread(() => options.mirrorWorker(state));
  const coverCache = startCoverCache(state);
  const downloadDetails = startTrackDetails(state);
  async function downloadDetailsRequest(
    request: IncomingMessage,
    response: ServerResponse,
    action: DownloadDetailsAction,
  ): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > DOWNLOAD_DETAILS_BODY_LIMIT) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      respond(response, 200, downloadDetails.request(action, body));
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : '已下载曲目附带资料请求失败',
      });
    }
  }
  async function analysisRequest(
    request: IncomingMessage,
    response: ServerResponse,
    action: AnalysisCacheAction,
    kind: AnalysisCacheKind,
  ): Promise<void> {
    try {
      const limit =
        kind === 'spectrogram' && action === 'put'
          ? SPECTROGRAM_BODY_LIMIT
          : ANALYSIS_CACHE_BODY_LIMIT;
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > limit) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      respond(response, 200, analysisCache.request(action, body, kind));
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : '整轨分析缓存请求失败',
      });
    }
  }
  async function albumLookupsRequest(
    request: IncomingMessage,
    response: ServerResponse,
    action: AlbumLookupsAction,
  ): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > ALBUM_LOOKUPS_BODY_LIMIT) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      respond(response, 200, albumLookups.request(action, body));
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : '专辑查找记录请求失败',
      });
    }
  }
  async function coverRequest(
    request: IncomingMessage,
    response: ServerResponse,
    action: CoverCacheAction,
  ): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > COVER_CACHE_BODY_LIMIT) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      respond(response, 200, coverCache.request(action, body));
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : '封面缓存请求失败',
      });
    }
  }
  async function libraryRequest(
    request: IncomingMessage,
    response: ServerResponse,
    action: LibraryMirrorAction,
  ): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > LIBRARY_MIRROR_BODY_LIMIT) return respond(response, 413);
        chunks.push(bytes);
      }
      const { ok, body } = await libraryMirror.request(action, Buffer.concat(chunks));
      send(response, ok ? 200 : 400, body);
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : '媒体库镜像请求失败',
      });
    }
  }
  async function lyricsRequest(
    request: IncomingMessage,
    response: ServerResponse,
    action: LyricsCacheAction,
  ): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > 6 * 1024 * 1024) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      respond(response, 200, lyricsCache.request(action, body));
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : '歌词缓存请求失败',
      });
    }
  }
  async function historyRequest(
    request: IncomingMessage,
    response: ServerResponse,
    action: ListenHistoryAction,
  ): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > 256 * 1024) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      respond(response, 200, listenHistory.request(action, body));
    } catch (error) {
      // 写库失败答 500，页面留着这一条下次再送；记录无效答 400，页面丢掉
      respond(response, error instanceof ListenHistoryWriteError ? 500 : 400, {
        error: error instanceof Error ? error.message : '收听记录请求失败',
      });
    }
  }
  async function diskSpaceRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    try {
      let text = '';
      for await (const chunk of request.setEncoding('utf8')) {
        text += String(chunk);
        if (text.length > 4096) return respond(response, 413);
      }
      const body: unknown = JSON.parse(text);
      const [target, temp] = await Promise.all([
        diskVolume(isRecord(body) ? body.path : null),
        diskVolume(state),
      ]);
      respond(response, 200, { target, temp } satisfies DiskSpace);
    } catch {
      respond(response, 400, { error: '磁盘空间请求无效' });
    }
  }
  /** 空对象只读，带设置时保存后答复 */
  async function proxyRequest(
    request: IncomingMessage,
    response: ServerResponse,
    proxy: ProxyControl,
  ): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > 4096) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (isRecord(body) && 'mode' in body) {
        const setting = readProxySetting(body);
        if (!setting) return respond(response, 400, { error: '代理设置无效' });
        await proxy.save(setting);
      }
      respond(response, 200, proxy.current());
    } catch (error) {
      respond(response, error instanceof SyntaxError ? 400 : 500, {
        error: error instanceof Error ? error.message : '代理设置请求失败',
      });
    }
  }
  async function pluginRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        size += bytes.length;
        if (size > 3 * 1024 * 1024) return respond(response, 413);
        chunks.push(bytes);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const result = await plugins.request(request.url!.slice('/plugin/'.length), body);
      respond(response, 200, result);
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : '插件更新请求失败',
      });
    }
  }
  const server = createServer({ maxHeaderSize: 8192 }, (request, response) => {
    // fb2k 打开在线曲目的占位地址时不带页面来源与令牌：音频路由只核对 Host，只交出音频
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      request.url?.startsWith('/music/stream/')
    ) {
      if (request.headers.host !== `127.0.0.1:${port}`) return respond(response, 403);
      // 起播前的核对由页面发出，要读应答里的失败码
      if (request.method === 'HEAD' && originAllowed(request.headers.origin, extraOrigins)) {
        response.setHeader('Access-Control-Allow-Origin', request.headers.origin);
        response.setHeader('Access-Control-Expose-Headers', CHECK_FAILURE_HEADER);
        response.setHeader('Vary', 'Origin');
      }
      music.stream(request, response);
      return;
    }
    const origin = request.headers.origin;
    // 视频页的 `<video>` 以 CORS 方式取画面，带不了令牌头：只认主题页面的来源，令牌在地址里
    if (request.method === 'GET' && request.url?.startsWith('/music/video/')) {
      if (request.headers.host !== `127.0.0.1:${port}` || !originAllowed(origin, extraOrigins))
        return respond(response, 403);
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      music.video(request, response);
      return;
    }
    // `<img>` 取缩略图不带来源，也带不了令牌头，读钥在地址里；`fetch` 带来源时只认主题页面，并答 CORS 许可。
    // 两种应答都带 `Vary: Origin`：否则取色的 `fetch` 会拿到缓存里 `<img>` 那份不带 CORS 许可的应答
    if (request.method === 'GET' && request.url?.startsWith('/covers/thumb/')) {
      if (
        request.headers.host !== `127.0.0.1:${port}` ||
        (origin !== undefined && !originAllowed(origin, extraOrigins))
      )
        return respond(response, 403);
      response.setHeader('Vary', 'Origin');
      if (origin !== undefined) response.setHeader('Access-Control-Allow-Origin', origin);
      coverCache.image(request.url, response);
      return;
    }
    if (originAllowed(origin, extraOrigins) && request.headers.host === `127.0.0.1:${port}`) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      if (request.method === 'OPTIONS') {
        response.setHeader('Access-Control-Allow-Methods', 'GET, POST');
        response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        respond(response, 204);
        return;
      }
    }
    if (!authenticated(request, token, port, extraOrigins)) return respond(response, 403);
    if (request.method === 'POST' && music.accepts(request.url)) {
      void music.handle(request, response);
      return;
    }
    const lyricsAction = LYRICS_CACHE_ACTIONS.find((item) => request.url === `/lyrics/${item}`);
    if (request.method === 'POST' && lyricsAction) {
      void lyricsRequest(request, response, lyricsAction);
      return;
    }
    const historyAction = LISTEN_HISTORY_ACTIONS.find((item) => request.url === `/history/${item}`);
    if (request.method === 'POST' && historyAction) {
      void historyRequest(request, response, historyAction);
      return;
    }
    const lookupsAction = ALBUM_LOOKUPS_ACTIONS.find(
      (item) => request.url === `/album-lookups/${item}`,
    );
    if (request.method === 'POST' && lookupsAction) {
      void albumLookupsRequest(request, response, lookupsAction);
      return;
    }
    const coverAction = COVER_CACHE_ACTIONS.find((item) => request.url === `/covers/${item}`);
    if (request.method === 'POST' && coverAction) {
      void coverRequest(request, response, coverAction);
      return;
    }
    const kind = request.url?.startsWith('/spectrogram/') ? 'spectrogram' : 'analysis';
    const analysisAction = ANALYSIS_CACHE_ACTIONS.find(
      (item) => request.url === `/${kind}/${item}`,
    );
    if (request.method === 'POST' && analysisAction) {
      void analysisRequest(request, response, analysisAction, kind);
      return;
    }
    const detailsAction = DOWNLOAD_DETAILS_ACTIONS.find(
      (item) => request.url === `/download-details/${item}`,
    );
    if (request.method === 'POST' && detailsAction) {
      void downloadDetailsRequest(request, response, detailsAction);
      return;
    }
    const libraryAction = LIBRARY_MIRROR_ACTIONS.find((item) => request.url === `/library/${item}`);
    if (request.method === 'POST' && libraryAction) {
      void libraryRequest(request, response, libraryAction);
      return;
    }
    if (
      request.method === 'POST' &&
      /^\/plugin\/(status|prepare|start|authorize|cancel)$/.test(request.url ?? '')
    ) {
      void pluginRequest(request, response);
      return;
    }
    if (request.method === 'POST' && request.url === NETWORK_PROXY_PATH && options.proxy) {
      void proxyRequest(request, response, options.proxy);
      return;
    }
    if (request.method === 'POST' && request.url === DISK_SPACE_PATH) {
      void diskSpaceRequest(request, response);
      return;
    }
    if (request.url === BACKEND_DIAGNOSTICS_PATH && request.method === 'POST') {
      const answer: BackendDiagnostics = {
        systemDrive: process.env['SystemDrive'] ?? null,
        lines: recentLines(),
      };
      respond(response, 200, answer);
    } else if (request.url === '/health' && request.method === 'GET') {
      respond(response, 200, {
        protocol: BACKEND_PROTOCOL,
        version: options.version,
        installId: options.installId,
        sessionId: options.sessionId,
        launchId: options.launchId,
        pid: process.pid,
        hostPid: process.ppid,
        runtime: process.versions.node,
        arch: process.arch,
        executable: process.execPath,
        entry: process.argv[1] ?? '',
      });
    } else if (request.url === '/shutdown' && request.method === 'POST') {
      response.once('finish', () => {
        void close();
      });
      respond(response, 200, { success: true });
    } else respond(response, 404);
    request.resume();
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.keepAliveTimeout = 1000;
  const listen = (at: number) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(at, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
  // fb2k 队列里在线曲目的占位地址带着端口：先绑上次的端口，重启后这些地址仍然有效；被占用才由系统另选
  const portPath = join(state, 'backend-port.v1.json');
  const previous = await lastPort(portPath);
  try {
    await listen(previous);
  } catch (error) {
    if (!previous) throw error;
    await listen(0);
  }
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('后端端口不可用');
  port = address.port;
  // 记不下来只是下次另选端口，不影响这次启动
  if (port !== previous) await atomic(portPath, JSON.stringify({ port })).catch(() => {});
  const descriptor: BackendDescriptor = {
    protocol: BACKEND_PROTOCOL,
    version: options.version,
    installId: options.installId,
    sessionId: options.sessionId,
    launchId: options.launchId,
    pid: process.pid,
    port,
    token,
  };

  async function retire(): Promise<void> {
    await unlink(descriptorPath).catch(() => {});
    // 定位记录可能已被同一页面的新进程覆盖，只删仍指向本次启动的
    const locator: unknown = await readFile(locatorPath, 'utf8')
      .then((text): unknown => JSON.parse(text))
      .catch(() => null);
    if (isRecord(locator) && locator.launchId === options.launchId)
      await unlink(locatorPath).catch(() => {});
  }

  function close(): Promise<void> {
    if (closing) return closing;
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    const musicStopped = music.dispose();
    closing = new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }).then(async () => {
      await musicStopped;
      lyricsCache.dispose();
      albumLookups.dispose();
      listenHistory.dispose();
      await libraryMirror.dispose();
      coverCache.dispose();
      analysisCache.dispose();
      downloadDetails.dispose();
      await plugins.dispose().catch(() => {});
      // 定位记录可能已被新进程覆盖；退出只清理本次启动独占的文件
      await unlink(descriptorPath).catch(() => {});
      await unlink(stopPath).catch(() => {});
    });
    return closing;
  }

  try {
    await atomic(descriptorPath, JSON.stringify(descriptor));
    await atomic(locatorPath, JSON.stringify(descriptor));
  } catch (error) {
    await close();
    throw error;
  }
  // 手动联调直接从控制台输出拿端口与令牌；引导拉起的进程隐藏控制台，这行输出不可见
  console.log(JSON.stringify(descriptor));
  timer = setInterval(() => {
    if (checking || closing) return;
    checking = true;
    void access(stopPath)
      .then(
        () => true,
        () => false,
      )
      .then(async (stopped) => {
        // 宿主最小化时会挂起网页计时器，缺少网页心跳不能当作退出依据
        if (stopped || !parentAlive()) await close();
      })
      .finally(() => {
        checking = false;
      });
  }, 1000);
  timer.unref();
  return { descriptor, close };
}
