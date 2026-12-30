import { createCipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import {
  box,
  buildSyntheticVideoInit,
  fullBox,
  readVideoSegment,
  u32,
} from '../../../tests/fixtures/mp4Boxes.ts';
import type { AppleAccount } from '../appleAccount.ts';
import type { AppleHost } from '../appleHost.ts';
import { createAppleVideo } from '../appleVideo.ts';
import {
  appleVideoKeyframes,
  decryptAppleVideoFragment,
  readAppleVideoInit,
  readAppleVideoMoof,
} from '../appleVideoMp4.ts';
import { openAppleVideoStream, readAppleVideoStreamPlan } from '../appleVideoStream.ts';

const signal = new AbortController().signal;
const DIRECTORIES: string[] = [];
const VIDEOS: ReturnType<typeof createAppleVideo>[] = [];

afterEach(async () => {
  for (const video of VIDEOS.splice(0)) await video.dispose();
  for (const dir of DIRECTORIES.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'apple-video-'));
  DIRECTORIES.push(dir);
  return dir;
}

function encryptCbcsRegion(
  plain: Uint8Array,
  key: Uint8Array,
  iv: Uint8Array,
  cryptBlocks: number,
  skipBlocks: number,
): Uint8Array {
  const out = Uint8Array.from(plain);
  if (out.byteLength < 16) return out;
  if (cryptBlocks === 0 || skipBlocks === 0) {
    const aligned = out.byteLength & ~15;
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    cipher.setAutoPadding(false);
    out.set(cipher.update(out.subarray(0, aligned)), 0);
    return out;
  }
  const cryptBytes = cryptBlocks * 16;
  const patternBytes = (cryptBlocks + skipBlocks) * 16;
  let chainIV = Uint8Array.from(iv);
  for (let idx = 0; idx < out.byteLength; idx += patternBytes) {
    const aligned = Math.min(cryptBytes, out.byteLength - idx) & ~15;
    if (aligned === 0) break;
    const cipher = createCipheriv('aes-128-cbc', key, chainIV);
    cipher.setAutoPadding(false);
    const enc = cipher.update(out.subarray(idx, idx + aligned));
    out.set(enc, idx);
    chainIV = Uint8Array.from(enc.subarray(aligned - 16, aligned));
  }
  return out;
}

function encryptSampleWithSubsamples(
  plain: Uint8Array,
  subs: readonly [number, number][],
  key: Uint8Array,
  iv: Uint8Array,
  cryptBlocks: number,
  skipBlocks: number,
): Uint8Array {
  const out = Uint8Array.from(plain);
  let cursor = 0;
  for (const [clearLen, protLen] of subs) {
    cursor += clearLen;
    if (protLen > 0) {
      const enc = encryptCbcsRegion(
        out.subarray(cursor, cursor + protLen),
        key,
        iv,
        cryptBlocks,
        skipBlocks,
      );
      out.set(enc, cursor);
    }
    cursor += protLen;
  }
  return out;
}

interface SyntheticSample {
  readonly plain: Uint8Array;
  readonly duration: number;
  readonly cts: number;
  readonly sync: boolean;
  readonly subsamples?: readonly [number, number][];
}

function buildEncryptedVideoSegment(
  samples: readonly SyntheticSample[],
  key: Uint8Array | null,
  iv: Uint8Array | null,
  options: {
    readonly cryptBlocks?: number;
    readonly skipBlocks?: number;
    readonly leadingStyp?: boolean;
    readonly piffSenc?: boolean;
    readonly sampleDescIndex?: number;
  } = {},
): Uint8Array {
  const cryptBlocks = options.cryptBlocks ?? 1;
  const skipBlocks = options.skipBlocks ?? 9;
  const encryptedSamples = samples.map((s) => {
    if (!key || !iv) return s.plain.slice();
    if (s.subsamples && s.subsamples.length > 0) {
      return encryptSampleWithSubsamples(s.plain, s.subsamples, key, iv, cryptBlocks, skipBlocks);
    }
    return encryptCbcsRegion(s.plain, key, iv, cryptBlocks, skipBlocks);
  });
  const mdatPayload = Buffer.concat(encryptedSamples);

  const tfhdFlags = 0x020000 | (options.sampleDescIndex ? 0x2 : 0);
  const tfhdFields = options.sampleDescIndex ? [1, options.sampleDescIndex] : [1];
  const tfhd = fullBox('tfhd', 0, tfhdFlags, u32(tfhdFields));

  const hasSubSamples = samples.some((s) => s.subsamples && s.subsamples.length > 0);
  let sencBox: Uint8Array | null = null;
  if (key && iv && hasSubSamples) {
    const chunks: Uint8Array[] = [u32([samples.length])];
    for (const s of samples) {
      const subs = s.subsamples ?? [];
      const buf = new Uint8Array(2 + subs.length * 6);
      const view = new DataView(buf.buffer);
      view.setUint16(0, subs.length);
      subs.forEach(([clearLen, protLen], idx) => {
        view.setUint16(2 + idx * 6, clearLen);
        view.setUint32(4 + idx * 6, protLen);
      });
      chunks.push(buf);
    }
    if (options.piffSenc) {
      const uuid = Uint8Array.from([
        0xa2, 0x39, 0x4f, 0x52, 0x5a, 0x9b, 0x4f, 0x14, 0xa2, 0x44, 0x6c, 0x42, 0x7c, 0x64, 0x8d,
        0xf4,
      ]);
      sencBox = box('uuid', uuid, u32([0x00000002]), ...chunks);
    } else {
      sencBox = fullBox('senc', 0, 0x2, ...chunks);
    }
  }

  // trun v1: data_offset(0x1) | duration(0x100) | size(0x200) | flags(0x400) | signed cts(0x800)
  const trunFlags = 0x1 | 0x100 | 0x200 | 0x400 | 0x800;
  const sampleTable = new Uint8Array(samples.length * 16);
  const stView = new DataView(sampleTable.buffer);
  samples.forEach((s, i) => {
    stView.setUint32(i * 16, s.duration);
    stView.setUint32(i * 16 + 4, encryptedSamples[i]!.length);
    stView.setUint32(i * 16 + 8, s.sync ? 0x02000000 : 0x01010000);
    stView.setInt32(i * 16 + 12, s.cts);
  });
  const makeTrun = (dataOffset: number) =>
    fullBox('trun', 1, trunFlags, u32([samples.length, dataOffset]), sampleTable);

  const mfhd = fullBox('mfhd', 0, 0, u32([1]));
  const trafParts0 = [tfhd, makeTrun(0), ...(sencBox ? [sencBox] : [])];
  const moofSize = box('moof', mfhd, box('traf', ...trafParts0)).length;
  const moof = box(
    'moof',
    mfhd,
    box('traf', tfhd, makeTrun(moofSize + 8), ...(sencBox ? [sencBox] : [])),
  );
  const mdat = box('mdat', mdatPayload);
  const styp = options.leadingStyp ? box('styp', u32([0x6d736468, 0, 0x6d736468])) : null;
  return styp ? Buffer.concat([styp, moof, mdat]) : Buffer.concat([moof, mdat]);
}

async function readAll(
  stream: { read(start: number, end: number, signal: AbortSignal): AsyncIterable<Uint8Array> },
  start: number,
  end: number,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream.read(start, end, signal)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

describe('Apple MV 视频 MP4 重封装与 CBCS 1:9 解密', () => {
  it('按 senc 子样本表与 CBCS 1:9 模式逐字节还原视频帧（含标准 senc 与 PIFF UUID senc）', () => {
    const initBytes = buildSyntheticVideoInit();
    const init = readAppleVideoInit(initBytes);
    const key = randomBytes(16);
    const iv = randomBytes(16);

    const frame0 = randomBytes(523);
    const frame1 = randomBytes(410);
    const samples: SyntheticSample[] = [
      {
        plain: frame0,
        duration: 1001,
        cts: 2002,
        sync: true,
        subsamples: [
          [12, 341],
          [10, 160],
        ],
      },
      { plain: frame1, duration: 1001, cts: -1001, sync: false, subsamples: [[8, 402]] },
    ];

    for (const piffSenc of [false, true]) {
      const seg = buildEncryptedVideoSegment(samples, key, iv, {
        cryptBlocks: 1,
        skipBlocks: 9,
        leadingStyp: true,
        piffSenc,
      });
      const frag = readAppleVideoMoof(init, seg, seg.length, 0);
      if (typeof frag === 'number') throw new Error('expected parsed fragment');
      expect(frag.syncFlags).toEqual([true, false]);
      expect(frag.compositionOffsets).toEqual([2002, -1001]);
      expect(frag.hasCompositionOffsets).toBe(true);
      expect(frag.subsamples?.length).toBe(2);

      const payload = seg.slice(frag.dataStart, frag.dataStart + frag.sampleBytes);
      decryptAppleVideoFragment(payload, frag, key, iv, {
        scheme: 'cbcs',
        cryptByteBlock: 1,
        skipByteBlock: 9,
      });
      expect(Buffer.compare(payload, Buffer.concat([frame0, frame1]))).toBe(0);
    }
  });

  it('支持 CBC1 跨子样本连续 CBC 链解密', () => {
    const key = randomBytes(16);
    const iv = randomBytes(16);
    // 两段受保护子样本分别是 10 字节和 22 字节（合计 32 字节 = 2 个完整 AES 块）
    const clear0 = Buffer.from([1, 2, 3, 4]);
    const prot0 = randomBytes(10);
    const clear1 = Buffer.from([5, 6, 7]);
    const prot1 = randomBytes(22);
    const plain = Buffer.concat([clear0, prot0, clear1, prot1]);

    const continuous = Buffer.concat([prot0, prot1]);
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    cipher.setAutoPadding(false);
    const encContinuous = cipher.update(continuous);
    const encrypted = Buffer.concat([
      clear0,
      encContinuous.subarray(0, 10),
      clear1,
      encContinuous.subarray(10, 32),
    ]);

    decryptAppleVideoFragment(
      encrypted,
      {
        sizes: [encrypted.length],
        subsamples: [Uint32Array.from([4, 10, 3, 22])],
        sampleIVs: null,
      },
      key,
      iv,
      { scheme: 'cbc1', cryptByteBlock: 0, skipByteBlock: 0 },
    );
    expect(Buffer.compare(encrypted, plain)).toBe(0);
  });
});

describe('Apple MV 流式解密与视频服务', () => {
  it('单文件字节范围视频流支持立即首播与冷跳转到末片按需解密', async () => {
    const dir = await tempDir();
    const initBytes = buildSyntheticVideoInit();
    const key = randomBytes(16);
    const iv = randomBytes(16);
    const frames = [
      randomBytes(380),
      randomBytes(420),
      randomBytes(360),
      randomBytes(400),
      randomBytes(350),
    ];
    const segs = frames.map((f) =>
      buildEncryptedVideoSegment(
        [{ plain: f, duration: 1001, cts: 0, sync: true, subsamples: [[16, f.length - 16]] }],
        key,
        iv,
      ),
    );
    const file = Buffer.concat([initBytes, ...segs]);
    const offsets: number[] = [];
    let cursor = initBytes.length;
    for (const s of segs) {
      offsets.push(cursor);
      cursor += s.length;
    }

    const plan = readAppleVideoStreamPlan({
      streamable: true,
      mediaUrl: 'https://mvod-ssl.itunes.apple.com/mv/1080p.mp4',
      init: Buffer.from(initBytes).toString('base64'),
      keys: [{ key: key.toString('base64'), iv: iv.toString('base64') }],
      scheme: 'cbcs',
      cryptByteBlock: 1,
      skipByteBlock: 9,
      perSampleIVSize: 0,
      codec: 'avc1',
      duration: 30,
      segments: segs.map((s, i) => ({
        offset: offsets[i]!,
        length: s.length,
        duration: 6,
        keyIndex: 0,
      })),
    });
    expect(plan).not.toBeNull();

    let releaseMiddle!: () => void;
    const middleGate = new Promise<void>((resolveGate) => {
      releaseMiddle = resolveGate;
    });
    const lastIdx = frames.length - 1;
    const mockFetch: typeof fetch = async (_input, initReq) => {
      const range = new Headers(initReq?.headers).get('Range') ?? '';
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (!match) return new Response(file, { status: 200 });
      const start = Number(match[1]);
      const end = Math.min(Number(match[2]), file.length - 1);
      // 中间各片一直取不到，跳到末片也不必等它们
      if (start >= offsets[1]! && start < offsets[lastIdx]!) await middleGate;
      return new Response(file.subarray(start, end + 1), { status: 206 });
    };

    const lifetime = new AbortController();
    const stream = await openAppleVideoStream(plan!, dir, signal, lifetime.signal, mockFetch);
    expect(stream).not.toBeNull();

    expect((await readVideoSegment(stream!, lastIdx, signal)).samples).toEqual([frames[lastIdx]]);
    releaseMiddle();
    for (const [i, frame] of frames.entries())
      expect((await readVideoSegment(stream!, i, signal)).samples).toEqual([frame]);

    const tempPath = stream!.path;
    expect(existsSync(tempPath)).toBe(true);
    await stream!.close();
    expect(existsSync(tempPath)).toBe(false);
  });

  it('独立 URL 视频分片（含 METHOD=NONE 明文片头、前置 styp 与 200 整片响应）正确流式解密', async () => {
    const dir = await tempDir();
    const initBytes = buildSyntheticVideoInit();
    const key = randomBytes(16);
    const iv = randomBytes(16);
    const clearFrame = randomBytes(260);
    const encFrame = randomBytes(390);
    const seg0 = buildEncryptedVideoSegment(
      [{ plain: clearFrame, duration: 1001, cts: 0, sync: true }],
      null,
      null,
      { leadingStyp: true },
    );
    const seg1 = buildEncryptedVideoSegment(
      [
        {
          plain: encFrame,
          duration: 1001,
          cts: 1001,
          sync: true,
          subsamples: [[12, encFrame.length - 12]],
        },
      ],
      key,
      iv,
      { leadingStyp: true },
    );
    const resources: Record<string, Uint8Array> = {
      'https://vod-ak-amt.v.aaplimg.com/v/seg0.m4s': seg0,
      'https://vod-ak-amt.v.aaplimg.com/v/seg1.m4s': seg1,
    };

    const plan = readAppleVideoStreamPlan({
      streamable: true,
      mediaUrl: 'https://vod-ak-amt.v.aaplimg.com/v/init.mp4',
      init: Buffer.from(initBytes).toString('base64'),
      keys: [{ key: key.toString('base64'), iv: iv.toString('base64') }],
      scheme: 'cbcs',
      cryptByteBlock: 1,
      skipByteBlock: 9,
      segments: [
        {
          url: 'https://vod-ak-amt.v.aaplimg.com/v/seg0.m4s',
          offset: 0,
          length: 0,
          duration: 4,
          keyIndex: -1,
        },
        {
          url: 'https://vod-ak-amt.v.aaplimg.com/v/seg1.m4s',
          offset: 0,
          length: 0,
          duration: 6,
          keyIndex: 0,
        },
      ],
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const bytes = resources[url];
      if (!bytes) return new Response(null, { status: 404 });
      // 模拟边缘节点忽略 Range 直接回 200 整片
      return new Response(Buffer.from(bytes), { status: 200 });
    };

    const lifetime = new AbortController();
    const stream = await openAppleVideoStream(plan!, dir, signal, lifetime.signal, mockFetch);
    expect(stream).not.toBeNull();
    expect((await readVideoSegment(stream!, 0, signal)).samples).toEqual([clearFrame]);
    expect((await readVideoSegment(stream!, 1, signal)).samples).toEqual([encFrame]);
    await stream!.close();
  });

  it('MV 另带隐藏字幕轨、一个分片含多组画面时照样边下边播，成片含全部画面样本', async () => {
    const captionHdlr = fullBox('hdlr', 0, 0, u32([0, 0x636c6370, 0, 0, 0]), new Uint8Array(1));
    const init = buildSyntheticVideoInit(
      undefined,
      box('trak', fullBox('tkhd', 0, 3, u32([0, 0, 2, 0, 0])), box('mdia', captionHdlr)),
    );
    const [head, caption, tail] = [randomBytes(300), randomBytes(54), randomBytes(200)];
    const trun = (offset: number, size: number) =>
      fullBox('trun', 0, 0x201, u32([1, offset, size]));
    const moof = (time: number, at = 0): Uint8Array =>
      at
        ? box(
            'moof',
            fullBox('mfhd', 0, 0, u32([1])),
            box(
              'traf',
              fullBox('tfhd', 0, 0x020000, u32([1])),
              fullBox('tfdt', 0, 0, u32([time])),
              trun(at, head.length),
              trun(at + head.length + caption.length, tail.length),
            ),
            box(
              'traf',
              fullBox('tfhd', 0, 0x020000, u32([2])),
              trun(at + head.length, caption.length),
            ),
          )
        : moof(time, moof(time, 1).length + 8);
    const mdat = box('mdat', Buffer.concat([head, caption, tail]));
    // 一个分片含两组 moof 与 mdat，解码时刻不从零开始
    const segment = Buffer.concat([moof(9000), mdat, moof(11002), mdat]);
    const file = Buffer.concat([init, segment]);
    const mediaUrl = 'https://mvod-ssl.itunes.apple.com/mv/captions.mp4';
    const url = 'https://mvod-ssl.itunes.apple.com/mv/captions-0.m4s';
    const planOf = (item: object) =>
      readAppleVideoStreamPlan({
        streamable: true,
        mediaUrl,
        init: Buffer.from(init).toString('base64'),
        scheme: 'none',
        codec: 'avc1',
        duration: 6,
        segments: [{ duration: 6, ...item }],
      });
    const ranged = planOf({ offset: init.length, length: segment.length });
    const separate = planOf({ url, offset: 0, length: 0 });
    const request: typeof fetch = async (input, options) => {
      const bytes = String(input) === url ? segment : file;
      const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(options?.headers).get('Range') ?? '');
      const start = Number(match![1]);
      const end = Math.min(Number(match![2]), bytes.length - 1);
      return new Response(bytes.subarray(start, end + 1), {
        status: 206,
        headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` },
      });
    };
    for (const plan of [ranged, separate]) {
      const stream = await openAppleVideoStream(
        plan!,
        await tempDir(),
        signal,
        new AbortController().signal,
        request,
      );
      expect(stream).not.toBeNull();
      const read = await readVideoSegment(stream!, 0, signal);
      expect(read.samples).toEqual([head, tail, head, tail]);
      expect(read.times).toEqual([0, 2002]);
      await stream!.close();
    }
  });

  it('AppleVideo 缓存画质档位、复用已打开的视频流、回退整轨并清理遗留临时文件', async () => {
    const stateDir = await tempDir();
    const videoDir = join(stateDir, 'video');
    await mkdir(videoDir, { recursive: true });
    const residue = join(videoDir, 'video-deadbeef.mp4');
    await writeFile(residue, Buffer.from('stale'));
    const fallbackFile = join(videoDir, 'video-11111111.mp4');

    const accountCalls: { op: string; input: unknown }[] = [];
    const hostCalls: { op: string; input: unknown }[] = [];
    const host: Pick<AppleHost, 'call'> = {
      call: async (op, input) => {
        hostCalls.push({ op, input });
        return {
          kind: 'music-videos',
          id: '155667788',
          name: '晴天 (MV)',
          genres: ['国语流行', '音乐'],
          biography: { text: '官方 MV 简介', source: 'editorial' },
          shelves: {
            songs: {
              items: [
                {
                  kind: 'songs',
                  id: '535824738',
                  name: '晴天',
                  artistName: '周杰伦',
                  artists: [{ id: '300117743', name: '周杰伦' }],
                  albumName: '叶惠美',
                  albumId: '535824731',
                  durationMs: 269747,
                  playable: true,
                },
              ],
            },
          },
        };
      },
    };
    const account: Pick<AppleAccount, 'call' | 'account' | 'sourceAccount'> = {
      sourceAccount: () => ({ nickname: null, vip: true }),
      account: async () => ({ state: 'signed-in', profile: { storefront: 'cn' } }),
      call: async (op, input) => {
        accountCalls.push({ op, input });
        if (op === 'mv-info') {
          return {
            tiers: [
              {
                id: 1080,
                name: '1080P',
                width: 1920,
                height: 1080,
                codecs: 'avc1.640028',
                frameRate: 23.976,
                bandwidth: 5600000,
                dynamicRange: 'sdr',
              },
              {
                id: 720,
                name: '720P',
                width: 1280,
                height: 720,
                codecs: 'avc1.64001f',
                frameRate: 23.976,
                bandwidth: 3100000,
                dynamicRange: 'sdr',
              },
            ],
          };
        }
        if (op === 'mv-video-stream') return { streamable: false };
        if (op === 'mv-video') {
          await writeFile(fallbackFile, Buffer.from('decrypted-mp4-bytes'));
          return { path: fallbackFile };
        }
        throw new Error(`unexpected op ${op}`);
      },
    };

    const video = createAppleVideo({ host, account, stateDirectory: stateDir });
    const mvRef = { platform: 'am' as const, id: 'mv_155667788' };

    const tiers = await video.videoTiers(mvRef, signal);
    const fmtAuto = await video.videoFormat(mvRef, signal);
    const fmt720 = await video.videoFormat(mvRef, signal, 720);
    expect(tiers).toEqual([
      { id: 1080, name: '1080P', locked: null },
      { id: 720, name: '720P', locked: null },
    ]);
    expect(fmtAuto).toMatchObject({ width: 1920, height: 1080, tier: { id: 1080, name: '1080P' } });
    expect(fmt720).toMatchObject({ width: 1280, height: 720, tier: { id: 720, name: '720P' } });
    // videoTiers 与两次 videoFormat 共享一次 mv-info 调用
    expect(accountCalls.filter((c) => c.op === 'mv-info')).toHaveLength(1);

    const details = await video.videoDetails(mvRef, signal);
    expect(details).toEqual({
      chapters: [],
      chapterAuthor: null,
      subtitles: [],
      subtitlesNeedLogin: false,
    });

    const info = await video.videoInfo(mvRef, signal);
    expect(info.description).toBe('官方 MV 简介');
    expect(info.tags).toEqual(['国语流行']);
    expect(info.song?.ref).toEqual({ platform: 'am', id: '535824738' });
    expect(hostCalls[0]).toEqual({
      op: 'details',
      input: { kind: 'music-videos', id: '155667788', storefront: 'cn' },
    });

    // 多次 openVideo 共享同一次打开（模拟 <video> 多次 HTTP Range 请求）
    const first = await video.openVideo(mvRef, signal);
    const second = await video.openVideo(mvRef, signal);
    expect(existsSync(residue)).toBe(false);
    expect(accountCalls.filter((c) => c.op === 'mv-video')).toHaveLength(1);
    const bytes = await readAll(second, 0, first.size - 1);
    expect(Buffer.from(bytes).toString('utf8')).toBe('decrypted-mp4-bytes');

    await video.dispose();
    expect(existsSync(fallbackFile)).toBe(false);
  });
});

describe('MV 文件的并发与按需读取', () => {
  const ref = { platform: 'am', id: 'mv_1001' } as const;
  const frameBytes = 48 * 1024;
  const config = Uint8Array.of(1, 100, 0, 31, 255, 225, 0, 1, 103, 1, 0, 1, 104);
  type Reply = (
    start: number,
    end: number,
    signal: AbortSignal,
  ) => Response | Promise<Response> | undefined;

  async function fixture(
    options: { files?: number; before?: (signal: AbortSignal) => Promise<void> } = {},
  ) {
    const frames = Array.from({ length: 12 }, (_, i) => Buffer.alloc(frameBytes, i + 1));
    const parts = frames.map((plain) =>
      buildEncryptedVideoSegment([{ plain, duration: 48000, cts: 0, sync: true }], null, null),
    );
    const init = buildSyntheticVideoInit(Uint8Array.from(box('avcC', config)));
    const bytes = Buffer.concat([init, ...parts]);
    const segments = parts.map((part, i) => ({
      offset: init.length + i * part.length,
      length: part.length,
      duration: 2,
    }));
    const plan = {
      streamable: true,
      scheme: 'none',
      init: Buffer.from(init).toString('base64'),
      mediaUrl: 'https://mvod.itunes.apple.com/video.mp4',
      segments,
    };
    const remote: { sent: number; reply?: Reply; available: boolean; limit?: boolean } = {
      sent: 0,
      available: true,
    };
    const video = createAppleVideo({
      stateDirectory: await tempDir(),
      maxVideoFiles: options.files,
      host: {
        call: async () => {
          throw new Error('没有视频资料');
        },
      },
      account: {
        account: async () => ({ state: 'signed-in', profile: { storefront: 'cn' } }),
        sourceAccount: () => ({ nickname: null, vip: true }),
        call: async (op, _input, stop) => {
          if (op === 'mv-info' && remote.limit) throw new MusicError('rate-limited');
          if (op === 'mv-info')
            return {
              tiers: [
                { id: 1080, name: '1080P' },
                { id: 720, name: '720P' },
              ],
            };
          if (op !== 'mv-video-stream' || !remote.available) throw new Error('未提供更多文件');
          await options.before?.(stop);
          return plan;
        },
      },
      fetchRange: async (_url, init) => {
        const parts = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range') ?? '');
        if (!parts || !init?.signal) throw new Error('请求缺少范围或中止信号');
        const start = Number(parts[1]),
          end = Number(parts[2]);
        const reply = remote.reply?.(start, end, init.signal);
        if (reply) return reply;
        remote.sent += end - start + 1;
        return new Response(bytes.subarray(start, end + 1), {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
          },
        });
      },
    });
    VIDEOS.push(video);
    return { video, remote, bytes, frames, segments };
  }

  it('预览索引按显示时间定位同步帧，扣除编辑列表中的起点，参数缺失不影响文件', () => {
    const init = readAppleVideoInit(buildSyntheticVideoInit(Uint8Array.from(box('avcC', config))));
    const seg = buildEncryptedVideoSegment(
      [
        { plain: Buffer.alloc(101), duration: 24000, sync: true, cts: 12000 },
        { plain: Buffer.alloc(99), duration: 12000, sync: false, cts: 0 },
        { plain: Buffer.alloc(128), duration: 48000, sync: true, cts: 6000 },
      ],
      null,
      null,
    );
    const frag = readAppleVideoMoof(init, seg, seg.length, 0);
    if (typeof frag === 'number') throw new Error('找不到分片');
    const edited = {
      ...init,
      edts: box('edts', fullBox('elst', 0, 0, u32([1, 84000, 12000, 65536]))),
    };
    const groups = [{ fragment: frag, offset: 4000 }];
    const data = 4000 + frag.dataStart;
    expect(appleVideoKeyframes(edited, groups, 9000)).toEqual({
      codec: 'avc1.64001f',
      description: Buffer.from(config).toString('base64'),
      size: 9000,
      frames: [
        { time: 0, offset: data, size: 101 },
        { time: 1.25, offset: data + 200, size: 128 },
      ],
    });
    const empty = readAppleVideoInit(buildSyntheticVideoInit());
    expect(appleVideoKeyframes(empty, groups, 9000)).toBeNull();
    expect(appleVideoKeyframes({ ...init, stsd: new Uint8Array(2) }, groups, 9000)).toBeNull();
  });

  it('帧预览不会另开文件，冷读只取目标片，重复读复用缓存，换账号后不能继续读取', async () => {
    const { video, frames, remote, segments } = await fixture();
    await expect(video.openVideo(ref, signal, undefined, 'preview')).rejects.toMatchObject({
      code: 'unsupported',
    });
    const file = await video.openVideo(ref, signal, 720);
    const preview = await video.openVideo(ref, signal, 720, 'preview');
    const last = (await preview.keyframes?.())?.frames.at(-1);
    if (!last) throw new Error('缺少最后一帧');
    expect(last).toMatchObject({ time: 22, size: frameBytes });
    const before = remote.sent;
    expect(await readAll(preview, last.offset, last.offset + frameBytes - 1)).toEqual(
      frames.at(-1),
    );
    expect(remote.sent - before).toBe(segments.at(-1)!.length);
    remote.reply = () => new Response(null, { status: 403 });
    expect(await readAll(file, last.offset, last.offset + frameBytes - 1)).toEqual(frames.at(-1));
    video.clear();
    await expect(readAll(preview, last.offset, last.offset + 1)).rejects.toMatchObject({
      code: 'cancelled',
    });
    await expect(video.openVideo(ref, signal, 720, 'preview')).rejects.toMatchObject({
      code: 'unsupported',
    });
  });

  it('帧预览遭遇分片错误不会让主画面正在使用的文件失效', async () => {
    const { video, frames, remote } = await fixture();
    await video.openVideo(ref, signal);
    const preview = await video.openVideo(ref, signal, undefined, 'preview');
    remote.reply = () => new Response(null, { status: 403 });
    await expect(readVideoSegment(preview, 11, signal)).rejects.toThrow();
    remote.reply = undefined;
    remote.available = false;
    const next = await video.openVideo(ref, signal);
    expect((await readVideoSegment(next, 11, signal)).samples).toEqual([frames.at(-1)]);
  });

  it('首帧只取第一片，不等其余分片；读完当前片才提前取后面两片', async () => {
    const { video, remote, segments, frames } = await fixture();
    const asked = new Set<number>();
    remote.reply = (start) => {
      asked.add(segments.findIndex((item) => start < item.offset + item.length));
      return undefined;
    };
    const file = await video.openVideo(ref, signal);
    expect([...asked]).toEqual([0]);
    const reader = file.read(0, file.size - 1, signal)[Symbol.asyncIterator]();
    // 目录之后依次是首片的数据与填充
    for (let i = 0; i < 3; i += 1) await reader.next();
    await vi.waitFor(() => expect([...asked].sort()).toEqual([0, 1, 2]));
    await reader.return?.();
    expect((await readVideoSegment(file, 0, signal)).samples).toEqual([frames[0]]);
  });

  it('离开后很快重读同一片时接着用原来的传输，一直没人读才取消', async () => {
    const { video, remote, segments, bytes, frames } = await fixture();
    const target = segments[5]!;
    const stops: AbortSignal[] = [];
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    remote.reply = async (start, end, stop) => {
      if (start === target.offset) {
        stops.push(stop);
        await gate;
      }
      return new Response(bytes.subarray(start, end + 1), {
        status: 206,
        headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` },
      });
    };
    const file = await video.openVideo(ref, signal);
    const first = new AbortController();
    const left = readVideoSegment(file, 5, first.signal).catch(() => null);
    await vi.waitFor(() => expect(stops).toHaveLength(1));
    first.abort();
    await left;
    const again = readVideoSegment(file, 5, signal);
    resume();
    expect((await again).samples).toEqual([frames[5]]);
    expect(stops).toHaveLength(1);
  });

  it('单档认证失败且账号仍有效，原画面可以继续读取', async () => {
    let denied = false;
    const { video } = await fixture({
      before: async () => {
        if (denied) throw new MusicError('authentication');
      },
    });
    const current = await video.openVideo(ref, signal);
    const first = await readAll(current, 0, 31);
    denied = true;
    await expect(video.openVideo(ref, signal, 720)).rejects.toThrow();
    expect(await readAll(current, 0, 31)).toEqual(first);
  });

  it('自动档和最高档复用已打开的文件，其他档仍单独打开', async () => {
    const { video, remote } = await fixture();
    const auto = await video.openVideo(ref, signal);
    remote.available = false;
    const same = await video.openVideo(ref, signal, 1080);
    expect(await readAll(same, 0, 31)).toEqual(await readAll(auto, 0, 31));
    await expect(video.openVideo(ref, signal, 720)).rejects.toThrow();
  });

  it.each([720, 1080])(
    '档位列表过期后，已选的 %iP 范围和预览继续沿用原文件，账号清理后失效',
    async (tier) => {
      const { video, remote } = await fixture();
      const initial = await video.openVideo(ref, signal, tier);
      const target = (await readVideoSegment(initial, 11, signal)).offsets[0]!;
      const first = await readAll(initial, target, target + 31);
      await (await video.openVideo(ref, signal, tier, 'preview')).keyframes?.();
      remote.available = false;
      remote.limit = true;
      remote.reply = () => new Response(null, { status: 403 });
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
      try {
        const next = await video.openVideo(ref, signal, tier);
        expect(await readAll(next, target, target + 31)).toEqual(first);
        const preview = await video.openVideo(ref, signal, tier, 'preview');
        expect((await preview.keyframes?.())?.frames.at(-1)?.offset).toBe(target);
        video.clear();
        await expect(video.openVideo(ref, signal, tier, 'preview')).rejects.toMatchObject({
          code: 'unsupported',
        });
      } finally {
        now.mockRestore();
      }
    },
  );

  it('旧画面仍有读者时新文件可以首读，旧读者也能继续读取', async () => {
    const { video } = await fixture({ files: 1 });
    const old = await video.openVideo(ref, signal);
    const reader = old.read(0, old.size - 1, signal)[Symbol.asyncIterator]();
    await reader.next();
    try {
      const next = await video.openVideo(ref, signal, 720);
      expect(await readAll(next, 0, 31)).toHaveLength(32);
      expect((await reader.next()).done).toBe(false);
    } finally {
      await reader.return?.();
    }
  });

  it('共享打开时只有最后一个等待者取消才中止上游', async () => {
    const held: AbortSignal[] = [];
    const { video } = await fixture({
      before: async (stop) => {
        held.push(stop);
        await new Promise<void>((_, reject) =>
          stop.addEventListener('abort', () => reject(stop.reason), { once: true }),
        );
      },
    });
    const a = new AbortController(),
      b = new AbortController();
    const x = video.openVideo(ref, a.signal),
      y = video.openVideo(ref, b.signal);
    await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
    a.abort();
    await expect(x).rejects.toMatchObject({ code: 'cancelled' });
    expect(held[0]?.aborted).toBe(false);
    b.abort();
    await expect(y).rejects.toMatchObject({ code: 'cancelled' });
    await vi.waitFor(() => expect(held.every((s) => s.aborted)).toBe(true));
  });

  it('账号清理后，旧会话迟到的打开不能交出视频', async () => {
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const { video } = await fixture({ before: () => gate });
    const pending = video.openVideo(ref, signal);
    video.clear();
    resume();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    const current = await video.openVideo(ref, signal);
    expect(await readAll(current, 0, 31)).toHaveLength(32);
  });

  it('一片取到一半被取消，再读时从缺的那一组接着取，前后内容都完整', async () => {
    const init = buildSyntheticVideoInit();
    const frames = Array.from({ length: 4 }, () => randomBytes(20_000));
    const groups = frames.map((plain) =>
      buildEncryptedVideoSegment([{ plain, duration: 1001, cts: 0, sync: true }], null, null),
    );
    const segment = Buffer.concat(groups);
    const through = groups[0]!.length + groups[1]!.length + 500;
    const asked: number[] = [];
    let cut = true;
    const request: typeof fetch = async (_input, options) => {
      const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(options?.headers).get('Range') ?? '')!;
      const [start, end] = [Number(match[1]), Math.min(Number(match[2]), segment.length - 1)];
      asked.push(start);
      const headers = { 'Content-Range': `bytes ${start}-${end}/${segment.length}` };
      if (!cut) return new Response(segment.subarray(start, end + 1), { status: 206, headers });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(segment.subarray(start, through));
          options?.signal?.addEventListener('abort', () => controller.error(new Error('断开')));
        },
      });
      return new Response(body, { status: 206, headers });
    };
    const plan = readAppleVideoStreamPlan({
      streamable: true,
      mediaUrl: 'https://mvod.itunes.apple.com/video.mp4',
      init: Buffer.from(init).toString('base64'),
      scheme: 'none',
      segments: [{ offset: 0, length: segment.length, duration: 4 }],
    });
    const stream = await openAppleVideoStream(
      plan!,
      await tempDir(),
      signal,
      new AbortController().signal,
      request,
    );
    // 打开后一直没有读者，传输随即取消
    await vi.waitFor(() => expect(stream!.stored()).toBe(groups[0]!.length + groups[1]!.length));
    await new Promise((resolve) => setTimeout(resolve, 2100));
    cut = false;
    expect((await readVideoSegment(stream!, 0, signal)).samples).toEqual(frames);
    expect(asked.at(-1)).toBe(groups[0]!.length + groups[1]!.length);
    await stream!.close();
  });

  it('视频分片断开时从缺失的字节接着读，不丢失前缀', async () => {
    const { video, remote, frames, bytes, segments } = await fixture();
    const { offset } = segments.at(-1)!;
    remote.reply = (start, end) => {
      if (start !== offset) return;
      return new Response(bytes.subarray(start, start + 1024), {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
        },
      });
    };
    const file = await video.openVideo(ref, signal);
    expect((await readVideoSegment(file, 11, signal)).samples).toEqual([frames.at(-1)]);
  });

  it('拒绝与请求等长但起点错误的分片，不把错位画面存入文件', async () => {
    const { video, remote, segments } = await fixture();
    const { offset, length } = segments.at(-1)!;
    remote.reply = (start, end) =>
      start === offset
        ? new Response(Buffer.alloc(length), {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start + 1}-${end + 1}/*`,
            },
          })
        : undefined;
    const file = await video.openVideo(ref, signal);
    await expect(readVideoSegment(file, 11, signal)).rejects.toMatchObject({
      code: 'invalid-upstream',
    });
  });

  it('多个读者共用一个分片，全部取消后释放传输，再次跳读可以恢复', async () => {
    const { video, remote, frames, segments } = await fixture();
    const requests: AbortSignal[] = [];
    remote.reply = (start, _end, stop) => {
      if (start !== segments.at(-1)!.offset) return;
      requests.push(stop);
      return new Promise((_, reject) =>
        stop.addEventListener('abort', () => reject(stop.reason), { once: true }),
      );
    };
    const file = await video.openVideo(ref, signal);
    // 最后一片占的那段里，读任何位置都要先取到这一片
    const from = file.size - 32;
    const a = new AbortController(),
      b = new AbortController();
    const take = (request: AbortSignal) => {
      const stream = file.read(from, from + 31, request);
      return stream[Symbol.asyncIterator]().next();
    };
    const x = take(a.signal),
      y = take(b.signal);
    await vi.waitFor(() => expect(requests.some((s) => !s.aborted)).toBe(true));
    a.abort();
    await expect(x).rejects.toMatchObject({ code: 'cancelled' });
    expect(requests.some((s) => !s.aborted)).toBe(true);
    b.abort();
    await expect(y).rejects.toMatchObject({ code: 'cancelled' });
    await vi.waitFor(() => expect(requests.every((s) => s.aborted)).toBe(true), 4000);
    remote.reply = undefined;
    expect((await readVideoSegment(file, 11, signal)).samples).toEqual([frames.at(-1)]);
  });
});
