import { join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { isRecord } from '../../src/server/musicObjects.ts';
import type { MusicSource, MusicSourceContext } from '../../src/server/musicSource.ts';
import { startAppleAccount } from './appleAccount.ts';
import { startAppleHost } from './appleHost.ts';
import { startAppleSource } from './appleSource.ts';
import { serveApple } from './appleWorker.ts';

// 后端与 Worker 加载的是同一个入口文件，按 `workerData` 区分；Worker 从中取状态目录
if (!isMainThread && parentPort && isRecord(workerData) && typeof workerData.apple === 'string')
  void serveApple(parentPort, join(__dirname, 'app'), workerData.apple);

/** 包的入口。程序在入口模块旁的 `app` 目录，等到第一次请求时才由 Worker 装载 */
export async function start(context: MusicSourceContext): Promise<MusicSource> {
  const host = startAppleHost({
    spawn: () =>
      new Worker(__filename, {
        execArgv: ['--use-env-proxy'],
        workerData: { apple: context.stateDirectory },
      }),
    environment: () =>
      [process.env.HTTP_PROXY, process.env.HTTPS_PROXY, process.env.NO_PROXY].join(' '),
    log: context.log,
  });
  const account = startAppleAccount(host, context.stateDirectory, context.invalidate);
  await account.ready();
  return startAppleSource(host, account, {
    stateDirectory: context.stateDirectory,
    audioMix: context.audioMix,
  });
}
