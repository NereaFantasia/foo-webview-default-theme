/**
 * 读取 TIFF 扫描件。只读取第一个目录，支持 8 位、按像素交错、按条带存储的 RGB 与灰度图像。
 * 支持的压缩方式为未压缩、LZW、Deflate 与新式 JPEG。JPEG 条带与共用的表拼接后由浏览器解码，其余在此解码为像素
 */

/** 各字段类型中每个值占用的字节数 */
const TYPE_BYTES: Readonly<Record<number, number>> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
  13: 4,
};

const TAG = {
  width: 256,
  height: 257,
  bits: 258,
  compression: 259,
  photometric: 262,
  stripOffsets: 273,
  samples: 277,
  rowsPerStrip: 278,
  stripCounts: 279,
  planar: 284,
  predictor: 317,
  tileWidth: 322,
  jpegTables: 347,
} as const;

const NONE = 1;
const LZW = 5;
const JPEG = 7;
const DEFLATE = [8, 32946];
/** 色彩类型：两种灰度（分别以 0 为白、以 0 为黑）、RGB 与 YCbCr */
const WHITE_IS_ZERO = 0;
const BLACK_IS_ZERO = 1;
const RGB = 2;
const YCBCR = 6;

export interface TiffImage {
  readonly width: number;
  readonly height: number;
  readonly compression: number;
  readonly photometric: number;
  /** 每个像素的通道数。不读取额外的通道，如不透明度 */
  readonly samples: number;
  /** 为 2 时，每行按通道存储与左侧像素的差值 */
  readonly predictor: number;
  readonly rowsPerStrip: number;
  /** 各条带在文件中的起始位置与字节数 */
  readonly strips: readonly (readonly [number, number])[];
  /** JPEG 条带共用的量化表与哈夫曼表，格式为以 SOI 开头、EOI 结尾的 JPEG 数据 */
  readonly tables: Uint8Array | null;
}

interface Field {
  readonly type: number;
  readonly count: number;
  /** 值在缓冲中的位置 */
  readonly at: number;
}

/** 字节序与第一个目录的位置，不是 TIFF 时为 null。不支持 BigTIFF */
function headOf(
  bytes: Uint8Array,
): { readonly little: boolean; readonly directory: number } | null {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const little = order === 0x4949;
  if (view.getUint16(2, little) !== 42) return null;
  return { little, directory: view.getUint32(4, little) };
}

/** 从 `bytes` 的 `at` 处读取一个目录。值超出缓冲时仍记录其位置，读取值时再检查 */
function fieldsAt(bytes: Uint8Array, at: number, little: boolean): Map<number, Field> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (at + 2 > bytes.length) return null;
  const count = view.getUint16(at, little);
  if (at + 2 + count * 12 > bytes.length) return null;
  const fields = new Map<number, Field>();
  for (let k = 0; k < count; k++) {
    const entry = at + 2 + k * 12;
    const type = view.getUint16(entry + 2, little);
    const values = view.getUint32(entry + 4, little);
    const size = (TYPE_BYTES[type] ?? 0) * values;
    const where = size <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
    fields.set(view.getUint16(entry, little), { type, count: values, at: where });
  }
  return fields;
}

/** 字段中的整数值（BYTE、SHORT、LONG）。字段不存在或值不在缓冲中时为空 */
function numbersOf(bytes: Uint8Array, field: Field | undefined, little: boolean): number[] {
  if (!field) return [];
  const width = field.type === 3 ? 2 : field.type === 4 ? 4 : field.type === 1 ? 1 : 0;
  if (width === 0 || field.at + width * field.count > bytes.length) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: field.count }, (_, k) => {
    const at = field.at + k * width;
    return width === 2
      ? view.getUint16(at, little)
      : width === 4
        ? view.getUint32(at, little)
        : (bytes[at] ?? 0);
  });
}

/** 第一个目录在文件中的位置，不是 TIFF 时为 null */
export const tiffDirectoryOf = (head: Uint8Array) => headOf(head)?.directory ?? null;

/** 读取图片的宽高，只需要文件头与第一个目录。目录不在 `head` 中时，通过 `directory` 传入从目录起始处读取的字节 */
export function tiffSize(
  head: Uint8Array,
  directory?: Uint8Array,
): { readonly width: number; readonly height: number } | null {
  const found = headOf(head);
  if (!found) return null;
  const bytes = directory ?? head;
  const fields = fieldsAt(bytes, directory ? 0 : found.directory, found.little);
  if (!fields) return null;
  const [width = 0] = numbersOf(bytes, fields.get(TAG.width), found.little);
  const [height = 0] = numbersOf(bytes, fields.get(TAG.height), found.little);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** 读取第一个目录。不支持其布局或压缩方式时为 null */
export function readTiff(bytes: Uint8Array): TiffImage | null {
  const found = headOf(bytes);
  const fields = found && fieldsAt(bytes, found.directory, found.little);
  if (!found || !fields) return null;
  const get = (tag: number) => numbersOf(bytes, fields.get(tag), found.little);
  const [width = 0] = get(TAG.width);
  const [height = 0] = get(TAG.height);
  const [compression = NONE] = get(TAG.compression);
  const [photometric = -1] = get(TAG.photometric);
  const [samples = 1] = get(TAG.samples);
  const [rowsPerStrip = height] = get(TAG.rowsPerStrip);
  const [planar = 1] = get(TAG.planar);
  const [predictor = 1] = get(TAG.predictor);
  const bits = get(TAG.bits);
  const offsets = get(TAG.stripOffsets);
  const counts = get(TAG.stripCounts);
  // 浏览器将三通道的 JPEG 视为 YCbCr 转换颜色，因此只接受 YCbCr 与灰度的 JPEG 条带
  const color =
    compression === JPEG
      ? photometric === YCBCR || photometric === BLACK_IS_ZERO
      : photometric === RGB
        ? samples >= 3
        : photometric === WHITE_IS_ZERO || photometric === BLACK_IS_ZERO;
  const coded =
    compression === NONE ||
    compression === LZW ||
    compression === JPEG ||
    DEFLATE.includes(compression);
  if (
    width <= 0 ||
    height <= 0 ||
    rowsPerStrip <= 0 ||
    fields.has(TAG.tileWidth) ||
    planar !== 1 ||
    bits.length === 0 ||
    bits.some((bit) => bit !== 8) ||
    predictor > 2 ||
    !color ||
    !coded ||
    offsets.length === 0 ||
    offsets.length !== counts.length
  )
    return null;
  const strips = offsets.map((offset, k): [number, number] => [offset, counts[k] ?? 0]);
  if (strips.some(([offset, length]) => offset + length > bytes.length)) return null;
  const table = fields.get(TAG.jpegTables);
  return {
    width,
    height,
    compression,
    photometric,
    samples,
    predictor,
    rowsPerStrip,
    strips,
    tables:
      table && table.at + table.count <= bytes.length
        ? bytes.subarray(table.at, table.at + table.count)
        : null,
  };
}

/**
 * TIFF 的 LZW 解码。码长从 9 位开始，高位在前，码表距当前码长的容量还差一个码时加长一位。256 为清表，257 为结束。
 * 解出 `expected` 字节后停止，码流损坏时返回已解出的部分
 */
export function lzwDecode(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Int32Array(4096);
  for (let code = 0; code < 256; code++) {
    suffix[code] = first[code] = code;
    length[code] = 1;
  }
  let written = 0;
  let next = 258;
  let width = 9;
  let previous = -1;
  let buffer = 0;
  let bits = 0;
  let at = 0;
  const write = (code: number) => {
    const size = length[code] ?? 0;
    for (let k = size - 1, walk = code; k >= 0; k--, walk = prefix[walk] ?? 0) {
      if (written + k < expected) out[written + k] = suffix[walk] ?? 0;
    }
    written += size;
  };
  while (written < expected) {
    while (bits < width && at < input.length) {
      buffer = ((buffer << 8) | (input[at++] ?? 0)) & 0xffffff;
      bits += 8;
    }
    if (bits < width) break;
    bits -= width;
    const code = (buffer >>> bits) & ((1 << width) - 1);
    if (code === 257) break;
    if (code === 256) {
      next = 258;
      width = 9;
      previous = -1;
      continue;
    }
    if (previous < 0) {
      if (code > 255) break;
      write(code);
      previous = code;
      continue;
    }
    if (code > next) break;
    // 码尚未进入码表时（cScSc 情形），对应上一段与其首字节的拼接
    const head = code < next ? (first[code] ?? 0) : (first[previous] ?? 0);
    if (next < 4096) {
      prefix[next] = previous;
      suffix[next] = head;
      first[next] = first[previous] ?? 0;
      length[next] = (length[previous] ?? 0) + 1;
      next++;
    }
    write(code);
    previous = code;
    if (next + 1 >= 1 << width && width < 12) width++;
  }
  return written >= expected ? out : out.subarray(0, written);
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 将未压缩、LZW 与 Deflate 的条带解码为 RGBA。条带数据不足时为 null */
export async function tiffPixels(
  image: TiffImage,
  bytes: Uint8Array,
): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
  const { width, height, samples, rowsPerStrip, photometric } = image;
  const rowBytes = width * samples;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (const [k, [offset, length]] of image.strips.entries()) {
    const top = k * rowsPerStrip;
    if (top >= height) break;
    const rows = Math.min(rowsPerStrip, height - top);
    const raw = bytes.subarray(offset, offset + length);
    const data =
      image.compression === LZW
        ? lzwDecode(raw, rows * rowBytes)
        : image.compression === NONE
          ? raw.slice()
          : await inflate(raw);
    if (data.length < rows * rowBytes) return null;
    for (let row = 0; row < rows; row++) {
      const line = row * rowBytes;
      if (image.predictor === 2) {
        for (let x = samples; x < rowBytes; x++)
          data[line + x] = ((data[line + x] ?? 0) + (data[line + x - samples] ?? 0)) & 0xff;
      }
      let target = (top + row) * width * 4;
      for (let x = 0; x < rowBytes; x += samples, target += 4) {
        const value = data[line + x] ?? 0;
        if (photometric === RGB) {
          rgba[target] = value;
          rgba[target + 1] = data[line + x + 1] ?? 0;
          rgba[target + 2] = data[line + x + 2] ?? 0;
        } else {
          const gray = photometric === WHITE_IS_ZERO ? 255 - value : value;
          rgba[target] = rgba[target + 1] = rgba[target + 2] = gray;
        }
        rgba[target + 3] = 255;
      }
    }
  }
  return rgba;
}

/** 将新式 JPEG 的各条带分别与共用的表拼接为完整的 JPEG。拼接时去除表末尾的 EOI 与条带开头的 SOI */
export function jpegStrips(image: TiffImage, bytes: Uint8Array): Uint8Array<ArrayBuffer>[] {
  const { tables } = image;
  const joinable =
    tables !== null &&
    tables.length >= 4 &&
    tables[tables.length - 2] === 0xff &&
    tables[tables.length - 1] === 0xd9;
  return image.strips.map(([offset, length]) => {
    const strip = bytes.subarray(offset, offset + length);
    if (!joinable || strip[0] !== 0xff || strip[1] !== 0xd8) return strip.slice();
    const merged = new Uint8Array(tables.length - 2 + strip.length - 2);
    merged.set(tables.subarray(0, tables.length - 2));
    merged.set(strip.subarray(2), tables.length - 2);
    return merged;
  });
}
