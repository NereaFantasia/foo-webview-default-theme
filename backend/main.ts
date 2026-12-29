import { parseArgs } from 'node:util';
import { readdirSync, readFileSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { isRecord } from '../src/server/musicObjects.ts';
import { isBackendId } from '../src/server/backendProtocol.ts';
import { captureConsole } from './diagnostics.ts';
import { serveLibraryMirror } from './library/mirrorThread.ts';
import { readComponentPackage, type ComponentPackage } from './music/componentInstall.ts';
import { startProxyControl } from './proxySetting.ts';
import { startBackend } from './server.ts';
import { installSystemProxy } from './systemProxy.ts';

declare const __BACKEND_VERSION__: string;

/**
 * 来源包描述 `<包名>.json` 默认与 server.cjs 放在一起，给了 `--package` 时只读给的那几份。
 * 读不出或无效的跳过，那个包不能下载
 */
function componentPackages(given: readonly string[] | undefined): ComponentPackage[] {
  let paths = given ?? [];
  if (!given) {
    const directory = dirname(process.argv[1] ?? '');
    try {
      paths = readdirSync(directory)
        .filter((file) => file.endsWith('.json'))
        .map((file) => join(directory, file));
    } catch {
      return [];
    }
  }
  return paths.flatMap((path) => {
    try {
      const found = readComponentPackage(readFileSync(path, 'utf8'), basename(path, '.json'));
      return found ? [found] : [];
    } catch {
      return [];
    }
  });
}

function extraOrigins(raw: readonly string[] | undefined): string[] {
  return (raw ?? []).map((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error('额外的页面来源无效');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new Error('额外的页面来源无效');
    return url.origin;
  });
}

/** 即使参数解析失败也要按这三样尽量落错误文件；读不到就只在控制台报告 */
let directory: string | undefined;
let sessionId: string | undefined;
let launchId: string | undefined;

// 顶层捕获参数解析异常，确保启动失败时仍能写出错误文件
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      directory: { type: 'string' },
      'install-id': { type: 'string' },
      'session-id': { type: 'string' },
      'launch-id': { type: 'string' },
      // 手动联调与从源码运行时用的几项，主题的引导不会传：额外接受的页面来源、定死的令牌、
      // 来源包描述的路径，以及构建好的来源包目录。除令牌外都可以给多次
      'allow-origin': { type: 'string', multiple: true },
      token: { type: 'string' },
      package: { type: 'string', multiple: true },
      'source-dir': { type: 'string', multiple: true },
    },
  });
  directory = values.directory;
  sessionId = values['session-id'];
  launchId = values['launch-id'];
  const installId = values['install-id'];
  const token = values.token;
  if (!directory || !isBackendId(installId) || !isBackendId(sessionId) || !isBackendId(launchId))
    throw new Error('后端启动参数无效');
  if (token !== undefined && !/^[0-9a-f]{64}$/.test(token)) throw new Error('后端启动参数无效');
  if (process.env.NODE_OPTIONS || process.env.NODE_PATH)
    throw new Error('后端运行环境包含 NODE_OPTIONS 或 NODE_PATH');
  // 启动期间保留这份标记，页面等不到连接时据此区分进程没有开始运行与启动未完成
  const marker = join(resolve(directory), 'state', `backend-start-${launchId}.json`);
  await writeFile(marker, '{}').catch(() => {});
  const proxy = await startProxyControl(join(resolve(directory), 'state'), (setting) =>
    installSystemProxy(process.env, process.platform, undefined, setting),
  );
  try {
    await startBackend({
      directory,
      installId,
      sessionId,
      launchId,
      version: __BACKEND_VERSION__,
      packages: componentPackages(values.package),
      sourceDirectories: (values['source-dir'] ?? []).map((path) => resolve(path)),
      extraOrigins: extraOrigins(values['allow-origin']),
      proxy,
      // 线程与主线程加载同一个入口文件，按 `workerData` 区分
      mirrorWorker: (state) =>
        new Worker(process.argv[1] ?? '', { workerData: { libraryMirror: state } }),
      ...(token === undefined ? {} : { token }),
    });
  } finally {
    await unlink(marker).catch(() => {});
  }
}

function run(): void {
  captureConsole();

  // 来源包与它们的上游库在这个进程里运行。它们留下的未处理拒绝与未捕获异常只记下来：Node 缺省会因此结束进程，
  // 封面、歌词、媒体库镜像与收听记录会跟着一起停；包每次启动都出错时，页面也无法经后端卸载它
  const survive = (label: string) => (reason: unknown) =>
    console.error(label, reason instanceof Error ? (reason.stack ?? reason.message) : reason);
  process.on('unhandledRejection', survive('未处理的拒绝：'));
  process.on('uncaughtException', survive('未捕获的异常：'));

  void main().catch(async (error: unknown) => {
    // 引导拉起的进程经错误文件报告原因；控制台手动拉起的直接打印，两边都要看得见
    console.error(error instanceof Error ? error.message : error);
    if (directory && isBackendId(sessionId) && isBackendId(launchId)) {
      await writeFile(
        join(resolve(directory), 'state', `backend-error-${launchId}.json`),
        JSON.stringify({
          launchId,
          error: error instanceof Error ? error.message : '后端启动失败',
        }),
        { flag: 'wx' },
      ).catch(() => {});
    }
    process.exitCode = 1;
  });
}

if (isMainThread) run();
else if (parentPort && isRecord(workerData) && typeof workerData.libraryMirror === 'string')
  serveLibraryMirror(parentPort, workerData.libraryMirror);
