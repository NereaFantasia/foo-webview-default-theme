import { createCipheriv } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAppleM4aHeader,
  decryptAppleFragment,
  findAlacRepairCandidates,
  parseAlacCookieInfo,
  readAppleInit,
  readAppleMoof,
} from '../appleMp4.ts';
import { openAppleStream, readAppleStreamPlan } from '../appleStream.ts';

const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'theme-apple-stream-'));
  directories.push(dir);
  return dir;
}

const u32 = (values: readonly number[]) => {
  const buf = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => buf.writeUInt32BE(v >>> 0, i * 4));
  return buf;
};

function box(type: string, ...parts: readonly Uint8Array[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'ascii');
  return Buffer.concat([head, body]);
}

function encryptFairPlaySample(plain: Uint8Array, key: Buffer, iv: Buffer): Buffer {
  const out = Buffer.from(plain);
  const aligned = out.length & ~15;
  if (aligned > 0) {
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    cipher.setAutoPadding(false);
    cipher.update(out.subarray(0, aligned)).copy(out, 0);
    cipher.final();
  }
  return out;
}

function buildInitSegment(timescale = 44100, defaultDuration = 1024): Buffer {
  const ftyp = box('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42isom', 'latin1'));
  const mvhd = box('mvhd', Buffer.alloc(100));
  mvhd.writeUInt32BE(timescale, 8 + 12);
  const tkhd = box('tkhd', Buffer.alloc(84));
  tkhd.writeUInt32BE(1, 8 + 12);
  const mdhd = box('mdhd', Buffer.alloc(24));
  mdhd.writeUInt32BE(timescale, 8 + 12);
  const hdlr = box('hdlr', Buffer.concat([Buffer.alloc(8), Buffer.from('soun'), Buffer.alloc(12)]));
  const smhd = box('smhd', Buffer.alloc(8));
  const dinf = box('dinf', box('dref', u32([0, 0])));
  const stsd = box('stsd', u32([0, 1]), box('mp4a', Buffer.alloc(28)));
  const stbl = box('stbl', stsd);
  const minf = box('minf', smhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', tkhd, mdia);
  const trex = box('trex', u32([0, 1, 1, defaultDuration, 0, 0]));
  const mvex = box('mvex', trex);
  const moov = box('moov', mvhd, trak, mvex);
  return Buffer.concat([ftyp, moov]);
}

function buildSegment(
  samples: readonly Buffer[],
  key: Buffer,
  iv: Buffer,
  extraMoofPadding = 0,
  sampleDescriptionIndex?: number,
  perRun = samples.length,
): Buffer {
  const encrypted = samples.map((sample) => encryptFairPlaySample(sample, key, iv));
  const payload = Buffer.concat(encrypted);
  const tfhd =
    sampleDescriptionIndex !== undefined
      ? box('tfhd', u32([0x020002, 1, sampleDescriptionIndex]))
      : box('tfhd', u32([0x020000, 1]));
  const runs: Buffer[][] = [];
  for (let i = 0; i < encrypted.length; i += perRun) runs.push(encrypted.slice(i, i + perRun));
  const truns = runs.map((run) =>
    box('trun', u32([0x201, run.length, 0, ...run.map((s) => s.length)])),
  );
  const free = extraMoofPadding > 0 ? box('free', Buffer.alloc(extraMoofPadding)) : Buffer.alloc(0);
  const traf = box('traf', tfhd, ...truns);
  const moof = box('moof', traf, free);
  // 各 trun 的 data_offset 首尾相接，第一个跳过 moof 与 mdat 的 8 字节头
  let trunAt = 8 + 8 + tfhd.length;
  let dataOffset = moof.length + 8;
  for (const [index, run] of runs.entries()) {
    moof.writeInt32BE(dataOffset, trunAt + 16);
    trunAt += truns[index]!.length;
    for (const sample of run) dataOffset += sample.length;
  }
  const mdat = box('mdat', payload);
  return Buffer.concat([moof, mdat]);
}

async function readAll(iter: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of iter) chunks.push(chunk);
  return Buffer.concat(chunks);
}

describe('Apple 流式重封装与按需分片解密', () => {
  const key = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
  const iv = Buffer.from('ffeeddccbbaa99887766554433221100', 'hex');

  function recording(count = 12) {
    const init = buildInitSegment(48000, 4096);
    const samples = Array.from({ length: count }, (_, i) => Buffer.alloc(32 * 1024, i + 1));
    const parts = samples.map((sample) => buildSegment([sample], key, iv));
    const remote = Buffer.concat([init, ...parts]);
    const stride = parts[0]!.length;
    const size = samples[0]!.length;
    const segments = parts.map((part, index) => ({
      offset: init.length + index * stride,
      length: part.length,
      duration: 2,
    }));
    const plan = readAppleStreamPlan({
      streamable: true,
      mediaUrl: 'https://aod-ssl.itunes.apple.com/local.mp4',
      init: init.toString('base64'),
      key: key.toString('base64'),
      iv: iv.toString('base64'),
      codec: 'alac',
      actualQuality: 'flac24bit',
      segments,
    });
    if (!plan) throw new Error('缺少流式计划');
    const audio = Buffer.concat(samples);
    const headers = (start: number, end: number) => ({
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${remote.length}` },
    });
    const open = async (
      serve: (start: number, end: number, signal: AbortSignal) => Response | undefined,
      signal: AbortSignal = new AbortController().signal,
    ) => {
      const request: typeof fetch = async (_url, options) => {
        const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(options?.headers).get('range') ?? '');
        if (!match || !options?.signal) throw new Error('缺少读取范围或取消信号');
        const start = Number(match[1]);
        const end = Number(match[2]);
        return (
          serve(start, end, options.signal) ??
          new Response(remote.subarray(start, end + 1), headers(start, end))
        );
      };
      const file = await openAppleStream(
        plan,
        join(tempDir(), 'audio'),
        signal,
        new AbortController().signal,
        request,
      );
      if (!file) throw new Error('未能按分片打开');
      return file;
    };
    return { audio, size, remote, segments, headers, open };
  }

  it('下载移交前补齐跳读留下的缺段，进度只报告连续写完的字节', async () => {
    const { open, audio } = recording();
    const file = await open(() => undefined);
    const stop = new AbortController();
    try {
      await readAll(file.read(file.size - 1, file.size - 1, stop.signal));
      const progress: number[] = [];
      await file.finishDownload(stop.signal, (written) => progress.push(written));
      const saved = readFileSync(file.path);
      expect(saved.length).toBe(file.size);
      expect(saved.subarray(-audio.length).equals(audio)).toBe(true);
      expect(progress[0]).toBeLessThan(file.size);
      expect(progress.at(-1)).toBe(file.size);
      expect(progress.every((n, i) => !i || n > progress[i - 1]!)).toBe(true);
    } finally {
      await file.close();
    }
    expect(existsSync(file.path)).toBe(false);
  });

  it('尾片索引只到响应头就停住时，备用请求拿到完整索引后仍能起播', async () => {
    const { open, segments, headers, audio } = recording();
    const stop = new AbortController();
    let held = false;
    const timer = setTimeout(() => stop.abort(), 3000);
    try {
      const file = await open((start, end, signal) => {
        if (held || start !== segments.at(-1)!.offset) return;
        held = true;
        return new Response(
          new ReadableStream({
            start(controller) {
              signal.addEventListener('abort', () => controller.error(new Error('已中止')), {
                once: true,
              });
            },
          }),
          headers(start, end),
        );
      }, stop.signal);
      try {
        const start = file.size - audio.length;
        const first = await readAll(file.read(start, start + 15, stop.signal));
        expect(first).toEqual(audio.subarray(0, 16));
      } finally {
        await file.close();
      }
    } finally {
      clearTimeout(timer);
      stop.abort();
    }
  });

  it('分片中断后从缺失的字节续传，已收到的前缀不重复下载', async () => {
    const { open, segments, remote, audio, headers } = recording();
    let cutoff = 0;
    const file = await open((start, end) => {
      if (start <= segments[0]!.offset || start >= segments[1]!.offset) return;
      if (!cutoff) cutoff = start + 1000;
      if (start < cutoff) return new Response(remote.subarray(start, cutoff), headers(start, end));
    });
    try {
      const start = file.size - audio.length;
      const result = await readAll(file.read(start, start + 4095, new AbortController().signal));
      expect(result.equals(audio.subarray(0, 4096))).toBe(true);
    } finally {
      await file.close();
    }
  });

  it('首片已收到响应头但没有数据时，备用连接可以接替并完成读取', async () => {
    const { open, segments, audio, headers } = recording();
    let stalled = false;
    const file = await open((start, end, signal) => {
      if (stalled || start <= segments[0]!.offset || start >= segments[1]!.offset) return;
      stalled = true;
      return new Response(
        new ReadableStream({
          start(controller) {
            signal.addEventListener('abort', () => controller.error(new Error('已中止')), {
              once: true,
            });
          },
        }),
        headers(start, end),
      );
    });
    try {
      const from = file.size - audio.length;
      const bytes = await readAll(file.read(from, from + 511, AbortSignal.timeout(4000)));
      expect(bytes.equals(audio.subarray(0, 512))).toBe(true);
    } finally {
      await file.close();
    }
  });

  it('合并响应的后半段还在传输时，已读完的前几片可以播放', async () => {
    const { open, size, remote, audio, headers } = recording();
    const release: (() => void)[] = [];
    const file = await open((start, end) => {
      if (end - start + 1 <= size) return;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(remote.subarray(start, start + size));
            release.push(() => {
              controller.enqueue(remote.subarray(start + size, end + 1));
              controller.close();
            });
          },
        }),
        headers(start, end),
      );
    });
    const reading = file.read(file.size - audio.length, file.size - 1, AbortSignal.timeout(1500));
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for await (const chunk of reading) {
        chunks.push(chunk);
        bytes += chunk.length;
        if (bytes >= 4 * size) break;
      }
      expect(
        Buffer.concat(chunks)
          .subarray(0, 4 * size)
          .equals(audio.subarray(0, 4 * size)),
      ).toBe(true);
    } finally {
      for (const finish of release) finish();
      await file.close();
    }
  });

  it('合并读取提前中断时，读者能拿到已完成的片并单独补齐其余片', async () => {
    const { open, size, remote, audio, headers } = recording();
    const file = await open((start, end) => {
      if (end - start + 1 <= size) return;
      return new Response(remote.subarray(start, start + size + 10), headers(start, end));
    });
    try {
      const from = file.size - audio.length;
      const received = await readAll(file.read(from, file.size - 1, new AbortController().signal));
      expect(received.equals(audio)).toBe(true);
    } finally {
      await file.close();
    }
  });

  it('上游反复截断合并范围时改为单片传输，不反复触发上游限流', async () => {
    const { open, size, audio, remote, headers } = recording(24);
    let rejects = 0;
    const file = await open((start, end) => {
      if (end - start + 1 <= size) return;
      if (++rejects > 2) return new Response(null, { status: 429 });
      return new Response(remote.subarray(start, start + 50), headers(start, end));
    });
    try {
      const start = file.size - audio.length;
      const received = await readAll(file.read(start, file.size - 1, new AbortController().signal));
      expect(received.equals(audio)).toBe(true);
    } finally {
      await file.close();
    }
  });

  it('首片从不同起点续传都立即中断时，仍可按原范围重新取得完整首片', async () => {
    const { open, segments, remote, headers, size, audio } = recording();
    const interrupted = new Set<number>();
    const file = await open((start, end) => {
      if (start <= segments[0]!.offset || start >= segments[1]!.offset || interrupted.has(start))
        return;
      interrupted.add(start);
      return new Response(remote.subarray(start, start + 64), headers(start, end));
    });
    try {
      const start = file.size - audio.length;
      const received = await readAll(
        file.read(start, start + size - 1, new AbortController().signal),
      );
      expect(received.equals(audio.subarray(0, size))).toBe(true);
    } finally {
      await file.close();
    }
  });

  it('只探测文件头和首个样本时传输量限于索引和首片', async () => {
    const { open, size, audio } = recording();
    let bytes = 0;
    const file = await open((start, end) => {
      bytes += end - start + 1;
      return undefined;
    });
    try {
      const end = file.size - audio.length;
      const prefix = await readAll(file.read(0, end, new AbortController().signal));
      expect(prefix.length).toBe(end + 1);
      expect(prefix.at(-1)).toBe(audio[0]);
    } finally {
      await file.close();
    }
    expect(bytes).toBeLessThan(3 * size);
  });

  it('上游忽略范围时，在同一次打开中共享小文件，跳读不再拉取整份响应', async () => {
    const { open, remote, audio } = recording();
    let offline = false;
    const file = await open(() =>
      offline ? new Response(null, { status: 403 }) : new Response(remote),
    );
    try {
      offline = true;
      const tail = await readAll(
        file.read(file.size - 250, file.size - 1, new AbortController().signal),
      );
      expect(tail).toEqual(audio.subarray(-250));
    } finally {
      await file.close();
    }
  });

  it('索引明确被拒时，立即中止其他还在等待的索引', async () => {
    const { open, segments } = recording();
    const stop = new AbortController();
    const timeout = setTimeout(() => stop.abort(), 1500);
    try {
      const opening = open((start, _end, signal) => {
        if (start === segments[1]!.offset) return new Response(null, { status: 403 });
        if (start !== segments[2]!.offset) return;
        return new Response(
          new ReadableStream({
            start(controller) {
              signal.addEventListener('abort', () => controller.error(new Error('已中止')), {
                once: true,
              });
            },
          }),
          { status: 206 },
        );
      }, stop.signal);
      await expect(opening).rejects.toMatchObject({ code: 'upstream-unavailable' });
      expect(stop.signal.aborted).toBe(false);
    } finally {
      clearTimeout(timeout);
      stop.abort();
    }
  });

  it('读取器暂停在已交出的数据块时，关闭文件不必等待下一次读取', async () => {
    const { open, audio, size } = recording();
    const file = await open(() => undefined);
    const from = file.size - audio.length + size;
    const reading = file.read(from, from + size - 1, new AbortController().signal);
    const iter = reading[Symbol.asyncIterator]();
    expect((await iter.next()).done).toBe(false);
    const closing = file.close();
    try {
      await vi.waitFor(() => expect(existsSync(file.path)).toBe(false));
    } finally {
      await iter.return?.();
      await closing;
    }
  });

  it('索引范围错误时拒绝等长的错位数据', async () => {
    const { open, remote, headers } = recording();
    const opening = open(
      (start, end) => new Response(remote.subarray(start, end + 1), headers(start + 1, end + 1)),
    );
    const file = await opening.catch(() => null);
    await file?.close();
    await expect(opening).rejects.toMatchObject({ code: 'invalid-upstream' });
  });

  it('预打开的首片暂时读不到，网络恢复后能直接从头播放', async () => {
    let offline = true;
    const { open, segments, audio } = recording();
    const file = await open((start) => {
      if (offline && start > segments[0]!.offset && start < segments[1]!.offset)
        return new Response(null, { status: 503 });
    });
    const signal = new AbortController().signal;
    try {
      const start = file.size - audio.length;
      await expect(readAll(file.read(start, start + 1, signal))).rejects.toMatchObject({
        code: 'upstream-unavailable',
      });
      offline = false;
      const received = await readAll(file.read(0, file.size - 1, signal));
      expect(received.subarray(start).equals(audio)).toBe(true);
    } finally {
      await file.close();
    }
  });

  it.each(['缺少范围', '总长改变', '实体标识改变'])(
    '续传时%s，禁止拼接不确定的字节',
    async (fault) => {
      const { open, remote, segments, headers, audio } = recording();
      let interrupted = false;
      const file = await open((start, end) => {
        if (start <= segments[0]!.offset || start >= segments[1]!.offset) return;
        const info = new Headers(headers(start, end).headers);
        info.set('etag', '"one"');
        if (!interrupted) {
          interrupted = true;
          return new Response(remote.subarray(start, start + 100), { status: 206, headers: info });
        }
        if (fault === '缺少范围') info.delete('content-range');
        if (fault === '总长改变')
          info.set('content-range', `bytes ${start}-${end}/${remote.length + 7}`);
        if (fault === '实体标识改变') info.set('etag', '"two"');
        return new Response(remote.subarray(start, end + 1), { status: 206, headers: info });
      });
      try {
        const start = file.size - audio.length;
        await expect(
          readAll(file.read(start, start + 256, new AbortController().signal)),
        ).rejects.toMatchObject({ code: 'invalid-upstream' });
      } finally {
        await file.close();
      }
    },
  );

  it('主请求全部停滞时，八条连接的代理仍有补读名额', async () => {
    const { open, audio, headers } = recording(8);
    const pending = new Set<number>();
    const timeout = AbortSignal.timeout(4500);
    const file = await open((start, end, signal) => {
      if (pending.size >= 8) return new Response(null, { status: 429 });
      if (pending.has(start)) return;
      pending.add(start);
      return new Response(
        new ReadableStream({
          start(controller) {
            signal.addEventListener(
              'abort',
              () => {
                pending.delete(start);
                controller.error(signal.reason);
              },
              { once: true },
            );
          },
        }),
        headers(start, end),
      );
    }, timeout);
    try {
      const from = file.size - audio.length;
      const bytes = await readAll(file.read(from, from + 31, timeout));
      expect(bytes).toEqual(audio.subarray(0, 32));
    } finally {
      await file.close();
    }
  });

  it('最后一个读者取消后释放旧曲目的网络请求，其他读者仍在时保持传输', async () => {
    const { open, segments, audio, size, headers } = recording();
    let active = 0;
    const file = await open((start, end, signal) => {
      if (start <= segments[1]!.offset || start >= segments[2]!.offset) return;
      active += 1;
      return new Response(
        new ReadableStream({
          start(controller) {
            signal.addEventListener(
              'abort',
              () => {
                active -= 1;
                controller.error(signal.reason);
              },
              { once: true },
            );
          },
        }),
        headers(start, end),
      );
    });
    const from = file.size - audio.length + size;
    const a = new AbortController();
    const b = new AbortController();
    try {
      const first = readAll(file.read(from, from + 100, a.signal));
      const second = readAll(file.read(from, from + 100, b.signal));
      await vi.waitFor(() => expect(active).toBeGreaterThan(0));
      a.abort();
      await expect(first).rejects.toMatchObject({ code: 'cancelled' });
      expect(active).toBeGreaterThan(0);
      b.abort();
      await expect(second).rejects.toMatchObject({ code: 'cancelled' });
      await vi.waitFor(() => expect(active).toBe(0));
    } finally {
      await file.close();
    }
  });

  it('索引收到 429 时报告限流，不把限流误报成网络失败', async () => {
    const { open } = recording();
    await expect(
      open(() => new Response(null, { status: 429, headers: { 'retry-after': '5' } })),
    ).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('按样本 16 字节对齐块原地解密，不足一块的尾部保持明文', () => {
    const plainA = Buffer.from('abcdefghijklmnopqrstuvwxyz0123456789'); // 36 字节（32 加密 + 4 尾巴）
    const plainB = Buffer.from('short12345'); // 10 字节（全明文）
    const combined = Buffer.concat([
      encryptFairPlaySample(plainA, key, iv),
      encryptFairPlaySample(plainB, key, iv),
    ]);
    expect(combined.subarray(0, 32).equals(plainA.subarray(0, 32))).toBe(false);
    expect(combined.subarray(32, 36).equals(plainA.subarray(32, 36))).toBe(true);
    decryptAppleFragment(combined, [plainA.length, plainB.length], key, iv);
    expect(combined.equals(Buffer.concat([plainA, plainB]))).toBe(true);
  });

  it('构建普通 faststart M4A，首片即播、拖动优先按需解密指定分片，关闭后清理磁盘文件', async () => {
    const init = buildInitSegment();
    const samples0 = [Buffer.alloc(48, 0x11), Buffer.alloc(37, 0x22)];
    const samples1 = [Buffer.alloc(64, 0x33), Buffer.alloc(21, 0x44)];
    const samples2 = [Buffer.alloc(80, 0x55), Buffer.alloc(19, 0x66)];
    const seg0 = buildSegment(samples0, key, iv);
    // 第 2 片的 moof 大于 4096 字节，验证二次探测补读
    const seg1 = buildSegment(samples1, key, iv, 4200);
    const seg2 = buildSegment(samples2, key, iv);
    const remoteFile = Buffer.concat([init, seg0, seg1, seg2]);
    const offsets = [
      init.length,
      init.length + seg0.length,
      init.length + seg0.length + seg1.length,
    ] as const;

    const requestedRanges: string[] = [];
    const fakeFetch: typeof fetch = async (_input, initReq) => {
      const range = new Headers(initReq?.headers).get('range') ?? '';
      requestedRanges.push(range);
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!match) return new Response(null, { status: 400 });
      const start = Number(match[1]);
      const end = Number(match[2]);
      const slice = remoteFile.subarray(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${remoteFile.length}` },
      });
    };

    const plan = readAppleStreamPlan({
      streamable: true,
      mediaUrl: 'https://aod-ssl.itunes.apple.com/track.mp4',
      init: init.toString('base64'),
      key: key.toString('base64'),
      iv: iv.toString('base64'),
      duration: 6,
      segments: [
        { offset: offsets[0], length: seg0.length, duration: 2 },
        { offset: offsets[1], length: seg1.length, duration: 2 },
        { offset: offsets[2], length: seg2.length, duration: 2 },
      ],
    });
    expect(plan).not.toBeNull();

    const parsedInit = readAppleInit(init);
    const f0 = readAppleMoof(parsedInit, seg0, { offset: offsets[0], length: seg0.length });
    const f1 = readAppleMoof(parsedInit, seg1, { offset: offsets[1], length: seg1.length });
    const f2 = readAppleMoof(parsedInit, seg2, { offset: offsets[2], length: seg2.length });
    if (typeof f0 === 'number' || typeof f1 === 'number' || typeof f2 === 'number')
      throw new Error('expected parsed fragments');
    const expectedLayout = buildAppleM4aHeader(parsedInit, [f0, f1, f2]);
    const expectedFull = Buffer.concat([
      expectedLayout.header,
      ...samples0,
      ...samples1,
      ...samples2,
    ]);

    const lifetime = new AbortController();
    const audioRoot = join(tempDir(), 'audio');
    const streamed = await openAppleStream(
      plan!,
      audioRoot,
      new AbortController().signal,
      lifetime.signal,
      fakeFetch,
    );
    expect(streamed).not.toBeNull();
    expect(streamed!.size).toBe(expectedFull.length);
    expect(existsSync(streamed!.path)).toBe(true);

    // 跳读最后一片（模拟拖动到歌曲末尾）
    const tailStart = expectedLayout.outOffsets[2]!;
    const tail = await readAll(
      streamed!.read(tailStart, expectedFull.length - 1, new AbortController().signal),
    );
    expect(tail.equals(Buffer.concat(samples2))).toBe(true);

    // 读取完整文件，与理论普通 faststart M4A 逐字节一致
    const whole = await readAll(
      streamed!.read(0, expectedFull.length - 1, new AbortController().signal),
    );
    expect(whole.equals(expectedFull)).toBe(true);
    // 验证第 1 片的超大 moof 触发了二次探测
    expect(requestedRanges.some((r) => r.startsWith(`bytes=${offsets[1]}-`))).toBe(true);

    await streamed!.close();
    await vi.waitFor(() => expect(existsSync(streamed!.path)).toBe(false));
  });

  it('一片里分成多个 trun 的曲目按分片打开，载荷不相接时回退整轨', async () => {
    const init = buildInitSegment(48000, 4096);
    const samples = Array.from({ length: 5 }, (_, i) => Buffer.alloc(1000 + i, i + 1));
    const segment = buildSegment(samples, key, iv, 0, undefined, 2);
    const remote = Buffer.concat([init, segment]);
    const plan = readAppleStreamPlan({
      streamable: true,
      mediaUrl: 'https://aod-ssl.itunes.apple.com/track.mp4',
      init: init.toString('base64'),
      key: key.toString('base64'),
      iv: iv.toString('base64'),
      codec: 'alac',
      segments: [{ offset: init.length, length: segment.length, duration: 2 }],
    });
    const request: typeof fetch = async (_url, options) => {
      const range = new Headers(options?.headers).get('range') ?? '';
      const [start = 0, end = 0] = range.slice('bytes='.length).split('-').map(Number);
      return new Response(remote.subarray(start, end + 1), {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${remote.length}` },
      });
    };
    const signal = new AbortController().signal;
    const streamed = await openAppleStream(
      plan!,
      join(tempDir(), 'audio'),
      signal,
      signal,
      request,
    );
    if (!streamed) throw new Error('未能按分片打开');
    try {
      const audio = Buffer.concat(samples);
      const read = streamed.read(streamed.size - audio.length, streamed.size - 1, signal);
      expect((await readAll(read)).equals(audio)).toBe(true);
    } finally {
      await streamed.close();
    }

    const gap = Buffer.from(segment);
    const second = gap.indexOf('trun', gap.indexOf('trun') + 4) - 4;
    gap.writeInt32BE(gap.readInt32BE(second + 16) + 16, second + 16);
    expect(() =>
      readAppleMoof(readAppleInit(init), gap, { offset: init.length, length: gap.length }),
    ).toThrow('non-contiguous trun payload');
  });

  it('拒绝非白名单域名的流式地址', () => {
    expect(() =>
      readAppleStreamPlan({
        streamable: true,
        mediaUrl: 'https://evil.example/track.mp4',
        init: Buffer.alloc(32).toString('base64'),
        key: key.toString('base64'),
        iv: iv.toString('base64'),
        duration: 10,
        segments: [{ offset: 0, length: 100, duration: 10 }],
      }),
    ).toThrow();
  });

  it('媒体 CDN 返回 403 时直接报上游不可用且不重试，不误判为登录失效', async () => {
    const init = buildInitSegment();
    const plan = readAppleStreamPlan({
      streamable: true,
      mediaUrl: 'https://aod-ssl.itunes.apple.com/track.mp4',
      init: init.toString('base64'),
      key: key.toString('base64'),
      iv: iv.toString('base64'),
      duration: 6,
      segments: [{ offset: init.length, length: 512, duration: 6 }],
    });
    let attempts = 0;
    const forbiddenFetch: typeof fetch = async () => {
      attempts += 1;
      return new Response(null, { status: 403 });
    };
    await expect(
      openAppleStream(
        plan!,
        join(tempDir(), 'audio'),
        new AbortController().signal,
        new AbortController().signal,
        forbiddenFetch,
      ),
    ).rejects.toMatchObject({ code: 'upstream-unavailable' });
    expect(attempts).toBe(1);
  });

  it('支持 ALAC 多密钥分片、co64 偏移头与按需逃逸帧修复', async () => {
    const key2 = Buffer.from('11223344556677889900aabbccddeeff', 'hex');
    const iv2 = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
    const cookie = Buffer.alloc(24);
    cookie.writeUInt32BE(4096, 0);
    cookie.writeUInt8(24, 5);
    cookie.writeUInt8(2, 9);
    cookie.writeUInt32BE(96000, 20);
    const cookieInfo = parseAlacCookieInfo(cookie);
    expect(cookieInfo).toEqual({
      maxSamplesPerFrame: 4096,
      sampleSize: 24,
      channels: 2,
      rawPcmBytes: 24576,
    });

    // 正常压缩帧（tag=1 CPE, escape=0）、未压缩逃逸帧（escape=1）与多声道非 CPE 起始包
    const normalA = Buffer.alloc(48, 0x20);
    normalA[0] = 0x20;
    normalA[2] = 0x00;
    const escapeFrame = Buffer.alloc(67, 0x30);
    escapeFrame[0] = 0x20;
    escapeFrame[2] = 0x02;
    const fixedEscape = Buffer.from(escapeFrame);
    fixedEscape[fixedEscape.length - 1] = 0x77;
    const normalB = Buffer.alloc(52, 0x40);
    normalB[0] = 0x20;
    normalB[2] = 0x00;
    const sceFrame = Buffer.alloc(40, 0x00);
    const oversizeFrame = Buffer.alloc(24577, 0x20);
    oversizeFrame[0] = 0x20;
    oversizeFrame[2] = 0x00;

    expect(
      findAlacRepairCandidates(Buffer.concat([normalA, normalB]), [48, 52], cookieInfo),
    ).toEqual([]);
    expect(
      findAlacRepairCandidates(
        Buffer.concat([normalA, escapeFrame, normalB]),
        [48, 67, 52],
        cookieInfo,
      ),
    ).toEqual([1]);
    expect(
      findAlacRepairCandidates(
        Buffer.concat([normalA, sceFrame, oversizeFrame]),
        [48, 40, 24577],
        cookieInfo,
      ),
    ).toEqual([1, 2]);
    // 单声道正常压缩帧（tag=0 SCE, escape=0）不应误报
    expect(
      findAlacRepairCandidates(sceFrame, [40], {
        maxSamplesPerFrame: 4096,
        sampleSize: 16,
        channels: 1,
        rawPcmBytes: 8192,
      }),
    ).toEqual([]);

    const init = buildInitSegment(96000, 4096);
    const seg0 = buildSegment([normalA], key, iv, 0, 1);
    const seg1 = buildSegment([escapeFrame, normalB], key2, iv2, 0, 2);
    const remoteFile = Buffer.concat([init, seg0, seg1]);
    const off0 = init.length;
    const off1 = init.length + seg0.length;

    const fakeFetch: typeof fetch = async (_input, initReq) => {
      const range = new Headers(initReq?.headers).get('range') ?? '';
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!match) return new Response(null, { status: 400 });
      const start = Number(match[1]);
      const end = Number(match[2]);
      return new Response(remoteFile.subarray(start, end + 1), {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${remoteFile.length}` },
      });
    };

    // useSampleDescIndex=true 时优先按 tfhd.sample_description_index 选密钥（即使 segment.keyIndex 相同）
    const plan = readAppleStreamPlan({
      streamable: true,
      mediaUrl: 'https://mvod.itunes.apple.com/hires.mp4',
      init: init.toString('base64'),
      keys: [
        { key: key.toString('base64'), iv: iv.toString('base64') },
        { key: key2.toString('base64'), iv: iv2.toString('base64') },
      ],
      defaultKeyIndex: 0,
      useSampleDescIndex: true,
      codec: 'alac',
      actualQuality: 'flac24bit',
      alacCookie: cookie.toString('base64'),
      duration: 4,
      segments: [
        { offset: off0, length: seg0.length, duration: 2, keyIndex: 1 },
        { offset: off1, length: seg1.length, duration: 2, keyIndex: 0 },
      ],
    });
    expect(plan?.codec).toBe('alac');
    expect(plan?.actualQuality).toBe('flac24bit');
    expect(plan?.useSampleDescIndex).toBe(true);

    const repairCalls: number[] = [];
    const lifetime = new AbortController();
    const streamed = await openAppleStream(
      plan!,
      join(tempDir(), 'audio'),
      new AbortController().signal,
      lifetime.signal,
      fakeFetch,
      async (gotCookie, items) => {
        expect(gotCookie).toBe(cookie.toString('base64'));
        repairCalls.push(items.length);
        // 逃逸帧携带下一帧上下文用于双侧预测修复
        expect(items[0]?.next?.length).toBe(normalB.length);
        return [fixedEscape];
      },
    );
    expect(streamed?.actualQuality).toBe('flac24bit');

    const whole = await readAll(
      streamed!.read(0, streamed!.size - 1, new AbortController().signal),
    );
    expect(whole.includes(Buffer.from('co64'))).toBe(true);
    expect(whole.includes(Buffer.from('stco'))).toBe(false);
    // 只有包含逃逸帧的第 1 片触发了一次修复调用，纯正常帧的第 0 片零调用
    expect(repairCalls).toEqual([1]);

    const parsedInit = readAppleInit(init);
    const f0 = readAppleMoof(parsedInit, seg0, { offset: off0, length: seg0.length });
    const f1 = readAppleMoof(parsedInit, seg1, { offset: off1, length: seg1.length });
    if (typeof f0 === 'number' || typeof f1 === 'number') throw new Error('expected fragments');
    const expected = buildAppleM4aHeader(parsedInit, [f0, f1], { forceCo64: true });
    expect(whole.equals(Buffer.concat([expected.header, normalA, fixedEscape, normalB]))).toBe(
      true,
    );
    await streamed!.close();
  });

  it('单 stsd 多密钥流按播放列表 keyIndex 选密钥，不被恒为 1 的 sampleDescriptionIndex 覆盖', async () => {
    const key2 = Buffer.from('11223344556677889900aabbccddeeff', 'hex');
    const iv2 = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
    const sample0 = Buffer.alloc(48, 0x11);
    const sample1 = Buffer.alloc(48, 0x22);
    const init = buildInitSegment();
    // 单 stsd 下两片的 tfhd 都声明 sample_description_index = 1
    const seg0 = buildSegment([sample0], key, iv, 0, 1);
    const seg1 = buildSegment([sample1], key2, iv2, 0, 1);
    const remoteFile = Buffer.concat([init, seg0, seg1]);
    const off0 = init.length;
    const off1 = init.length + seg0.length;

    const fakeFetch: typeof fetch = async (_input, initReq) => {
      const range = new Headers(initReq?.headers).get('range') ?? '';
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!match) return new Response(null, { status: 400 });
      const start = Number(match[1]);
      const end = Number(match[2]);
      return new Response(remoteFile.subarray(start, end + 1), {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${remoteFile.length}` },
      });
    };

    const plan = readAppleStreamPlan({
      streamable: true,
      mediaUrl: 'https://audio-ssl.itunes.apple.com/single-stsd.mp4',
      init: init.toString('base64'),
      keys: [
        { key: key.toString('base64'), iv: iv.toString('base64') },
        { key: key2.toString('base64'), iv: iv2.toString('base64') },
      ],
      defaultKeyIndex: 0,
      useSampleDescIndex: false,
      codec: 'mp4a',
      duration: 4,
      segments: [
        { offset: off0, length: seg0.length, duration: 2, keyIndex: 0 },
        { offset: off1, length: seg1.length, duration: 2, keyIndex: 1 },
      ],
    });
    const lifetime = new AbortController();
    const streamed = await openAppleStream(
      plan!,
      join(tempDir(), 'audio'),
      new AbortController().signal,
      lifetime.signal,
      fakeFetch,
    );
    const parsedInit = readAppleInit(init);
    const f0 = readAppleMoof(parsedInit, seg0, { offset: off0, length: seg0.length });
    const f1 = readAppleMoof(parsedInit, seg1, { offset: off1, length: seg1.length });
    if (typeof f0 === 'number' || typeof f1 === 'number') throw new Error('expected fragments');
    const expected = buildAppleM4aHeader(parsedInit, [f0, f1]);
    const whole = await readAll(
      streamed!.read(0, streamed!.size - 1, new AbortController().signal),
    );
    expect(whole.equals(Buffer.concat([expected.header, sample0, sample1]))).toBe(true);
    await streamed!.close();
  });

  it('ALAC 打开阶段仅等待 moof 探测，第 0 片载荷在途时即可立即读出 M4A 头部', async () => {
    const sample0 = Buffer.alloc(8192, 0x20);
    sample0[0] = 0x20;
    sample0[2] = 0x00;
    const sample1 = Buffer.alloc(64, 0x30);
    sample1[0] = 0x20;
    sample1[2] = 0x00;
    const init = buildInitSegment(48000, 4096);
    const seg0 = buildSegment([sample0], key, iv, 0, 1);
    const seg1 = buildSegment([sample1], key, iv, 0, 1);
    const remoteFile = Buffer.concat([init, seg0, seg1]);
    const off0 = init.length;
    const off1 = init.length + seg0.length;

    const parsedInit = readAppleInit(init);
    const f0 = readAppleMoof(parsedInit, seg0, { offset: off0, length: seg0.length });
    const f1 = readAppleMoof(parsedInit, seg1, { offset: off1, length: seg1.length });
    if (typeof f0 === 'number' || typeof f1 === 'number') throw new Error('expected fragments');
    const expected = buildAppleM4aHeader(parsedInit, [f0, f1], { forceCo64: true });

    let releaseFirstPayload!: () => void;
    const payloadBlocked = new Promise<void>((resolve) => {
      releaseFirstPayload = resolve;
    });
    const fakeFetch: typeof fetch = async (_input, initReq) => {
      const range = new Headers(initReq?.headers).get('range') ?? '';
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!match) return new Response(null, { status: 400 });
      const start = Number(match[1]);
      const end = Number(match[2]);
      if (start > off0 && start < off1) await payloadBlocked;
      return new Response(remoteFile.subarray(start, end + 1), {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${remoteFile.length}` },
      });
    };

    const plan = readAppleStreamPlan({
      streamable: true,
      mediaUrl: 'https://aod-ssl.itunes.apple.com/alac-fast-open.mp4',
      init: init.toString('base64'),
      key: key.toString('base64'),
      iv: iv.toString('base64'),
      codec: 'alac',
      actualQuality: 'flac',
      duration: 4,
      segments: [
        { offset: off0, length: seg0.length, duration: 2 },
        { offset: off1, length: seg1.length, duration: 2 },
      ],
    });
    const lifetime = new AbortController();
    const streamed = await openAppleStream(
      plan!,
      join(tempDir(), 'audio'),
      new AbortController().signal,
      lifetime.signal,
      fakeFetch,
    );
    expect(streamed).not.toBeNull();
    // 第 0 片载荷尚未放行，但头部已可直接读取
    const headerOnly = await readAll(
      streamed!.read(0, expected.header.length - 1, new AbortController().signal),
    );
    expect(headerOnly.equals(Buffer.from(expected.header))).toBe(true);

    releaseFirstPayload();
    const whole = await readAll(
      streamed!.read(0, streamed!.size - 1, new AbortController().signal),
    );
    expect(whole.equals(Buffer.concat([expected.header, sample0, sample1]))).toBe(true);
    await streamed!.close();
  });
});
