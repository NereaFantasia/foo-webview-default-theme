import { describe, expect, it } from 'vitest';
import { imageSize } from '../../../../src/immersive/jewel-case/scanArt.ts';
import {
  jpegStrips,
  readTiff,
  tiffDirectoryOf,
  tiffPixels,
  tiffSize,
} from '../../../../src/immersive/jewel-case/tiff.ts';

const bytesOf = (base64: string) => Uint8Array.from(Buffer.from(base64, 'base64'));

/**
 * 由 Pillow（libtiff）写入的 5 × 3 图片，像素由 `small` 生成。LZW 每行一个条带，Deflate 每两行一个条带，两者均使用横向差分预测。
 * libtiff 先写像素，后写目录
 */
const SMALL = {
  raw: 'SUkqAAgAAAAKAAABBAABAAAABQAAAAEBBAABAAAAAwAAAAIBAwADAAAAhgAAAAMBAwABAAAAAQAAAAYBAwABAAAAAgAAABEBBAABAAAAjAAAABUBAwABAAAAAwAAABYBBAABAAAAAwAAABcBBAABAAAALQAAABwBAwABAAAAAQAAAAAAAAAIAAgACAAAAAAyAA1kABqWACfIADQAWgcyWhRkWiGWWi7IWjsAtA4ytBtktCiWtDXItEI=',
  lzw: 'SUkqADIAAACAACBDIAA2CQaCweAggAALQHGQABsFg8GhEBCAABaA4ZAAGwWDwaEQEAALAAABAwABAAAABQAAAAEBAwABAAAAAwAAAAIBAwADAAAAvAAAAAMBAwABAAAABQAAAAYBAwABAAAAAgAAABEBBAADAAAAyAAAABUBAwABAAAAAwAAABYBAwABAAAAAQAAABcBAwADAAAAwgAAABwBAwABAAAAAQAAAD0BAwABAAAAAgAAAAAAAAAIAAgACAANAA4ADgAIAAAAFQAAACMAAAA=',
  deflate:
    'SUkqACwAAAB4nGNgYDBi4IUjhih2ZC4AIh0CWnicY9jCZ8TAC0cAEZcBvwALAAABAwABAAAABQAAAAEBAwABAAAAAwAAAAIBAwADAAAAtgAAAAMBAwABAAAACAAAAAYBAwABAAAAAgAAABEBBAACAAAAvAAAABUBAwABAAAAAwAAABYBAwABAAAAAgAAABcBAwACAAAAFAAPABwBAwABAAAAAQAAAD0BAwABAAAAAgAAAAAAAAAIAAgACAAIAAAAHAAAAA==',
} as const;
const small = (x: number, y: number) => [(x * 50) % 256, (y * 90) % 256, (x * 13 + y * 7) % 256];

/** 由 Pillow 写入的 40 × 24 图片，采用不带预测的 LZW，像素由 `mid` 生成。码表长度依次超过 511、1023 与 2047，码长增加到 12 位 */
const MID =
  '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';
const mid = (x: number, y: number) => [
  (x * 37 + y * 11) % 256,
  (x * x + 3 * y) % 256,
  (x * y * 5 + 17) % 256,
];

function expected(width: number, height: number, pixel: (x: number, y: number) => number[]) {
  const out: number[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.push(...pixel(x, y), 255);
  return out;
}

async function decode(base64: string) {
  const bytes = bytesOf(base64);
  const image = readTiff(bytes);
  if (!image) throw new Error('读不出目录');
  return Array.from((await tiffPixels(image, bytes)) ?? []);
}

describe('TIFF 解成像素', () => {
  it.each(['raw', 'lzw', 'deflate'] as const)('%s：多条带、带预测的也解得对', async (name) => {
    expect(await decode(SMALL[name])).toEqual(expected(5, 3, small));
  });

  it('LZW 的码长随码表变长', async () => {
    expect(await decode(MID)).toEqual(expected(40, 24, mid));
  });
});

describe('TIFF 的尺寸', () => {
  it('目录在文件头里时直接读出', () => {
    expect(imageSize(bytesOf(SMALL.raw))).toEqual({ width: 5, height: 3 });
  });

  it('目录在文件末尾、不在文件头里时，另读从目录起的一段', () => {
    const file = bytesOf(SMALL.lzw);
    const head = file.subarray(0, 16);
    expect(imageSize(head)).toBeNull();
    const at = tiffDirectoryOf(head) ?? 0;
    expect(at).toBeGreaterThanOrEqual(head.length);
    expect(tiffSize(head, file.subarray(at))).toEqual({ width: 5, height: 3 });
  });

  it('大端序的文件也读得出', () => {
    // 大端序标记 MM、标识 42，目录从第 8 字节开始。包含两个字段：宽为 7（SHORT），高为 9（LONG）
    const file = Uint8Array.of(
      0x4d,
      0x4d,
      0,
      42,
      0,
      0,
      0,
      8,
      0,
      2,
      1,
      0,
      0,
      3,
      0,
      0,
      0,
      1,
      0,
      7,
      0,
      0,
      1,
      1,
      0,
      4,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      9,
      0,
      0,
      0,
      0,
    );
    expect(imageSize(file)).toEqual({ width: 7, height: 9 });
  });
});

it('JPEG 条带拼上共用的表：去掉表的 EOI 与条带的 SOI 再相接', () => {
  const tables = Uint8Array.of(0xff, 0xd8, 0xff, 0xdb, 0xff, 0xd9);
  const file = Uint8Array.of(0xff, 0xd8, 0xff, 0xda, 1, 0xff, 0xd9);
  const image = {
    width: 1,
    height: 1,
    compression: 7,
    photometric: 6,
    samples: 3,
    predictor: 1,
    rowsPerStrip: 1,
    strips: [[0, file.length]] as const,
    tables,
  };
  expect(jpegStrips(image, file).map((strip) => Array.from(strip))).toEqual([
    [0xff, 0xd8, 0xff, 0xdb, 0xff, 0xda, 1, 0xff, 0xd9],
  ]);
});
