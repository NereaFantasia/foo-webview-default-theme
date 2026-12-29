import { randomBytes } from 'node:crypto';
import { mkdir, readdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, get, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSharedDownloads, type SharedDownloads } from '../../music/sharedDownload.ts';
import type { MusicResource } from '../../../src/server/musicProtocol.ts';
import type { MusicSourceBytes } from '../../../src/server/musicSource.ts';

const SERVERS: Server[] = [];
const DOWNLOADS: SharedDownloads[] = [];
const ROOTS: string[] = [];
/** 比「在连接前方多远之内就等它」的 2 MB 大，跳读时才会另起连接 */
const BODY = randomBytes(3 * 1024 * 1024);

afterEach(async () => {
  for (const downloads of DOWNLOADS.splice(0)) await downloads.dispose();
  for (const server of SERVERS.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const root of ROOTS.splice(0)) await rm(root, { recursive: true, force: true });
});

/**
 * 按 Range 每 2 毫秒送 64 KB，模拟比读者快、但不是一下就送完的上游。`files` 是路径到内容；
 * `gone` 为真的路径答 403，表示地址已失效
 */
async function upstream(
  files: Record<string, Buffer>,
  gone: (path: string) => boolean = () => false,
) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? '';
    requests.push(`${path} ${request.headers.range ?? ''}`);
    const body = files[path];
    if (!body || gone(path)) return response.writeHead(403).end();
    const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = Number(match?.[1] ?? 0);
    const end = match?.[2] ? Number(match[2]) : body.length - 1;
    response.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${body.length}`,
      'Content-Length': end - start + 1,
    });
    let closed = false;
    response.on('close', () => (closed = true));
    void (async () => {
      for (let at = start; at <= end && !closed; at += 65536) {
        response.write(body.subarray(at, Math.min(end + 1, at + 65536)));
        await new Promise((resume) => setTimeout(resume, 2));
      }
      response.end();
    })();
  });
  SERVERS.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  return { origin: `http://127.0.0.1:${address.port}`, requests };
}

const resource = (url: string): MusicResource => ({
  ref: { platform: 'wy', id: 'mv_1' },
  url,
  requestedQuality: '128k',
  actualQuality: null,
  expiresAt: null,
  unblocked: false,
});

function open(url: string, range: string, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    get(url, { headers: { Range: range }, signal }, resolve).once('error', reject);
  });
}

async function downloads() {
  const root = await mkdtemp(join(tmpdir(), 'theme-shared-'));
  ROOTS.push(root);
  const log: string[] = [];
  const directory = join(root, 'shared');
  const created = await createSharedDownloads(directory, (message) => log.push(message));
  DOWNLOADS.push(created);
  return { created, log, directory };
}

async function collect(bytes: MusicSourceBytes, start: number, end: number) {
  const parts: Buffer[] = [];
  for await (const chunk of bytes.read(start, end, new AbortController().signal))
    parts.push(Buffer.from(chunk));
  return Buffer.concat(parts);
}

/** 释放时运行日志里记下的上游下载字节数 */
function downloaded(log: readonly string[], key: string): number {
  const line = log.find((item) => item.startsWith(`共享下载 ${key}：`));
  return Number(/上游下载 (\d+) 字节/.exec(line ?? '')?.[1] ?? Number.NaN);
}

describe('共享下载', () => {
  it('临时目录恢复时同时读取用量和清理，统计只包含清理前或清理后的完整结果', async () => {
    const root = await mkdtemp(join(tmpdir(), 'theme-shared-'));
    ROOTS.push(root);
    const directory = join(root, 'shared');
    await writeFile(directory, '已占用');
    const shared = await createSharedDownloads(directory, () => {});
    DOWNLOADS.push(shared);
    await expect(shared.staleBytes()).rejects.toThrow();
    await rm(directory);
    await mkdir(directory);
    const files = Array.from({ length: 16 }, (_, index) => join(directory, `track-${index}.part`));
    await Promise.all(files.map((path) => writeFile(path, 'data')));
    const [usage] = await Promise.all([shared.staleBytes(), shared.prepareDirectory()]);
    expect([0, files.length * 4]).toContain(usage);
    expect(await shared.staleBytes()).toBe(0);
    expect(await readdir(directory)).toEqual([]);
  });

  it('两个读者同时读同一个文件，内容都对，上游只下一遍', async () => {
    const { origin, requests } = await upstream({ '/mv.mp4': BODY });
    const { created, log } = await downloads();
    const source = { resolve: vi.fn(async () => resource(`${origin}/mv.mp4`)), open };
    const [audio, video] = await Promise.all([
      created.open('wy/mv_1', source),
      created.open('wy/mv_1', source),
    ]);
    expect(audio.size).toBe(BODY.length);
    const [a, b] = await Promise.all([
      collect(audio, 0, BODY.length - 1),
      collect(video, 0, BODY.length - 1),
    ]);
    expect(a.equals(BODY) && b.equals(BODY)).toBe(true);
    expect(source.resolve).toHaveBeenCalledTimes(1);
    expect(requests).toEqual(['/mv.mp4 bytes=0-']);
    await created.dispose();
    expect(downloaded(log, 'wy/mv_1')).toBe(BODY.length);
  });

  it('跳读时从新位置另起连接；之后补读前面的缺口，已下载的段不重下', async () => {
    const { origin, requests } = await upstream({ '/mv.mp4': BODY });
    const { created, log } = await downloads();
    const bytes = await created.open('wy/mv_1', {
      resolve: async () => resource(`${origin}/mv.mp4`),
      open,
    });
    const tail = BODY.length - 256 * 1024;
    expect((await collect(bytes, tail, BODY.length - 1)).equals(BODY.subarray(tail))).toBe(true);
    expect(requests).toContain(`/mv.mp4 bytes=${tail}-`);
    expect((await collect(bytes, 0, BODY.length - 1)).equals(BODY)).toBe(true);
    await created.dispose();
    // 连接写完一块才发现撞上了已下载的段，最多多下一块
    expect(downloaded(log, 'wy/mv_1')).toBeLessThanOrEqual(BODY.length + 65536);
  });

  it('地址失效时带着旧地址重新取，从断处接着下', async () => {
    let first = true;
    const { origin } = await upstream({ '/old.mp4': BODY, '/new.mp4': BODY }, (path) => {
      if (path !== '/old.mp4') return false;
      const expired = !first;
      first = false;
      return expired;
    });
    const { created } = await downloads();
    const old = resource(`${origin}/old.mp4`);
    const resolve = vi.fn(async (stale: MusicResource | null) =>
      stale ? resource(`${origin}/new.mp4`) : old,
    );
    const bytes = await created.open('wy/mv_1', { resolve, open });
    const tail = BODY.length - 256 * 1024;
    expect((await collect(bytes, tail, BODY.length - 1)).equals(BODY.subarray(tail))).toBe(true);
    expect(resolve.mock.calls.map(([stale]) => stale)).toEqual([null, old]);
  });

  it('新地址上文件大小变了，等在缺口上的读取报上游不可用', async () => {
    let first = true;
    const { origin } = await upstream(
      { '/old.mp4': BODY, '/new.mp4': BODY.subarray(0, BODY.length - 1) },
      (path) => {
        if (path !== '/old.mp4') return false;
        const expired = !first;
        first = false;
        return expired;
      },
    );
    const { created } = await downloads();
    const bytes = await created.open('wy/mv_1', {
      resolve: async (stale) => resource(`${origin}/${stale ? 'new' : 'old'}.mp4`),
      open,
    });
    await expect(collect(bytes, BODY.length - 1024, BODY.length - 1)).rejects.toMatchObject({
      code: 'upstream-unavailable',
    });
  });

  it('磁盘上只留最近用的两个文件，丢掉时记下下载量；释放后目录清空', async () => {
    const small = BODY.subarray(0, 100_000);
    const { origin } = await upstream({ '/a': small, '/b': small, '/c': small });
    const { created, log, directory } = await downloads();
    for (const name of ['a', 'b', 'c']) {
      const bytes = await created.open(`wy/mv_${name}`, {
        resolve: async () => resource(`${origin}/${name}`),
        open,
      });
      expect((await collect(bytes, 0, small.length - 1)).equals(small)).toBe(true);
    }
    await vi.waitFor(async () => expect(await readdir(directory)).toHaveLength(2));
    expect(downloaded(log, 'wy/mv_a')).toBe(small.length);
    await created.dispose();
    expect(await readdir(directory)).toEqual([]);
  });
});
