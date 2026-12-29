import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicSource } from '../../../src/server/musicSource.ts';
import { sourceFor } from '../../music/sourcePackages.ts';
import {
  downloadTrack,
  openAddress,
  startTrackDownloads,
  type DownloadOpener,
} from '../../music/trackDownload.ts';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'track-download-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const signal = () => new AbortController().signal;
const bytes = (text: string) => Buffer.from(text, 'latin1');
const FLAC = bytes('fLaC0123456789');

function body(content: Buffer, size: number | null = content.length): DownloadOpener {
  return async () => ({
    size,
    chunks: (async function* () {
      yield content.subarray(0, 5);
      yield content.subarray(5);
    })(),
  });
}

describe('把一首写成临时文件', () => {
  it.each([
    ['flac', FLAC],
    ['m4a', bytes('\0\0\0\x20ftypM4A ')],
    ['mp3', Buffer.from([0xff, 0xfb, 0x90, 0x64, 0, 0])],
    ['mp3', bytes('ID3\x04\0\0\0\0\0\x02..\xff\xfb')],
    ['flac', bytes('ID3\x04\0\0\0\0\0\x02..fLaC')],
  ])('按内容认出 %s，扩展名随内容', async (extension, content) => {
    const file = await downloadTrack(directory, body(content), signal());
    expect(file).toMatchObject({ extension, bytes: content.length });
    expect(file.path.endsWith(`.${extension}`)).toBe(true);
    expect(await readFile(file.path)).toEqual(content);
    expect(await readdir(directory)).toHaveLength(1);
  });

  it('报告已下载与总字节数；上游没报大小时总数为 null', async () => {
    const seen: (readonly [number, number | null])[] = [];
    await downloadTrack(directory, body(FLAC, null), signal(), (...step) => seen.push(step));
    expect(seen).toEqual([
      [5, null],
      [FLAC.length, null],
    ]);
  });

  it.each([
    ['upstream-unavailable', body(FLAC, FLAC.length + 1)],
    ['invalid-upstream', body(bytes('<html>403</html>'))],
    ['invalid-upstream', body(Buffer.from([0xff, 0xf1, 0x50, 0x80]))],
    [
      'upstream-unavailable',
      (async () => ({
        size: null,
        chunks: (async function* () {
          yield FLAC;
          throw new Error('ECONNRESET');
        })(),
      })) satisfies DownloadOpener,
    ],
  ])('没下全或不是音频时报 %s，不留下文件', async (code, open) => {
    await expect(downloadTrack(directory, open, signal())).rejects.toMatchObject({ code });
    expect(await readdir(directory)).toEqual([]);
  });

  it('中途取消报 cancelled，不留下文件', async () => {
    const stop = new AbortController();
    const running = downloadTrack(directory, body(FLAC), stop.signal, () => stop.abort());
    await expect(running).rejects.toMatchObject({ code: 'cancelled' });
    expect(await readdir(directory)).toEqual([]);
  });

  it('按地址下载，应答不是 200 时报放不了', async () => {
    const server = createServer((request, response) => {
      if (request.url !== '/song') return response.writeHead(403).end();
      response.writeHead(200, { 'Content-Length': FLAC.length }).end(FLAC);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    const origin = `http://127.0.0.1:${typeof address === 'object' ? address?.port : 0}`;
    try {
      const file = await downloadTrack(directory, openAddress(`${origin}/song`, origin), signal());
      expect(file).toMatchObject({ extension: 'flac', bytes: FLAC.length });
      await expect(
        downloadTrack(directory, openAddress(`${origin}/gone`, origin), signal()),
      ).rejects.toMatchObject({ code: 'unplayable' });
    } finally {
      server.close();
    }
  });
});

describe('按平台下载', () => {
  const REF = { platform: 'wy', id: '1' } as const;
  const RESOURCE = {
    ref: REF,
    url: 'https://audio.example.test/1.flac',
    requestedQuality: 'flac',
    actualQuality: null,
    expiresAt: null,
    unblocked: false,
  } as const;

  function source(overrides: Partial<MusicSource> = {}, download = true): MusicSource {
    return {
      platforms: () => [
        {
          platform: 'wy',
          account: null,
          capabilities: {
            search: [],
            tracks: false,
            lists: [],
            artistAlbums: false,
            discover: [],
            discoverAreas: [],
            login: false,
            qualities: ['flac'],
            ...(download ? { download: true } : {}),
          },
        },
      ],
      search: () => Promise.reject(new Error('不该被调用')),
      resolve: async () => RESOURCE,
      dispose: async () => {},
      ...overrides,
    };
  }
  const start = (from: MusicSource, target = directory) =>
    startTrackDownloads(target, (platform) => sourceFor([{ name: 'ncm', source: from }], platform));

  /** 包直接交出的文件；`before` 在交出第一块之前调用 */
  const opens = (before?: () => void, close?: () => void): Partial<MusicSource> => ({
    open: async (_ref, quality) => ({
      size: FLAC.length,
      requestedQuality: quality,
      actualQuality: '320k',
      async *read() {
        yield FLAC.subarray(0, 5);
        before?.();
        yield FLAC.subarray(5);
      },
      close,
    }),
  });

  it('包直接交出文件时从包里读，报告实际音质并在结束后释放；下载中能查到进度，启动时清掉上次留下的文件', async () => {
    await writeFile(join(directory, 'old.part'), '');
    let during: unknown;
    const closed = vi.fn();
    const downloads = await start(source(opens(() => (during = downloads.progress(REF)), closed)));
    const file = await downloads.run({ ref: REF, quality: 'flac' }, signal());
    expect(file).toMatchObject({ extension: 'flac', bytes: FLAC.length, quality: '320k' });
    expect(during).toEqual({ received: 5, size: FLAC.length });
    expect(closed).toHaveBeenCalledOnce();
    expect(downloads.progress(REF)).toBeNull();
    expect(await readdir(directory)).toHaveLength(1);
  });

  it('给了 above 时只下载更高的音质，不高于它时不读文件，照样释放', async () => {
    const closed = vi.fn();
    const read = vi.fn();
    const downloads = await start(source(opens(read, closed)));
    const run = (above: '128k' | '320k') =>
      downloads.run({ ref: REF, quality: 'flac', above }, signal());
    expect(await run('320k')).toBe('not-better');
    expect(read).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledOnce();
    expect(await run('128k')).toMatchObject({ quality: '320k' });
  });

  it('包直接交出文件但读取中途取消时仍释放打开的文件', async () => {
    const stop = new AbortController();
    const closed = vi.fn();
    const downloads = await start(source(opens(() => stop.abort(), closed)));
    await expect(downloads.run({ ref: REF, quality: 'flac' }, stop.signal)).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(closed).toHaveBeenCalledOnce();
  });

  it('包直接交出的文件在读取阶段抛出跨包错误码时保留错误码并释放文件', async () => {
    const closed = vi.fn();
    const foreignError = Object.assign(new Error('429'), { code: 'rate-limited' });
    const downloads = await start(
      source({
        open: async (_ref, quality) => ({
          size: FLAC.length,
          requestedQuality: quality,
          actualQuality: 'flac',
          async *read() {
            yield FLAC.subarray(0, 4);
            throw foreignError;
          },
          close: closed,
        }),
      }),
    );
    await expect(downloads.run({ ref: REF, quality: 'flac' }, signal())).rejects.toMatchObject({
      code: 'rate-limited',
    });
    expect(closed).toHaveBeenCalledOnce();
    expect(await readdir(directory)).toEqual([]);
  });

  it('包直接交出的文件读取空闲超时后报 timeout 并释放打开的文件', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const closed = vi.fn();
    let stalled: () => void = () => {};
    const reachedStall = new Promise<void>((resolve) => {
      stalled = resolve;
    });
    try {
      const downloads = await start(
        source({
          open: async (_ref, quality) => ({
            size: FLAC.length,
            requestedQuality: quality,
            actualQuality: 'flac',
            async *read(_start, _end, readSignal) {
              yield FLAC.subarray(0, 4);
              stalled();
              await new Promise<void>((_, reject) => {
                readSignal.addEventListener('abort', () => reject(new Error('aborted')), {
                  once: true,
                });
              });
            },
            close: closed,
          }),
        }),
      );
      const running = downloads.run({ ref: REF, quality: 'flac' }, signal());
      const checked = expect(running).rejects.toMatchObject({ code: 'timeout' });
      await reachedStall;
      await vi.advanceTimersByTimeAsync(45_000);
      await checked;
      expect(closed).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('未声明 download 能力的包拒绝下载', async () => {
    const downloads = await start(source({}, false));
    await expect(downloads.run({ ref: REF, quality: 'flac' }, signal())).rejects.toMatchObject({
      code: 'unsupported',
    });
  });

  it.each([
    ['第三方补全的地址', { ...RESOURCE, unblocked: true }],
    ['音源脚本给的地址', { ...RESOURCE, sourceName: '野花' }],
  ])('不下载%s', async (_, answer) => {
    const resolve = vi.fn(async () => answer);
    const downloads = await start(source({ resolve }));
    await expect(downloads.run({ ref: REF, quality: 'flac' }, signal())).rejects.toMatchObject({
      code: 'unplayable',
    });
    expect(resolve).toHaveBeenCalledWith(REF, 'flac', expect.anything(), [], true);
  });

  it('只有音源脚本的包提供这个平台时报没有安装；MV 不下载', async () => {
    const scripted = await start(source({ fallback: true }));
    await expect(scripted.run({ ref: REF, quality: 'flac' }, signal())).rejects.toMatchObject({
      code: 'not-installed',
    });
    const downloads = await start(source());
    await expect(
      downloads.run({ ref: { platform: 'wy', id: 'mv_1' }, quality: 'flac' }, signal()),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('写不进临时目录时答 null', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = join(directory, 'file');
    const downloads = await start(source(opens()), join(file, 'inside'));
    await writeFile(file, '');
    expect(await downloads.run({ ref: REF, quality: 'flac' }, signal())).toBeNull();
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
