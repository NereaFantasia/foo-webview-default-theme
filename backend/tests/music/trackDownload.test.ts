import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicQuality } from '../../../src/server/musicObjects.ts';
import type { MusicSource, MusicSourceFile } from '../../../src/server/musicSource.ts';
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

  function source(
    overrides: Partial<MusicSource> = {},
    download = true,
    qualities: readonly MusicQuality[] = ['flac'],
  ): MusicSource {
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
            qualities,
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

  function sizedSource(
    problem: (quality: MusicQuality) => string | null,
    qualities: readonly MusicQuality[] = ['flac24bit', '320k', 'flac'],
  ) {
    return source(
      {
        open: async (_ref, quality, _signal, mix, purpose) => {
          if (mix || purpose !== 'download') throw new Error('需要立体声下载请求');
          const code = problem(quality);
          if (code) throw Object.assign(new Error(code), { code });
          return {
            size: FLAC.length,
            requestedQuality: quality,
            actualQuality: quality,
            async *read() {
              yield FLAC;
            },
          };
        },
      },
      true,
      qualities,
    );
  }

  const job = { ref: REF, quality: 'flac24bit' } as const;
  const remainingFiles = async () => (existsSync(directory) ? readdir(directory) : []);

  function stagedSource(stageDownload: NonNullable<MusicSourceFile['stageDownload']>) {
    return source({
      open: async (_ref, quality) => ({
        size: FLAC.length,
        requestedQuality: quality,
        actualQuality: 'flac',
        read: () => {
          throw new Error('独占的临时文件不应再读回复制');
        },
        stageDownload,
      }),
    });
  }

  it('接管独占的临时文件，保留文件身份、实际音质和移交期间的进度', async () => {
    const original = join(directory, 'original');
    const output = join(directory, 'download');
    await writeFile(original, FLAC);
    const before = await stat(original, { bigint: true });
    let during: unknown;
    const downloads = await start(
      stagedSource(async (part, _signal, progress) => {
        progress(5);
        during = downloads.progress(REF);
        await rename(original, part);
      }),
      output,
    );
    const file = await downloads.run(job, signal());
    expect(file).toMatchObject({ extension: 'flac', bytes: FLAC.length, quality: 'flac' });
    if (!file || file === 'not-better') throw new Error('未得到临时文件');
    expect((await stat(file.path, { bigint: true })).ino).toBe(before.ino);
    expect(await readFile(file.path)).toEqual(FLAC);
    expect(existsSync(original)).toBe(false);
    expect(await readdir(output)).toHaveLength(1);
    expect(during).toEqual({ received: 5, size: FLAC.length });
    expect(downloads.progress(REF)).toBeNull();
  });

  it.each([
    ['长度不符', FLAC.subarray(0, 7), 'upstream-unavailable'],
    ['格式无效', Buffer.alloc(FLAC.length), 'invalid-upstream'],
  ] as const)('移交的文件%s时不采信进度，清理残留', async (_label, data, code) => {
    const downloads = await start(
      stagedSource(async (part, _signal, progress) => {
        await writeFile(part, data);
        progress(FLAC.length);
      }),
    );
    await expect(downloads.run(job, signal())).rejects.toMatchObject({ code });
    expect(await remainingFiles()).toEqual([]);
  });

  it('移交时取消，后端不留下已写完的文件', async () => {
    const controller = new AbortController();
    const downloads = await start(
      stagedSource(async (part) => {
        await writeFile(part, FLAC);
        controller.abort();
      }),
    );
    await expect(downloads.run(job, controller.signal)).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(await remainingFiles()).toEqual([]);
  });

  it('移交失败时区分来源拒绝与本机写盘错误', async () => {
    const rejected = (code: string) =>
      stagedSource(async (part) => {
        await writeFile(part, FLAC);
        throw Object.assign(new Error('移交失败'), { code });
      });
    const denied = await start(rejected('license-refused'));
    await expect(denied.run(job, signal())).rejects.toMatchObject({ code: 'license-refused' });
    expect(await remainingFiles()).toEqual([]);
    const full = await start(rejected('ENOSPC'));
    expect(await full.run(job, signal())).toBeNull();
    expect(await remainingFiles()).toEqual([]);
  });

  it('移交停滞后仍按空闲超时中止，迟到的进度不会重新出现', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let reached: () => void = () => {};
    const stalled = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let late: (written: number) => void = () => {};
    try {
      const downloads = await start(
        stagedSource(async (part, stop, progress) => {
          await writeFile(part, FLAC.subarray(0, 4));
          late = progress;
          progress(4);
          reached();
          await new Promise<void>((resolve) =>
            stop.addEventListener('abort', () => resolve(), { once: true }),
          );
        }),
      );
      const result = expect(downloads.run(job, signal())).rejects.toMatchObject({
        code: 'timeout',
      });
      await stalled;
      await vi.advanceTimersByTimeAsync(45_000);
      await result;
      late(5);
      expect(downloads.progress(REF)).toBeNull();
      expect(await remainingFiles()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('超限时优先保留无损，继续超限时只尝试模块提供的更低档位', async () => {
    const lossless = await start(
      sizedSource((quality) => (quality === 'flac24bit' ? 'audio-too-large' : null)),
    );
    expect(await lossless.run(job, signal())).toMatchObject({ quality: 'flac' });
    const smaller = await start(
      sizedSource((quality) => (quality === '320k' ? null : 'audio-too-large')),
    );
    expect(await smaller.run(job, signal())).toMatchObject({ quality: '320k' });
  });

  it('没有更低档位或低档位也不兼容时保留超限原因', async () => {
    const limited = await start(
      sizedSource((quality) => (quality === 'flac' ? null : 'audio-too-large'), ['flac24bit']),
    );
    await expect(limited.run(job, signal())).rejects.toMatchObject({ code: 'audio-too-large' });
    const incompatible = await start(
      sizedSource((tier) => (tier === 'flac24bit' ? 'audio-too-large' : 'no-compatible-audio')),
    );
    await expect(incompatible.run(job, signal())).rejects.toMatchObject({
      code: 'audio-too-large',
    });
    expect(await remainingFiles()).toEqual([]);
  });

  it('升级时更高一档超限，保留原文件', async () => {
    const upgrade = await start(
      sizedSource((quality) => (quality === 'flac24bit' ? 'audio-too-large' : 'timeout')),
    );
    expect(await upgrade.run({ ...job, above: 'flac' }, signal())).toBe('not-better');
    expect(await remainingFiles()).toEqual([]);
  });

  it('中途取消时不继续换档', async () => {
    const stop = new AbortController();
    const cancelled = await start(
      sizedSource(() => {
        stop.abort();
        return 'audio-too-large';
      }),
    );
    await expect(cancelled.run(job, stop.signal)).rejects.toMatchObject({ code: 'cancelled' });
    expect(await remainingFiles()).toEqual([]);
  });

  it.each([
    'unsupported',
    'unplayable',
    'no-compatible-audio',
    'authentication',
    'license-refused',
    'membership-required',
    'rate-limited',
    'timeout',
  ])('遇到 %s 时保留失败原因，不用较低音质替代', async (code) => {
    const downloads = await start(sizedSource((tier) => (tier === 'flac24bit' ? code : null)));
    await expect(downloads.run(job, signal())).rejects.toMatchObject({ code });
    expect(await remainingFiles()).toEqual([]);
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
