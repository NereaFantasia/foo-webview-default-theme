import { createDecipheriv } from 'node:crypto';

/** 流式重封装遇到不支持的封装形态时抛出，调用方改走整首解密回退 */
export class StreamFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StreamFallbackError';
  }
}

interface Box {
  readonly type: string;
  readonly start: number;
  readonly body: number;
  readonly end: number;
}

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function* boxes(bytes: Uint8Array, start: number, end: number): Generator<Box> {
  const view = viewOf(bytes);
  for (let at = start; at + 8 <= end;) {
    let size = view.getUint32(at);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > end) break;
      size = Number(view.getBigUint64(at + 8));
      body = at + 16;
    }
    if (size < body - at || at + size > end) throw new StreamFallbackError('invalid MP4 box size');
    yield {
      type: String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!),
      start: at,
      body,
      end: at + size,
    };
    at += size;
  }
}

function findChild(bytes: Uint8Array, parent: Box, type: string): Box | null {
  for (const box of boxes(bytes, parent.body, parent.end)) if (box.type === type) return box;
  return null;
}

function child(bytes: Uint8Array, parent: Box, type: string): Box {
  const found = findChild(bytes, parent, type);
  if (!found) throw new StreamFallbackError(`missing box ${type}`);
  return found;
}

function topLevel(bytes: Uint8Array, type: string): Box {
  return child(bytes, { type: '', start: 0, body: 0, end: bytes.length }, type);
}

/** 剥离加密信息后的初始化段结构，用来拼装标准 faststart M4A 的头部 */
export interface AppleInit {
  readonly ftyp: Uint8Array;
  readonly mvhd: Uint8Array;
  readonly tkhd: Uint8Array;
  readonly edts: Uint8Array | null;
  readonly mdhd: Uint8Array;
  readonly hdlr: Uint8Array;
  readonly smhd: Uint8Array;
  readonly dinf: Uint8Array;
  readonly stsd: Uint8Array;
  readonly trackId: number;
  readonly defaults: { readonly duration: number; readonly size: number };
}

export function readAppleInit(bytes: Uint8Array): AppleInit {
  const view = viewOf(bytes);
  const ftyp = topLevel(bytes, 'ftyp');
  const moov = topLevel(bytes, 'moov');
  const traks = [...boxes(bytes, moov.body, moov.end)].filter((item) => item.type === 'trak');
  if (traks.length !== 1) throw new StreamFallbackError('expected single audio track');
  const trak = traks[0]!;
  const tkhd = child(bytes, trak, 'tkhd');
  const edts = findChild(bytes, trak, 'edts');
  const mdia = child(bytes, trak, 'mdia');
  const mdhd = child(bytes, mdia, 'mdhd');
  const hdlr = child(bytes, mdia, 'hdlr');
  if (
    hdlr.end - hdlr.body < 12 ||
    String.fromCharCode(...bytes.subarray(hdlr.body + 8, hdlr.body + 12)) !== 'soun'
  )
    throw new StreamFallbackError('non-audio handler');
  const minf = child(bytes, mdia, 'minf');
  const smhd = child(bytes, minf, 'smhd');
  const dinf = child(bytes, minf, 'dinf');
  const stbl = child(bytes, minf, 'stbl');
  const stsd = child(bytes, stbl, 'stsd');
  const trackId = view.getUint32(tkhd.body + (bytes[tkhd.body] === 1 ? 20 : 12));
  let defaults = { duration: 0, size: 0 };
  const mvex = findChild(bytes, moov, 'mvex');
  if (mvex) {
    for (const box of boxes(bytes, mvex.body, mvex.end)) {
      if (box.type === 'trex' && view.getUint32(box.body + 4) === trackId) {
        defaults = {
          duration: view.getUint32(box.body + 12),
          size: view.getUint32(box.body + 16),
        };
      }
    }
  }
  const copy = (item: Box) => bytes.slice(item.start, item.end);
  return {
    ftyp: copy(ftyp),
    mvhd: copy(child(bytes, moov, 'mvhd')),
    tkhd: copy(tkhd),
    edts: edts ? copy(edts) : null,
    mdhd: copy(mdhd),
    hdlr: copy(hdlr),
    smhd: copy(smhd),
    dinf: copy(dinf),
    stsd: copy(stsd),
    trackId,
    defaults,
  };
}

/** 单片解析出的样本元数据；`dataStart` 是音频载荷在当前分片内的起始字节偏移 */
export interface AppleFragment {
  readonly dataStart: number;
  readonly sampleBytes: number;
  readonly sizes: readonly number[];
  readonly durations: readonly number[];
  /** `tfhd` 声明的 1-based sample_description_index；缺省时为 null */
  readonly sampleDescriptionIndex: number | null;
}

const SKIPPABLE_LEADING_BOXES = new Set(['styp', 'sidx', 'free', 'skip', 'prft', 'emsg']);

/**
 * 解析一片开头的明文 `moof`（允许前置 `styp`/`sidx` 等 CMAF 非媒体盒）。
 * `bytes` 不足完整 `moof` 时返回所需字节数，由调用方按该长度补读
 */
export function readAppleMoof(
  init: AppleInit,
  bytes: Uint8Array,
  segment: { readonly offset: number; readonly length: number },
): AppleFragment | number {
  const view = viewOf(bytes);
  const segLimit = segment.length > 0 ? segment.length : Number.MAX_SAFE_INTEGER;
  let moofStart = 0;
  let moofSize: number;
  for (;;) {
    if (moofStart + 8 > bytes.length) return Math.min(segLimit, Math.max(4096, moofStart + 64));
    const rawSize = view.getUint32(moofStart);
    let boxSize = rawSize;
    if (rawSize === 1) {
      if (moofStart + 16 > bytes.length) return Math.min(segLimit, moofStart + 16);
      boxSize = Number(view.getBigUint64(moofStart + 8));
    }
    const type = String.fromCharCode(
      bytes[moofStart + 4]!,
      bytes[moofStart + 5]!,
      bytes[moofStart + 6]!,
      bytes[moofStart + 7]!,
    );
    if (boxSize < 8 || moofStart + boxSize > segLimit)
      throw new StreamFallbackError('invalid segment box size');
    if (type === 'moof') {
      moofSize = boxSize;
      break;
    }
    if (!SKIPPABLE_LEADING_BOXES.has(type))
      throw new StreamFallbackError('segment does not start with moof');
    moofStart += boxSize;
  }
  const moofEnd = moofStart + moofSize;
  if (moofEnd > bytes.length) return moofEnd;
  const moof = topLevel(bytes.subarray(moofStart, moofEnd), 'moof');
  const moofSlice = bytes.subarray(moofStart, moofEnd);
  const moofView = viewOf(moofSlice);
  const trafs = [...boxes(moofSlice, moof.body, moof.end)].filter((item) => item.type === 'traf');
  if (trafs.length !== 1) throw new StreamFallbackError('multi-traf fragment');
  const traf = trafs[0]!;
  const tfhd = child(moofSlice, traf, 'tfhd');
  const truns = [...boxes(moofSlice, traf.body, traf.end)].filter((item) => item.type === 'trun');
  if (truns.length === 0) throw new StreamFallbackError('missing trun');
  const tfhdFlags = moofView.getUint32(tfhd.body) & 0xffffff;
  if (moofView.getUint32(tfhd.body + 4) !== init.trackId)
    throw new StreamFallbackError('track id mismatch');

  let at = tfhd.body + 8;
  let base = moofStart;
  if (tfhdFlags & 0x1) {
    base = Number(moofView.getBigUint64(at)) - segment.offset;
    at += 8;
  }
  let sampleDescriptionIndex: number | null = null;
  if (tfhdFlags & 0x2) {
    sampleDescriptionIndex = moofView.getUint32(at);
    at += 4;
  }
  let defaultDuration = init.defaults.duration;
  let defaultSize = init.defaults.size;
  if (tfhdFlags & 0x8) {
    defaultDuration = moofView.getUint32(at);
    at += 4;
  }
  if (tfhdFlags & 0x10) defaultSize = moofView.getUint32(at);

  const sizes: number[] = [];
  const durations: number[] = [];
  let sampleBytes = 0;
  let dataStart = 0;
  // 一片可以分成多个 trun，载荷须首尾相接：下游按一段连续字节读取和解密
  for (const [order, trun] of truns.entries()) {
    const trunFlags = moofView.getUint32(trun.body) & 0xffffff;
    const count = moofView.getUint32(trun.body + 4);
    at = trun.body + 8;
    const hasDataOffset = (trunFlags & 0x1) !== 0;
    let dataOffset = 0;
    if (hasDataOffset) {
      dataOffset = moofView.getInt32(at);
      at += 4;
    }
    if (trunFlags & 0x4) at += 4;
    const stride = [0x100, 0x200, 0x400, 0x800].filter((flag) => trunFlags & flag).length * 4;
    if (count === 0 || sizes.length + count > segLimit || at + count * stride > trun.end)
      throw new StreamFallbackError('invalid trun sample table');

    if (order === 0) {
      if (hasDataOffset) dataStart = base + dataOffset;
      else {
        if (bytes.length < moofEnd + 8) return Math.min(segLimit, moofEnd + 16);
        if (String.fromCharCode(...bytes.subarray(moofEnd + 4, moofEnd + 8)) !== 'mdat')
          throw new StreamFallbackError('expected mdat after moof');
        const mdatSize = view.getUint32(moofEnd);
        dataStart = moofEnd + (mdatSize === 1 ? 16 : 8);
      }
    } else if (hasDataOffset && base + dataOffset !== dataStart + sampleBytes) {
      throw new StreamFallbackError('non-contiguous trun payload');
    }

    for (let index = 0; index < count; index += 1, at += stride) {
      let field = at;
      let duration = defaultDuration;
      if (trunFlags & 0x100) {
        duration = moofView.getUint32(field);
        field += 4;
      }
      let size = defaultSize;
      if (trunFlags & 0x200) {
        size = moofView.getUint32(field);
        field += 4;
      }
      if (trunFlags & 0x400) field += 4;
      if (trunFlags & 0x800 && moofView.getInt32(field) !== 0)
        throw new StreamFallbackError('non-zero composition offset');
      durations.push(duration);
      sizes.push(size);
      sampleBytes += size;
    }
  }
  if (dataStart < moofEnd || (segment.length > 0 && dataStart + sampleBytes > segment.length))
    throw new StreamFallbackError('sample payload outside segment');
  return { dataStart, sampleBytes, sizes, durations, sampleDescriptionIndex };
}

const u32 = (values: readonly number[]) => {
  const bytes = new Uint8Array(values.length * 4);
  const view = viewOf(bytes);
  for (let i = 0; i < values.length; i += 1) view.setUint32(i * 4, values[i]!);
  return bytes;
};

function makeBox(type: string, ...parts: readonly Uint8Array[]): Uint8Array {
  let body = 0;
  for (const part of parts) body += part.length;
  const bytes = new Uint8Array(8 + body);
  viewOf(bytes).setUint32(0, bytes.length);
  for (let i = 0; i < 4; i += 1) bytes[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

const fullBox = (type: string, ...parts: readonly Uint8Array[]) =>
  makeBox(type, u32([0]), ...parts);

function withDuration(source: Uint8Array, at0: number, at1: number, duration: number): Uint8Array {
  const bytes = source.slice();
  const view = viewOf(bytes);
  if (bytes[8] === 1) view.setBigUint64(8 + at1, BigInt(duration));
  else view.setUint32(8 + at0, Math.min(duration, 0xffffffff));
  return bytes;
}

const timescaleOf = (header: Uint8Array) =>
  viewOf(header).getUint32(8 + (header[8] === 1 ? 20 : 12));

function runs(values: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const value of values) {
    const last = out.at(-1);
    if (last && last[1] === value) last[0] += 1;
    else out.push([1, value]);
  }
  return out;
}

/** 拼装后的普通 faststart M4A 布局：各片解密样本紧接在 `header` 后的同一个 `mdat` 中 */
export interface AppleM4aLayout {
  readonly header: Uint8Array;
  readonly size: number;
  readonly outOffsets: readonly number[];
}

export interface AppleM4aHeaderOptions {
  /** ALAC 无损与 Hi-Res 强制写出 64 位 chunk 偏移（co64），与整轨封装保持一致 */
  readonly forceCo64?: boolean;
}

export function buildAppleM4aHeader(
  init: AppleInit,
  fragments: readonly AppleFragment[],
  options: AppleM4aHeaderOptions = {},
): AppleM4aLayout {
  if (fragments.length === 0) throw new StreamFallbackError('no fragments');
  const durations: number[] = [];
  const sizes: number[] = [];
  const counts: number[] = [];
  let totalPayload = 0;
  for (const fragment of fragments) {
    counts.push(fragment.sizes.length);
    for (const d of fragment.durations) durations.push(d);
    for (const s of fragment.sizes) sizes.push(s);
    totalPayload += fragment.sampleBytes;
  }
  let mediaDuration = 0;
  for (const d of durations) mediaDuration += d;
  const movieDuration = Math.round(
    (mediaDuration * timescaleOf(init.mvhd)) / Math.max(timescaleOf(init.mdhd), 1),
  );
  const stts = runs(durations);
  const stsc = runs(counts);
  let chunk = 1;
  const stscEntries: number[] = [];
  for (const [times, perChunk] of stsc) {
    stscEntries.push(chunk, perChunk, 1);
    chunk += times;
  }
  const sttsBox = fullBox('stts', u32([stts.length, ...stts.flat()]));
  const stscBox = fullBox('stsc', u32([stsc.length, ...stscEntries]));
  const stszBox = fullBox('stsz', u32([0, sizes.length]), u32(sizes));
  const largeMdat = 8 + totalPayload > 0xffffffff;
  const mdatHead = largeMdat
    ? (() => {
        const bytes = new Uint8Array(16);
        const view = viewOf(bytes);
        view.setUint32(0, 1);
        view.setUint32(4, 0x6d646174);
        view.setBigUint64(8, BigInt(16 + totalPayload));
        return bytes;
      })()
    : u32([8 + totalPayload, 0x6d646174]);

  const buildMoov = (useCo64: boolean) => {
    const entryWidth = useCo64 ? 8 : 4;
    const chunkTable = fullBox(
      useCo64 ? 'co64' : 'stco',
      u32([fragments.length]),
      new Uint8Array(fragments.length * entryWidth),
    );
    const stbl = makeBox('stbl', init.stsd, sttsBox, stscBox, stszBox, chunkTable);
    const minf = makeBox('minf', init.smhd, init.dinf, stbl);
    const mdia = makeBox('mdia', withDuration(init.mdhd, 16, 24, mediaDuration), init.hdlr, minf);
    const trakParts: Uint8Array[] = [withDuration(init.tkhd, 20, 28, movieDuration)];
    if (init.edts) trakParts.push(init.edts);
    trakParts.push(mdia);
    const trak = makeBox('trak', ...trakParts);
    return makeBox('moov', withDuration(init.mvhd, 16, 24, movieDuration), trak);
  };

  let useCo64 = options.forceCo64 === true || largeMdat;
  let moov = buildMoov(useCo64);
  if (!useCo64 && init.ftyp.length + moov.length + mdatHead.length + totalPayload > 0xffffffff) {
    useCo64 = true;
    moov = buildMoov(true);
  }
  const headerLength = init.ftyp.length + moov.length + mdatHead.length;
  const totalSize = headerLength + totalPayload;

  const header = new Uint8Array(headerLength);
  header.set(init.ftyp, 0);
  header.set(moov, init.ftyp.length);
  header.set(mdatHead, init.ftyp.length + moov.length);

  // `stco` / `co64` 是 `moov` 的最后一个子盒，其条目紧接在 `mdat` 盒头之前
  const entryWidth = useCo64 ? 8 : 4;
  const chunkEntriesAt = init.ftyp.length + moov.length - fragments.length * entryWidth;
  const view = viewOf(header);
  const outOffsets: number[] = [];
  let cursor = headerLength;
  for (let i = 0; i < fragments.length; i += 1) {
    outOffsets.push(cursor);
    if (useCo64) view.setBigUint64(chunkEntriesAt + i * 8, BigInt(cursor));
    else view.setUint32(chunkEntriesAt + i * 4, cursor);
    cursor += fragments[i]!.sampleBytes;
  }
  return { header, size: totalSize, outOffsets };
}

export interface AlacCookieInfo {
  readonly maxSamplesPerFrame: number;
  readonly sampleSize: number;
  readonly channels: number;
  readonly rawPcmBytes: number;
}

/** 解析 24 字节 ALAC magic cookie，用于识别 oversize 非逃逸包与多声道多元素包 */
export function parseAlacCookieInfo(cookie: Uint8Array): AlacCookieInfo | null {
  if (cookie.length !== 24 || cookie[4] !== 0) return null;
  const maxSamplesPerFrame = viewOf(cookie).getUint32(0);
  const sampleSize = cookie[5]!;
  const channels = cookie[9]!;
  if (maxSamplesPerFrame === 0 || sampleSize === 0 || channels === 0) return null;
  return {
    maxSamplesPerFrame,
    sampleSize,
    channels,
    rawPcmBytes: Math.floor((maxSamplesPerFrame * channels * sampleSize) / 8),
  };
}

/**
 * 扫描解密后的 ALAC 样本，挑出未压缩逃逸帧（bit 22 = 1）、前置辅助元素（DSE/FIL）、
 * 超出单帧原始 PCM 大小的 oversize 包以及多声道非 CPE 起始包的下标。
 * 正常压缩帧不命中，可在零跨界开销下直接写盘
 */
export function findAlacRepairCandidates(
  payload: Uint8Array,
  sizes: readonly number[],
  info?: AlacCookieInfo | null,
): readonly number[] {
  const candidates: number[] = [];
  const rawPcmBytes = info?.rawPcmBytes ?? 0;
  const multiChannel = (info?.channels ?? 0) > 1;
  let cursor = 0;
  for (let i = 0; i < sizes.length; i += 1) {
    const size = sizes[i]!;
    if (size >= 3 && cursor + 3 <= payload.length) {
      const tag = payload[cursor]! >>> 5;
      const isEscape = (payload[cursor + 2]! & 0x02) !== 0;
      const isOversize = rawPcmBytes > 0 && size > rawPcmBytes;
      const isMultiElement = multiChannel && tag !== 1;
      if (isEscape || tag === 4 || tag === 6 || isOversize || isMultiElement) candidates.push(i);
    }
    cursor += size;
  }
  return candidates;
}

/** 按样本原地执行 FairPlay AES-128-CBC 解密：16 字节对齐前缀解密，不足一块的尾部保持明文 */
export function decryptAppleFragment(
  payload: Uint8Array,
  sizes: readonly number[],
  key: Uint8Array,
  iv: Uint8Array,
): void {
  let cursor = 0;
  for (const size of sizes) {
    const aligned = size & ~15;
    if (aligned > 0) {
      const cipher = payload.subarray(cursor, cursor + aligned);
      const decipher = createDecipheriv('aes-128-cbc', key, iv);
      decipher.setAutoPadding(false);
      const head = decipher.update(cipher);
      const tail = decipher.final();
      head.copy(payload, cursor);
      if (tail.length > 0) tail.copy(payload, cursor + head.length);
    }
    cursor += size;
  }
}
