/** E-AC3 帧的同步字 */
const SYNC = [0x0b, 0x77] as const;
/** 判断基本流时要见到带标记的帧数：视频数据里偶然出现的同步字不会连着凑出两帧 */
const FRAMES_NEEDED = 2;

class Bits {
  private readonly bytes: Uint8Array;
  private at: number;
  constructor(bytes: Uint8Array, byte: number) {
    this.bytes = bytes;
    this.at = byte * 8;
  }
  /** 越过末尾的位读作 0 */
  read(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i += 1, this.at += 1)
      value = value * 2 + (((this.bytes[this.at >> 3] ?? 0) >> (7 - (this.at & 7))) & 1);
    return value;
  }
  /** 读一位，为 1 时跳过它引出的 `count` 位 */
  skipIf(count: number): void {
    if (this.read(1)) this.read(count);
  }
}

/** 扩展标记（ETSI TS 103 420 的 `flag_ec3_extension_type_a`）与对象复杂度，MP4 与帧头里的写法相同 */
function readsExtension(bits: Bits): boolean {
  const flag = bits.read(8) & 1;
  const complexity = bits.read(8);
  return flag === 1 && complexity >= 1 && complexity <= 16;
}

/** `at` 指向 MP4 `dec3` 盒的类型字段，标记在各子流说明之后 */
function markedConfig(bytes: Uint8Array, at: number): boolean {
  const end = at - 4 + new Bits(bytes, at - 4).read(32);
  if (end > bytes.length) return false;
  const bits = new Bits(bytes, at + 4);
  bits.read(13);
  let used = 2;
  for (let left = bits.read(3) + 1; left > 0; left -= 1) {
    bits.read(19);
    const dependents = bits.read(4);
    bits.read(dependents > 0 ? 9 : 1);
    used += dependents > 0 ? 4 : 3;
  }
  return end - (at + 4) - used >= 2 && readsExtension(bits);
}

/** `at` 指向同步字。只认 JOC 用到的帧：独立子流、48 kHz、六个块、五个全频声道 */
function markedFrame(bytes: Uint8Array, at: number): boolean {
  const bits = new Bits(bytes, at + 2);
  if (bits.read(2) !== 0) return false;
  bits.read(14);
  if (bits.read(4) !== 0b0011 || bits.read(3) !== 7) return false;
  const lfe = bits.read(1);
  if (bits.read(5) !== 16) return false;
  bits.read(5);
  bits.skipIf(8);
  if (bits.read(1)) {
    // 混音元数据
    bits.read(14);
    if (lfe) bits.skipIf(5);
    bits.skipIf(6);
    bits.skipIf(6);
    const kind = bits.read(2);
    if (kind === 1) bits.read(5);
    else if (kind === 2) bits.read(12);
    else if (kind === 3) bits.read(8 * (bits.read(5) + 2));
    if (bits.read(1)) for (let block = 0; block < 6; block += 1) bits.skipIf(5);
  }
  if (bits.read(1)) {
    // 节目信息元数据
    bits.read(7);
    bits.skipIf(8);
    bits.read(1);
  }
  return bits.read(1) === 1 && bits.read(6) >= 1 && readsExtension(bits);
}

/**
 * 文件开头的一段里有没有杜比全景声（E-AC3 JOC）的标记。封装格式不限：先找 MP4 的 `dec3` 盒，没有时查
 * E-AC3 帧头。返回 false 也可能是编码器没写标记，或标记不在这一段里
 */
export function hasJocMarker(head: Uint8Array): boolean {
  let frames = 0;
  for (let at = 0; at + 4 <= head.length; at += 1) {
    const isConfig =
      head[at] === 0x64 && head[at + 1] === 0x65 && head[at + 2] === 0x63 && head[at + 3] === 0x33;
    if (isConfig && at >= 4 && markedConfig(head, at)) return true;
    if (head[at] !== SYNC[0] || head[at + 1] !== SYNC[1] || !markedFrame(head, at)) continue;
    frames += 1;
    if (frames === FRAMES_NEEDED) return true;
  }
  return false;
}
