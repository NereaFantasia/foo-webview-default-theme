import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { serveLibraryMirror } from '../../backend/library/mirrorThread.ts';

// 从源码运行媒体库镜像的线程。发布的后端以自己的入口文件作线程入口，源码里的入口要先构建才能运行

if (!isMainThread && parentPort && typeof workerData === 'string')
  serveLibraryMirror(parentPort, workerData);

export const mirrorWorker = (state: string): Worker =>
  new Worker(new URL(import.meta.url), { workerData: state });
