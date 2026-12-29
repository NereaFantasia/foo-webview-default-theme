import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { MusicSourceFile } from '../../src/server/musicSource.ts';
import type { AudioRequest } from '../../src/server/onlineAddress.ts';
import { supportsMix } from '../../src/server/musicMix.ts';

/** 留给曲目增益和真峰值的字节数。无读数时用等长的 free 盒，避免后续定位偏移 */
const SLOT_BYTES = 272;
const HEADER_LIMIT = 2 * 1024 * 1024;
const TARGET_LUFS = -18;
const PEAK_LIMIT_DBTP = -1;
const MAX_GAIN_DB = 12;
/** 平台读数最多等这么久，超过后改由本机测量，不拖住起播 */
const LEVELS_WAIT_MS = 1500;

export interface GainSlot {
  readonly version: string;
  readonly offset: number;
  readonly length: number;
  /** 同一次响应的所有分块共用一次读数 */
  bytes(): Buffer;
}

export interface GainFile extends MusicSourceFile {
  readonly dynamicsKey?: string;
  readonly gainSlot?: GainSlot;
}

export interface GainCache {
  /** 文件版本标识只在当前账号有效，换账号后拒绝迟到的写入 */
  key(digest: string): string;
  get(key: string): string | null;
}

function word(n: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

function box(type: string, ...parts: Buffer[]): Buffer {
  const size = parts.reduce((n, part) => n + part.length, 8);
  return Buffer.concat([word(size), Buffer.from(type, 'ascii'), ...parts]);
}

function field(name: string, value: string): Buffer {
  return box(
    '----',
    box('mean', word(0), Buffer.from('com.apple.iTunes')),
    box('name', word(0), Buffer.from(name)),
    box('data', word(1), word(0), Buffer.from(value)),
  );
}

function padding(size: number): Buffer {
  return box('free', Buffer.alloc(size - 8));
}

const EMPTY = padding(SLOT_BYTES);

/** 响度（LUFS）与真峰值（dBTP）写成标签位的内容；读数缺失或超出可信范围时是空位 */
function tagBytes(levels: unknown): Buffer {
  if (!levels || typeof levels !== 'object') return EMPTY;
  const level: unknown = Reflect.get(levels, 'integrated');
  const peak: unknown = Reflect.get(levels, 'truePeak');
  if (
    typeof level !== 'number' ||
    !Number.isFinite(level) ||
    level < -70 ||
    level > 12 ||
    typeof peak !== 'number' ||
    !Number.isFinite(peak) ||
    peak < -90 ||
    peak > 12
  )
    return EMPTY;
  // 只对峰值上限向下取整，舍入不能吃掉预留的余量
  const gain =
    Math.min(
      Math.round((TARGET_LUFS - level) * 100),
      Math.floor((PEAK_LIMIT_DBTP - peak) * 100),
      MAX_GAIN_DB * 100,
    ) / 100;
  const values = box(
    'ilst',
    field('replaygain_track_gain', (gain >= 0 ? '+' : '') + gain.toFixed(2) + ' dB'),
    field('replaygain_track_peak', (10 ** (peak / 20)).toFixed(8)),
  );
  const handler = box('hdlr', word(0), word(0), Buffer.from('mdirappl'), Buffer.alloc(9));
  const metadata = box('udta', box('meta', word(0), handler, values));
  return Buffer.concat([metadata, padding(SLOT_BYTES - metadata.length)]);
}

function tags(cache: GainCache, key: string): Buffer {
  try {
    const text = cache.get(key);
    return text ? tagBytes(JSON.parse(text)) : EMPTY;
  } catch {
    // 缓存不可用时仍要按原来的文件长度供给播放器
    return EMPTY;
  }
}

/** 平台读数量的是立体声母带，空间混音不取 */
function platformLevels(file: MusicSourceFile, signal: AbortSignal) {
  if (file.actualMix !== 'stereo' || !file.loudness) return null;
  return Promise.race([
    file.loudness(signal).catch(() => null),
    delay(LEVELS_WAIT_MS, null, { ref: false }),
  ]);
}

interface Box {
  readonly type: string;
  readonly at: number;
  readonly end: number;
}

function children(data: Buffer, parent: Box): Box[] {
  const boxes: Box[] = [];
  for (let at = parent.at + 8; at < parent.end;) {
    const length = data.readUInt32BE(at);
    if (length < 8 || at + length > parent.end) throw new Error('无效的 M4A 盒长度');
    boxes.push({ type: data.toString('latin1', at + 4, at + 8), at, end: at + length });
    at += length;
  }
  return boxes;
}

function only(boxes: Box[], type: string): Box {
  const found = boxes.filter((part) => part.type === type);
  if (found.length !== 1 || !found[0]) throw new Error('不支持的 M4A 布局');
  return found[0];
}

async function readPart(file: MusicSourceFile, from: number, to: number, signal: AbortSignal) {
  const data = Buffer.alloc(to - from);
  let written = 0;
  for await (const chunk of file.read(from, to - 1, signal)) {
    signal.throwIfAborted();
    data.set(chunk, written);
    written += chunk.byteLength;
  }
  if (written !== data.length) throw new Error('M4A 文件头不完整');
  return data;
}

/** 只处理单轨、文件头在前的 AAC 和 ALAC。保留已有的元数据，不替换来源自己的标签 */
async function layout(file: MusicSourceFile, signal: AbortSignal) {
  if (!Number.isSafeInteger(file.size) || file.size < 64) return null;
  const first = await readPart(file, 0, 64, signal);
  const at = first.readUInt32BE(0);
  if (
    first.toString('latin1', 4, 8) !== 'ftyp' ||
    at < 16 ||
    at > first.length - 8 ||
    first.toString('latin1', at + 4, at + 8) !== 'moov'
  )
    return null;
  const end = at + first.readUInt32BE(at);
  if (end < first.length || end > HEADER_LIMIT || end + 8 > file.size) return null;
  // 多读一个字节就可能触发首个音频分片的下载
  const data = Buffer.concat([first, await readPart(file, first.length, end + 8, signal)]);
  if (data.toString('latin1', end + 4, end + 8) !== 'mdat') return null;
  const large = data.readUInt32BE(end) === 1;
  if (large && end + 16 > file.size) return null;
  const dataSize = large
    ? Number((await readPart(file, end + 8, end + 16, signal)).readBigUInt64BE(0))
    : data.readUInt32BE(end);
  if (end + dataSize !== file.size) return null;
  const start = end + (large ? 16 : 8);
  const movie = children(data, { type: 'moov', at, end });
  if (movie.some((item) => item.type === 'udta' || item.type === 'meta' || item.type === 'mvex'))
    return null;
  const media = only(children(data, only(movie, 'trak')), 'mdia');
  const mediaParts = children(data, media);
  const handler = only(mediaParts, 'hdlr');
  if (
    handler.end < handler.at + 20 ||
    data.toString('latin1', handler.at + 16, handler.at + 20) !== 'soun'
  )
    return null;
  const stbl = only(children(data, only(mediaParts, 'minf')), 'stbl');
  const sample = children(data, stbl);
  const desc = only(sample, 'stsd');
  if (
    desc.end < desc.at + 24 ||
    data.readUInt32BE(desc.at + 12) !== 1 ||
    !['mp4a', 'alac'].includes(data.toString('latin1', desc.at + 20, desc.at + 24))
  )
    return null;
  const offsets = sample.filter((item) => item.type === 'stco' || item.type === 'co64');
  const table = offsets[0];
  if (!table || offsets.length !== 1) return null;
  const width = table.type === 'co64' ? 8 : 4;
  const count = data.readUInt32BE(table.at + 12);
  if (!count || table.at + 16 + width * count !== table.end) return null;
  let previous = start - 1;
  for (let p = table.at + 16; p < table.end; p += width) {
    const n = width === 4 ? data.readUInt32BE(p) : Number(data.readBigUInt64BE(p));
    if (n <= previous || n >= file.size) return null;
    if (width === 4) data.writeUInt32BE(n + SLOT_BYTES, p);
    else data.writeBigUInt64BE(BigInt(n + SLOT_BYTES), p);
    previous = n;
  }
  data.writeUInt32BE(end - at + SLOT_BYTES, at);
  return { header: data.subarray(0, end), samples: data.subarray(stbl.at, stbl.end) };
}

/** 在 moov 末尾留出等长的标签位，mdat 及其后的字节仍从原文件按范围读取 */
export async function prepareGainFile(
  file: MusicSourceFile,
  request: AudioRequest,
  cache: GainCache,
  signal: AbortSignal,
): Promise<GainFile> {
  const { ref, mix } = request;
  if (
    !request.loudness ||
    !supportsMix(ref) ||
    !file.actualMix ||
    (file.actualMix !== 'stereo' && file.actualMix !== mix)
  )
    return file;
  try {
    const [parsed, levels] = await Promise.all([
      layout(file, signal),
      platformLevels(file, signal),
    ]);
    signal.throwIfAborted();
    if (!parsed) return file;
    const { header, samples } = parsed;
    // 样本表包含实际编码、采样规格和每个压缩样本的长度。URL、端口与封装时间不参与版本匹配
    const digest = createHash('sha256')
      .update([ref.id, file.actualMix, file.size].join('/') + '/')
      .update(samples)
      .digest('hex');
    const dynamicsKey = cache.key(digest);
    const given = tagBytes(levels);
    // 平台给了读数时不交出响度键，页面就不会为增益再测一遍
    const measured = given === EMPTY;
    const gainSlot = {
      version: dynamicsKey,
      offset: header.length,
      length: SLOT_BYTES,
      bytes: () => (measured ? tags(cache, dynamicsKey) : given),
    };
    const body = header.length + SLOT_BYTES;
    return {
      size: file.size + SLOT_BYTES,
      requestedQuality: file.requestedQuality,
      actualQuality: file.actualQuality,
      actualMix: file.actualMix,
      ...(file.availableMixes && { availableMixes: file.availableMixes }),
      ...(measured && { dynamicsKey }),
      gainSlot,
      async *read(start, end, stop) {
        stop.throwIfAborted();
        const leading: Uint8Array[] = [];
        if (start < header.length)
          leading.push(header.subarray(start, Math.min(header.length, end + 1)));
        if (start < body && end >= header.length)
          leading.push(
            gainSlot
              .bytes()
              .subarray(
                Math.max(0, start - header.length),
                Math.min(body, end + 1) - header.length,
              ),
          );
        if (end < body) {
          yield* leading;
          return;
        }
        // 原文件可能已被来源淘汰，先拿到数据再交出头部，路由仍有机会重开
        let pending = true;
        for await (const chunk of file.read(
          Math.max(body, start) - SLOT_BYTES,
          end - SLOT_BYTES,
          stop,
        )) {
          stop.throwIfAborted();
          if (!chunk.byteLength) continue;
          if (pending) {
            yield* leading;
            pending = false;
          }
          yield chunk;
        }
      },
    };
  } catch {
    signal.throwIfAborted();
    return file;
  }
}
