import { createDecipheriv } from 'node:crypto';
import {
  MUSIC_VIDEO_SHOT_LIMIT,
  readMusicVideoKeyframes,
  type MusicVideoKeyframe,
  type MusicVideoKeyframes,
} from '../../src/server/musicVideo.ts';
import { StreamFallbackError } from './appleMp4.ts';

interface Box {
  readonly type: string;
  readonly start: number;
  readonly body: number;
  readonly end: number;
}

const SKIPPABLE_LEADING_BOXES = new Set(['styp', 'sidx', 'free', 'skip', 'prft', 'emsg']);
/** PIFF UUID senc 的 16 字节标识：`a2394f52-5a9b-4f14-a244-6c427c648df4` */
const PIFF_SENC_UUID = Uint8Array.from([
  0xa2, 0x39, 0x4f, 0x52, 0x5a, 0x9b, 0x4f, 0x14, 0xa2, 0x44, 0x6c, 0x42, 0x7c, 0x64, 0x8d, 0xf4,
]);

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

function handlerOf(bytes: Uint8Array, trak: Box): string {
  const hdlr = child(bytes, child(bytes, trak, 'mdia'), 'hdlr');
  if (hdlr.end - hdlr.body < 12) throw new StreamFallbackError('truncated hdlr box');
  return String.fromCharCode(...bytes.subarray(hdlr.body + 8, hdlr.body + 12));
}

/** 剥离加密信息后的视频初始化段结构，用来拼装成片的开头 */
export interface AppleVideoInit {
  readonly ftyp: Uint8Array;
  readonly mvhd: Uint8Array;
  readonly tkhd: Uint8Array;
  readonly edts: Uint8Array | null;
  readonly mdhd: Uint8Array;
  readonly hdlr: Uint8Array;
  readonly vmhd: Uint8Array;
  readonly dinf: Uint8Array;
  readonly stsd: Uint8Array;
  readonly trackId: number;
  readonly defaults: { readonly duration: number; readonly size: number; readonly flags: number };
}

export function readAppleVideoInit(bytes: Uint8Array): AppleVideoInit {
  const view = viewOf(bytes);
  const ftyp = topLevel(bytes, 'ftyp');
  const moov = topLevel(bytes, 'moov');
  // 部分 MV 另带一条隐藏字幕轨，成片只留画面
  const traks = [...boxes(bytes, moov.body, moov.end)].filter(
    (item) => item.type === 'trak' && handlerOf(bytes, item) === 'vide',
  );
  if (traks.length !== 1) throw new StreamFallbackError('expected single video track');
  const trak = traks[0]!;
  const tkhd = child(bytes, trak, 'tkhd');
  const edts = findChild(bytes, trak, 'edts');
  const mdia = child(bytes, trak, 'mdia');
  const mdhd = child(bytes, mdia, 'mdhd');
  const hdlr = child(bytes, mdia, 'hdlr');
  const minf = child(bytes, mdia, 'minf');
  const vmhd = child(bytes, minf, 'vmhd');
  const dinf = child(bytes, minf, 'dinf');
  const stbl = child(bytes, minf, 'stbl');
  const stsd = child(bytes, stbl, 'stsd');
  const trackId = view.getUint32(tkhd.body + (bytes[tkhd.body] === 1 ? 20 : 12));
  let defaults = { duration: 0, size: 0, flags: 0 };
  const mvex = findChild(bytes, moov, 'mvex');
  if (mvex) {
    for (const box of boxes(bytes, mvex.body, mvex.end)) {
      if (box.type === 'trex' && view.getUint32(box.body + 4) === trackId) {
        defaults = {
          duration: view.getUint32(box.body + 12),
          size: view.getUint32(box.body + 16),
          flags: view.getUint32(box.body + 20),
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
    vmhd: copy(vmhd),
    dinf: copy(dinf),
    stsd: copy(stsd),
    trackId,
    defaults,
  };
}

/** 单个视频样本的明文/密文子样本区间表，按 `[clear0, protected0, clear1, protected1, ...]` 平铺存储 */
export type VideoSubSamples = Uint32Array;

/**
 * 一组 `moof` 与 `mdat` 的样本表与加密参数，各偏移都从所给字节的开头算起。`dataStart` 是第一个画面样本的位置，
 * `sampleBytes` 只计画面样本
 */
export interface AppleVideoFragment {
  /** `moof` 的开头，前面可能还有 `styp`、`sidx` */
  readonly start: number;
  /** `mdat` 的结尾，分片里还有下一组时从这里接着解析 */
  readonly end: number;
  /** `tfdt` 给的解码时刻，媒体时间刻度；没有时为 null */
  readonly decodeTime: number | null;
  readonly dataStart: number;
  readonly sampleBytes: number;
  /** 画面样本的各个连续区段，起点相对 `dataStart`、升序。隐藏字幕的样本夹在画面中间时多于一段 */
  readonly spans: readonly { readonly start: number; readonly length: number }[];
  readonly sizes: readonly number[];
  readonly durations: readonly number[];
  readonly compositionOffsets: readonly number[];
  readonly hasCompositionOffsets: boolean;
  readonly syncFlags: readonly boolean[];
  readonly sampleDescriptionIndex: number | null;
  readonly subsamples: readonly (VideoSubSamples | null)[] | null;
  readonly sampleIVs: readonly Uint8Array[] | null;
}

/** 把一组里的画面样本紧接着排好交给 `rewrite` 原地改写，再放回原处。`group` 从 `moof` 开始 */
export function rewriteAppleVideoSamples(
  group: Uint8Array,
  { start, dataStart, spans, sampleBytes }: AppleVideoFragment,
  rewrite: (samples: Uint8Array) => void,
): void {
  const data = group.subarray(dataStart - start);
  if (spans.length === 1) return rewrite(data.subarray(0, sampleBytes));
  const samples = new Uint8Array(sampleBytes);
  let at = 0;
  for (const span of spans) {
    samples.set(data.subarray(span.start, span.start + span.length), at);
    at += span.length;
  }
  rewrite(samples);
  at = 0;
  for (const span of spans) {
    data.set(samples.subarray(at, at + span.length), span.start);
    at += span.length;
  }
}

const FREE = Uint8Array.from([0x66, 0x72, 0x65, 0x65]);
/** 解密后不再成立的加密参数 */
const ENCRYPTION_BOXES = new Set(['senc', 'saiz', 'saio', 'sbgp', 'sgpd', 'uuid']);

/**
 * 让一组画面能独立播放：加密参数与其他轨改成 `free`，盒子大小与各处偏移都不变。
 * 解码时刻减去 `epoch`，成片从零开始
 */
export function cleanAppleVideoMoof(group: Uint8Array, trackId: number, epoch: number): void {
  const view = viewOf(group);
  const drop = (box: Box) => group.set(FREE, box.start + 4);
  const moof = topLevel(group, 'moof');
  for (const item of boxes(group, moof.body, moof.end)) {
    if (item.type === 'pssh') drop(item);
    if (item.type !== 'traf') continue;
    const tfhd = child(group, item, 'tfhd');
    if (view.getUint32(tfhd.body + 4) !== trackId) {
      drop(item);
      continue;
    }
    // 初始化段里的样本描述已合并成一条
    if (view.getUint32(tfhd.body) & 0x2) view.setUint32(tfhd.body + 8, 1);
    for (const part of boxes(group, item.body, item.end)) {
      if (ENCRYPTION_BOXES.has(part.type)) drop(part);
      if (part.type !== 'tfdt' || !epoch) continue;
      if (group[part.body] === 1)
        view.setBigUint64(part.body + 4, view.getBigUint64(part.body + 4) - BigInt(epoch));
      else view.setUint32(part.body + 4, view.getUint32(part.body + 4) - epoch);
    }
  }
}

function isPiffSenc(bytes: Uint8Array, box: Box): boolean {
  if (box.type !== 'uuid' || box.end - box.body < 16) return false;
  for (let i = 0; i < 16; i += 1) {
    if (bytes[box.body + i] !== PIFF_SENC_UUID[i]) return false;
  }
  return true;
}

function parseSencBox(
  bytes: Uint8Array,
  traf: Box,
  sampleCount: number,
  perSampleIVSize: number,
): {
  readonly subsamples: readonly (VideoSubSamples | null)[] | null;
  readonly sampleIVs: readonly Uint8Array[] | null;
} {
  let sencBody = -1;
  let sencEnd = -1;
  for (const box of boxes(bytes, traf.body, traf.end)) {
    if (box.type === 'senc') {
      sencBody = box.body;
      sencEnd = box.end;
      break;
    }
    if (isPiffSenc(bytes, box)) {
      sencBody = box.body + 16;
      sencEnd = box.end;
      break;
    }
  }
  if (sencBody < 0) return { subsamples: null, sampleIVs: null };
  if (sencEnd - sencBody < 8) throw new StreamFallbackError('truncated senc box');
  const view = viewOf(bytes);
  const flags = view.getUint32(sencBody) & 0xffffff;
  const count = view.getUint32(sencBody + 4);
  if (count === 0) return { subsamples: null, sampleIVs: null };
  if (count !== sampleCount) throw new StreamFallbackError('senc sample count mismatch');
  const hasSubSamples = (flags & 0x2) !== 0;
  let at = sencBody + 8;
  const sampleIVs: Uint8Array[] | null = perSampleIVSize > 0 ? [] : null;
  const subsamples: (VideoSubSamples | null)[] | null = hasSubSamples ? [] : null;
  for (let i = 0; i < count; i += 1) {
    if (perSampleIVSize > 0) {
      if (at + perSampleIVSize > sencEnd) throw new StreamFallbackError('truncated senc iv');
      sampleIVs!.push(bytes.slice(at, at + perSampleIVSize));
      at += perSampleIVSize;
    }
    if (hasSubSamples) {
      if (at + 2 > sencEnd) throw new StreamFallbackError('truncated senc subsample count');
      const subCount = view.getUint16(at);
      at += 2;
      if (at + subCount * 6 > sencEnd) throw new StreamFallbackError('truncated senc subsamples');
      if (subCount === 0) {
        subsamples!.push(null);
      } else {
        const flat = new Uint32Array(subCount * 2);
        for (let j = 0; j < subCount; j += 1) {
          flat[j * 2] = view.getUint16(at);
          flat[j * 2 + 1] = view.getUint32(at + 2);
          at += 6;
        }
        subsamples!.push(flat);
      }
    }
  }
  return { subsamples, sampleIVs };
}

/**
 * 解析 `bytes` 里第一组明文 `moof`（支持前置 `styp`/`sidx`、多 `trun`、B 帧 `ctts`、关键帧标志与 `senc` 子样本表）。
 * `limit` 是分片从这里起还有多少字节。`bytes` 不足完整 `moof` 及紧随的 `mdat` 盒头时返回所需字节数，由调用方补读
 */
export function readAppleVideoMoof(
  init: AppleVideoInit,
  bytes: Uint8Array,
  limit: number,
  perSampleIVSize = 0,
): AppleVideoFragment | number {
  const view = viewOf(bytes);
  let moofStart = 0;
  let moofSize: number;
  for (;;) {
    if (moofStart + 8 > bytes.length) return Math.min(limit, Math.max(4096, moofStart + 64));
    const rawSize = view.getUint32(moofStart);
    let boxSize = rawSize;
    if (rawSize === 1) {
      if (moofStart + 16 > bytes.length) return Math.min(limit, moofStart + 16);
      boxSize = Number(view.getBigUint64(moofStart + 8));
    }
    const type = String.fromCharCode(
      bytes[moofStart + 4]!,
      bytes[moofStart + 5]!,
      bytes[moofStart + 6]!,
      bytes[moofStart + 7]!,
    );
    if (boxSize < 8 || moofStart + boxSize > limit)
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
  // 同时验证紧随 moof 的 mdat 盒头，拦截单分片含多组 moof+mdat 的布局
  if (bytes.length < moofEnd + 8) return Math.min(limit, moofEnd + 16);
  if (String.fromCharCode(...bytes.subarray(moofEnd + 4, moofEnd + 8)) !== 'mdat')
    throw new StreamFallbackError('expected mdat after moof');
  const rawMdatSize = view.getUint32(moofEnd);
  const mdatHdr = rawMdatSize === 1 ? 16 : 8;
  if (rawMdatSize === 1 && bytes.length < moofEnd + 16) return Math.min(limit, moofEnd + 16);
  const mdatSize =
    rawMdatSize === 1
      ? Number(view.getBigUint64(moofEnd + 8))
      : rawMdatSize === 0
        ? limit - moofEnd
        : rawMdatSize;
  const mdatPayloadStart = moofEnd + mdatHdr;
  const mdatEnd = moofEnd + mdatSize;
  if (mdatSize < mdatHdr || mdatEnd > limit) throw new StreamFallbackError('invalid mdat size');

  const moofSlice = bytes.subarray(moofStart, moofEnd);
  const moofView = viewOf(moofSlice);
  const moof = topLevel(moofSlice, 'moof');
  const trafs = [...boxes(moofSlice, moof.body, moof.end)].filter((item) => item.type === 'traf');
  const own = trafs.filter(
    (item) => moofView.getUint32(child(moofSlice, item, 'tfhd').body + 4) === init.trackId,
  );
  if (own.length !== 1) throw new StreamFallbackError('expected single video traf');
  const traf = own[0]!;
  const tfhd = child(moofSlice, traf, 'tfhd');
  const truns = [...boxes(moofSlice, traf.body, traf.end)].filter((item) => item.type === 'trun');
  if (truns.length === 0) throw new StreamFallbackError('missing trun');
  const tfhdFlags = moofView.getUint32(tfhd.body) & 0xffffff;
  // 排在其他轨之后又没写明基准或首个偏移时，画面从前一条轨的数据末尾算起
  if (traf !== trafs[0] && (!(tfhdFlags & 0x20000) || !(moofView.getUint32(truns[0]!.body) & 0x1)))
    throw new StreamFallbackError('implicit traf data base');

  // 写明绝对位置的样本挪动后就对不上了
  if (tfhdFlags & 0x1) throw new StreamFallbackError('absolute data base');
  let at = tfhd.body + 8;
  let sampleDescriptionIndex: number | null = null;
  if (tfhdFlags & 0x2) {
    sampleDescriptionIndex = moofView.getUint32(at);
    at += 4;
  }
  let defaultDuration = init.defaults.duration;
  let defaultSize = init.defaults.size;
  let defaultFlags = init.defaults.flags;
  if (tfhdFlags & 0x8) {
    defaultDuration = moofView.getUint32(at);
    at += 4;
  }
  if (tfhdFlags & 0x10) {
    defaultSize = moofView.getUint32(at);
    at += 4;
  }
  if (tfhdFlags & 0x20) defaultFlags = moofView.getUint32(at);

  const sizes: number[] = [];
  const durations: number[] = [];
  const compositionOffsets: number[] = [];
  const syncFlags: boolean[] = [];
  let hasCompositionOffsets = false;
  const spans: { start: number; length: number }[] = [];
  let dataStart = -1;
  let dataEnd = -1;
  let sampleBytes = 0;

  for (let trunIdx = 0; trunIdx < truns.length; trunIdx += 1) {
    const trun = truns[trunIdx]!;
    const trunVersion = moofSlice[trun.body]!;
    const trunFlags = moofView.getUint32(trun.body) & 0xffffff;
    const count = moofView.getUint32(trun.body + 4);
    at = trun.body + 8;
    const hasDataOffset = (trunFlags & 0x1) !== 0;
    let dataOffset = 0;
    if (hasDataOffset) {
      dataOffset = moofView.getInt32(at);
      at += 4;
    }
    const hasFirstFlags = (trunFlags & 0x4) !== 0;
    let firstSampleFlags = defaultFlags;
    if (hasFirstFlags) {
      firstSampleFlags = moofView.getUint32(at);
      at += 4;
    }
    const stride = [0x100, 0x200, 0x400, 0x800].filter((flag) => trunFlags & flag).length * 4;
    if (count === 0 || count > limit || at + count * stride > trun.end)
      throw new StreamFallbackError('invalid trun sample table');

    const trunStart = hasDataOffset
      ? moofStart + dataOffset
      : trunIdx === 0
        ? mdatPayloadStart
        : dataEnd;
    if (trunIdx === 0) dataStart = trunStart;
    else if (trunStart < dataEnd) throw new StreamFallbackError('out-of-order trun payload');
    const before = sampleBytes;

    for (let i = 0; i < count; i += 1, at += stride) {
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
      let flags = i === 0 && hasFirstFlags ? firstSampleFlags : defaultFlags;
      if (trunFlags & 0x400) {
        flags = moofView.getUint32(field);
        field += 4;
      }
      let cts = 0;
      if (trunFlags & 0x800) {
        cts = trunVersion === 0 ? moofView.getUint32(field) : moofView.getInt32(field);
        if (cts !== 0) hasCompositionOffsets = true;
      }
      const isNonSync = (flags & 0x00010000) !== 0;
      const dependsOn = (flags >>> 24) & 0x03;
      const isSync = !isNonSync && dependsOn !== 1;
      durations.push(duration);
      sizes.push(size);
      compositionOffsets.push(cts);
      syncFlags.push(isSync);
      sampleBytes += size;
    }
    const length = sampleBytes - before;
    const last = spans.at(-1);
    if (last && trunStart === dataEnd) last.length += length;
    else spans.push({ start: trunStart - dataStart, length });
    dataEnd = trunStart + length;
  }

  if (dataStart < mdatPayloadStart || dataEnd > mdatEnd)
    throw new StreamFallbackError('sample payload outside mdat');

  const { subsamples, sampleIVs } = parseSencBox(moofSlice, traf, sizes.length, perSampleIVSize);
  const tfdt = findChild(moofSlice, traf, 'tfdt');
  return {
    start: moofStart,
    end: mdatEnd,
    decodeTime: !tfdt
      ? null
      : moofSlice[tfdt.body] === 1
        ? Number(moofView.getBigUint64(tfdt.body + 4))
        : moofView.getUint32(tfdt.body + 4),
    dataStart,
    sampleBytes,
    spans,
    sizes,
    durations,
    compositionOffsets,
    hasCompositionOffsets,
    syncFlags,
    sampleDescriptionIndex,
    subsamples,
    sampleIVs,
  };
}

const u32 = (values: readonly number[]) => {
  const bytes = new Uint8Array(values.length * 4);
  const view = viewOf(bytes);
  for (let i = 0; i < values.length; i += 1) view.setUint32(i * 4, values[i]! >>> 0);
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

const fullBox = (type: string, version: number, ...parts: readonly Uint8Array[]) =>
  makeBox(type, u32([(version & 0xff) << 24]), ...parts);

function withDuration(source: Uint8Array, at0: number, at1: number, duration: number): Uint8Array {
  const bytes = Uint8Array.from(source);
  const view = viewOf(bytes);
  if (bytes[8] === 1) view.setBigUint64(8 + at1, BigInt(duration));
  else view.setUint32(8 + at0, Math.min(duration, 0xffffffff));
  return bytes;
}

const timescaleOf = (header: Uint8Array) =>
  viewOf(header).getUint32(8 + (header[8] === 1 ? 20 : 12));

/** 空编辑补上片头留白，随后的一段给出媒体时间的原点。多段剪接不能用同一个偏移 */
function presentationShift(init: AppleVideoInit): number | null {
  if (!init.edts) return 0;
  const elst = findChild(init.edts, topLevel(init.edts, 'edts'), 'elst');
  if (!elst) return 0;
  const view = viewOf(init.edts);
  const wide = init.edts[elst.body] === 1;
  const count = view.getUint32(elst.body + 4);
  if (count > 2) return null;
  let at = elst.body + 8;
  let shift = 0;
  for (let i = 0; i < count; i++) {
    if (at + (wide ? 20 : 12) > elst.end) return null;
    const duration = wide ? Number(view.getBigUint64(at)) : view.getUint32(at);
    const start = wide ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
    at += wide ? 20 : 12;
    if (view.getUint32(at - 4) !== 0x10000) return null;
    if (start === -1 && i === 0) shift = duration / timescaleOf(init.mvhd);
    else if (start >= 0 && i === count - 1) return shift - start / timescaleOf(init.mdhd);
    else return null;
  }
  return count ? null : 0;
}

/** `offset` 是这一组的 `moof` 在成片里的位置 */
export interface AppleVideoGroup {
  readonly fragment: AppleVideoFragment;
  readonly offset: number;
}

/** 各关键帧在成片里的位置；`groups` 要按顺序给全，`size` 是成片的大小 */
export function appleVideoKeyframes(
  init: AppleVideoInit,
  groups: readonly AppleVideoGroup[],
  size: number,
): MusicVideoKeyframes | null {
  try {
    const { stsd } = init;
    const entries = boxes(stsd, topLevel(stsd, 'stsd').body + 8, stsd.length).next();
    if (entries.done) return null;
    const sample = entries.value;
    if (sample.type !== 'avc1' && sample.type !== 'avc3') return null;
    // 画面样本描述头固定 78 字节，后面才是解码参数盒
    const config = child(stsd, { ...sample, body: sample.body + 78 }, 'avcC');
    if (config.end - config.body < 7 || config.end - config.body > 49152) return null;
    const data = Buffer.from(stsd.subarray(config.body, config.end));
    const scale = timescaleOf(init.mdhd);
    const shift = presentationShift(init);
    if (data[0] !== 1 || !scale || shift === null) return null;
    const frames: MusicVideoKeyframe[] = [];
    let dts = 0;
    for (const { fragment, offset: base } of groups) {
      const { spans } = fragment;
      let span = 0;
      let within = 0;
      for (const [i, bytes] of fragment.sizes.entries()) {
        if (within >= spans[span]!.length) {
          span += 1;
          within = 0;
        }
        if (fragment.syncFlags[i]) {
          if (frames.length === MUSIC_VIDEO_SHOT_LIMIT) return null;
          const pts = dts + (fragment.compositionOffsets[i] ?? 0);
          const time = Math.max(0, pts / scale + shift);
          if (time === 0 && frames.at(-1)?.time === 0) frames.pop();
          const offset = base + fragment.dataStart - fragment.start + spans[span]!.start + within;
          frames.push({ time, offset, size: bytes });
        }
        dts += fragment.durations[i]!;
        within += bytes;
      }
    }
    return readMusicVideoKeyframes({
      codec: `${sample.type}.${data.toString('hex', 1, 4)}`,
      description: data.toString('base64'),
      size,
      frames,
    });
  } catch {
    // 畸形或不支持的样本描述只影响预览
    return null;
  }
}

/** 各片在成片里按这么多字节对齐。Chromium 按 32 KB 的整块请求，起点不对齐会先读到前一片的末尾，白等它下载 */
export const SLOT_ALIGN = 64 * 1024;

/**
 * 分段 MP4 的开头。`moov` 只有轨道参数，`sidx` 列出每片占的字节数与时长（秒），播放器据此直接跳到任一片，
 * 不必先知道每一帧的位置。长度补到 `SLOT_ALIGN` 的整数倍，第一片紧随其后
 */
export function buildAppleVideoHead(
  init: AppleVideoInit,
  slots: readonly { readonly size: number; readonly duration: number }[],
): Uint8Array {
  const scale = timescaleOf(init.mdhd);
  let seconds = 0;
  let ticks = 0;
  const references = slots.flatMap(({ size, duration }) => {
    seconds += duration;
    const from = ticks;
    ticks = Math.round(seconds * scale);
    // 末项表示每片从关键帧开始
    return [size, ticks - from, 0x90000000];
  });
  const movie = Math.round(seconds * timescaleOf(init.mvhd));
  const stbl = makeBox(
    'stbl',
    init.stsd,
    fullBox('stts', 0, u32([0])),
    fullBox('stsc', 0, u32([0])),
    fullBox('stsz', 0, u32([0, 0])),
    fullBox('stco', 0, u32([0])),
  );
  const minf = makeBox('minf', init.vmhd, init.dinf, stbl);
  const mdia = makeBox('mdia', withDuration(init.mdhd, 16, 24, ticks), init.hdlr, minf);
  const tkhd = withDuration(init.tkhd, 20, 28, movie);
  const trak = makeBox('trak', tkhd, ...(init.edts ? [init.edts] : []), mdia);
  const { duration, size, flags } = init.defaults;
  const mvex = makeBox('mvex', fullBox('trex', 0, u32([init.trackId, 1, duration, size, flags])));
  const moov = makeBox('moov', withDuration(init.mvhd, 16, 24, movie), trak, mvex);
  const sidx = fullBox('sidx', 0, u32([init.trackId, scale, 0, 0, slots.length]), u32(references));
  const used = init.ftyp.length + moov.length + sidx.length + 8;
  const filler = makeBox('free', new Uint8Array(SLOT_ALIGN - (used % SLOT_ALIGN)));
  return Uint8Array.from(Buffer.concat([init.ftyp, filler, moov, sidx]));
}

function padIv16(iv: Uint8Array): Uint8Array {
  if (iv.length === 16) return iv;
  const full = new Uint8Array(16);
  full.set(iv.subarray(0, Math.min(iv.length, 16)), 0);
  return full;
}

/**
 * 原地解密一段受保护字节区：当 `cryptBlocks` 与 `skipBlocks` 均大于 0 时按 ISO/IEC 23001-7 CBCS pattern
 * （如 FairPlay 视频的 1:9）拼出密文条带一次调用硬件加速 AES-128-CBC 并写回，数学上与逐条带链式 IV 完全等价
 */
function decryptCbcsRegion(
  region: Uint8Array,
  key: Uint8Array,
  iv: Uint8Array,
  cryptBlocks: number,
  skipBlocks: number,
): void {
  if (region.byteLength < 16) return;
  if (cryptBlocks === 0 || skipBlocks === 0) {
    const aligned = region.byteLength & ~15;
    if (aligned === 0) return;
    const decipher = createDecipheriv('aes-128-cbc', key, iv);
    decipher.setAutoPadding(false);
    const plain = decipher.update(region.subarray(0, aligned));
    const tail = decipher.final();
    region.set(plain, 0);
    if (tail.length > 0) region.set(tail, plain.length);
    return;
  }
  const cryptBytes = cryptBlocks * 16;
  const patternBytes = (cryptBlocks + skipBlocks) * 16;
  let totalEncrypted = 0;
  for (let idx = 0; idx < region.byteLength; idx += patternBytes) {
    const aligned = Math.min(cryptBytes, region.byteLength - idx) & ~15;
    if (aligned === 0) break;
    totalEncrypted += aligned;
  }
  if (totalEncrypted === 0) return;

  const compact = Buffer.allocUnsafe(totalEncrypted);
  let writeAt = 0;
  for (let idx = 0; idx < region.byteLength; idx += patternBytes) {
    const aligned = Math.min(cryptBytes, region.byteLength - idx) & ~15;
    if (aligned === 0) break;
    compact.set(region.subarray(idx, idx + aligned), writeAt);
    writeAt += aligned;
  }
  const decipher = createDecipheriv('aes-128-cbc', key, iv);
  decipher.setAutoPadding(false);
  const plainHead = decipher.update(compact);
  const plainTail = decipher.final();
  const decrypted = plainTail.length > 0 ? Buffer.concat([plainHead, plainTail]) : plainHead;

  let readAt = 0;
  for (let idx = 0; idx < region.byteLength; idx += patternBytes) {
    const aligned = Math.min(cryptBytes, region.byteLength - idx) & ~15;
    if (aligned === 0) break;
    region.set(decrypted.subarray(readAt, readAt + aligned), idx);
    readAt += aligned;
  }
}

export interface CbcsDecryptOptions {
  readonly scheme: 'cbcs' | 'cbc1' | 'cbc2' | 'none';
  readonly cryptByteBlock: number;
  readonly skipByteBlock: number;
}

/** 按样本与 `senc` 子样本表原地解密视频分片载荷，兼容 CBCS pattern（1:9）与 CBC1 跨子样本续链 */
export function decryptAppleVideoFragment(
  payload: Uint8Array,
  fragment: Pick<AppleVideoFragment, 'sizes' | 'subsamples' | 'sampleIVs'>,
  key: Uint8Array,
  defaultIV: Uint8Array,
  options: CbcsDecryptOptions,
): void {
  if (options.scheme === 'none') return;
  const fallbackIV = padIv16(defaultIV);
  const chainSubsamples =
    options.scheme === 'cbc1' && options.cryptByteBlock === 0 && options.skipByteBlock === 0;
  let sampleStart = 0;
  for (let i = 0; i < fragment.sizes.length; i += 1) {
    const size = fragment.sizes[i]!;
    const sample = payload.subarray(sampleStart, sampleStart + size);
    const rawIV = fragment.sampleIVs?.[i];
    const iv = rawIV && rawIV.length > 0 ? padIv16(rawIV) : fallbackIV;
    const subs = fragment.subsamples?.[i] ?? null;

    if (!subs || subs.length === 0) {
      decryptCbcsRegion(sample, key, iv, options.cryptByteBlock, options.skipByteBlock);
    } else if (chainSubsamples && subs.length > 2) {
      // cbc1 规范：同一帧的多个受保护子样本拼成一条连续 CBC 链解密后回填
      let totalProt = 0;
      let cursor = 0;
      for (let j = 0; j < subs.length; j += 2) {
        cursor += subs[j]!;
        const prot = subs[j + 1]!;
        if (cursor + prot > size) throw new StreamFallbackError('cbc1 subsample exceeds sample');
        totalProt += prot;
        cursor += prot;
      }
      const compact = Buffer.allocUnsafe(totalProt);
      let writeAt = 0;
      cursor = 0;
      for (let j = 0; j < subs.length; j += 2) {
        cursor += subs[j]!;
        const prot = subs[j + 1]!;
        compact.set(sample.subarray(cursor, cursor + prot), writeAt);
        writeAt += prot;
        cursor += prot;
      }
      const aligned = totalProt & ~15;
      if (aligned > 0) {
        const decipher = createDecipheriv('aes-128-cbc', key, iv);
        decipher.setAutoPadding(false);
        const head = decipher.update(compact.subarray(0, aligned));
        const tail = decipher.final();
        compact.set(head, 0);
        if (tail.length > 0) compact.set(tail, head.length);
      }
      let readAt = 0;
      cursor = 0;
      for (let j = 0; j < subs.length; j += 2) {
        cursor += subs[j]!;
        const prot = subs[j + 1]!;
        sample.set(compact.subarray(readAt, readAt + prot), cursor);
        readAt += prot;
        cursor += prot;
      }
    } else {
      let cursor = 0;
      for (let j = 0; j < subs.length; j += 2) {
        cursor += subs[j]!;
        const prot = subs[j + 1]!;
        if (cursor + prot > size) throw new StreamFallbackError('cbcs subsample exceeds sample');
        if (prot > 0) {
          decryptCbcsRegion(
            sample.subarray(cursor, cursor + prot),
            key,
            iv,
            options.cryptByteBlock,
            options.skipByteBlock,
          );
        }
        cursor += prot;
      }
    }
    sampleStart += size;
  }
}
