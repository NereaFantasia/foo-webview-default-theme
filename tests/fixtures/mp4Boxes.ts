/** 拼装与查找 MP4 盒子，供合成媒体文件的用例使用 */
export const u32 = (values: readonly number[]): Uint8Array => {
  const buf = new Uint8Array(values.length * 4);
  const view = new DataView(buf.buffer);
  values.forEach((v, i) => view.setUint32(i * 4, v >>> 0));
  return buf;
};

export function box(type: string, ...parts: readonly Uint8Array[]): Uint8Array {
  const size = 8 + parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const fullBox = (
  type: string,
  version: number,
  flags: number,
  ...parts: readonly Uint8Array[]
) => box(type, u32([((version & 0xff) << 24) | (flags & 0xffffff)]), ...parts);

export function findTopBox(bytes: Uint8Array, type: string): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 8 <= bytes.length;) {
    const size = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (name === type) return bytes.subarray(at, at + size);
    at += size;
  }
  return null;
}

/** `path` 从 `bytes` 这个盒子的子盒开始逐层往下找 */
export function findNestedBox(bytes: Uint8Array, path: readonly string[]): Uint8Array | null {
  let cur: Uint8Array = bytes;
  for (const name of path) {
    const view = new DataView(cur.buffer, cur.byteOffset, cur.byteLength);
    let found: Uint8Array | null = null;
    for (let at = 8; at + 8 <= cur.length;) {
      const size = view.getUint32(at);
      const boxType = String.fromCharCode(...cur.subarray(at + 4, at + 8));
      if (boxType === name) {
        found = cur.subarray(at, at + size);
        break;
      }
      at += size;
    }
    if (!found) return null;
    cur = found;
  }
  return cur;
}

/** 单条 H.264 画面轨的初始化段；`description` 放进样本描述，`extraTrack` 是另加的一条轨 */
export function buildSyntheticVideoInit(
  description = new Uint8Array(),
  extraTrack: Uint8Array = new Uint8Array(),
): Uint8Array {
  const ftyp = box('ftyp', u32([0x69736f35, 0x00000200, 0x69736f36, 0x6d703431]));
  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32([0, 0, 24000, 0, 0x00010000, 0x01000000, 0, 0]),
    new Uint8Array(64),
  );
  const tkhd = fullBox('tkhd', 0, 3, u32([0, 0, 1, 0, 0]), new Uint8Array(60));
  const mdhd = fullBox('mdhd', 0, 0, u32([0, 0, 24000, 0, 0x55c40000]));
  const hdlr = fullBox('hdlr', 0, 0, u32([0, 0x76696465, 0, 0, 0]), new Uint8Array(1));
  const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32([1]), fullBox('url ', 0, 1)));
  const avc1 = box('avc1', new Uint8Array(78), description);
  const stsd = fullBox('stsd', 0, 0, u32([1]), avc1);
  const stbl = box('stbl', stsd);
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', tkhd, mdia);
  const trex = fullBox('trex', 0, 0, u32([1, 1, 1001, 0, 0x01010000]));
  const mvex = box('mvex', trex);
  const moov = box('moov', mvhd, trak, extraTrack, mvex);
  return Buffer.concat([ftyp, moov]);
}

interface RangedFile {
  read(start: number, end: number, signal: AbortSignal): AsyncIterable<Uint8Array>;
}

/**
 * 照播放器的读法取分段 MP4 的第 `index` 片：经 `sidx` 找到它，逐组读到填充为止。
 * `samples` 是画面轨（编号 1）的各个样本，`offsets` 是它们在文件里的位置，`times` 是各组的解码时刻
 */
export async function readVideoSegment(file: RangedFile, index: number, signal: AbortSignal) {
  const bytes = async (start: number, length: number) => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of file.read(start, start + length - 1, signal)) chunks.push(chunk);
    return Buffer.concat(chunks);
  };
  const header = async (at: number) => {
    const head = await bytes(at, 8);
    return { size: head.readUInt32BE(0), type: head.toString('latin1', 4) };
  };
  let at = 0;
  for (let next = await header(at); ; next = await header(at)) {
    const sidx = next.type === 'sidx' ? await bytes(at, next.size) : null;
    at += next.size;
    if (!sidx) continue;
    for (let i = 0; i < index; i += 1) at += sidx.readUInt32BE(32 + i * 12);
    break;
  }
  const samples: Buffer[] = [];
  const offsets: number[] = [];
  const times: number[] = [];
  for (let next = await header(at); next.type !== 'free'; next = await header(at)) {
    const moof = next.type === 'moof' ? await bytes(at, next.size) : null;
    for (let from = 8; moof && from < moof.length; from += moof.readUInt32BE(from)) {
      if (moof.toString('latin1', from + 4, from + 8) !== 'traf') continue;
      const end = from + moof.readUInt32BE(from);
      for (let box = from + 8; box < end; box += moof.readUInt32BE(box)) {
        const type = moof.toString('latin1', box + 4, box + 8);
        if (type === 'tfhd' && moof.readUInt32BE(box + 12) !== 1) throw new Error('多出一条轨');
        if (type === 'senc') throw new Error('留着加密参数');
        if (type === 'tfdt') times.push(moof.readUInt32BE(box + 12));
        if (type !== 'trun') continue;
        const flags = moof.readUInt32BE(box + 8) & 0xffffff;
        const stride = [0x100, 0x200, 0x400, 0x800].filter((flag) => flags & flag).length * 4;
        let offset = at + moof.readUInt32BE(box + 16);
        for (let i = 0; i < moof.readUInt32BE(box + 12); i += 1) {
          const size = moof.readUInt32BE(box + 20 + i * stride + (flags & 0x100 ? 4 : 0));
          samples.push(await bytes(offset, size));
          offsets.push(offset);
          offset += size;
        }
      }
    }
    at += next.size;
  }
  return { samples, offsets, times };
}
