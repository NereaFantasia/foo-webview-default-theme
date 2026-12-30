// 更新内容里的图片：读出尺寸与哈希，写成发布后的地址
//
// 图片统一放在 CNB 的 changelog-images 发行版上，文件名取自内容的哈希：内容相同的图片只传一次，
// 换图就换地址，已发布的版本仍取得到旧图

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DOWNLOAD_BASE } from './manifests.mjs';

export const IMAGES_TAG = 'changelog-images';
/** 构建输出目录里放图片的子目录 */
export const IMAGES_DIR = 'images';
const ROOT = new URL('../../', import.meta.url);

/** WebP 画布的宽高，动图与静态图都认 @param {Buffer} bytes */
export function webpSize(bytes) {
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP')
    return null;
  switch (bytes.toString('latin1', 12, 16)) {
    case 'VP8X':
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    case 'VP8L': {
      const bits = bytes.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8 ':
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    default:
      return null;
  }
}

/** 仓库里的一张图片 @param {string} path 相对仓库根 */
export function readPicture(path) {
  if (!/^[\w./-]+\.webp$/.test(path) || path.split('/').includes('..'))
    throw new Error(`图片 ${path} 要写成仓库里的相对路径，格式用 webp`);
  /** @type {Buffer} */
  let bytes;
  try {
    bytes = readFileSync(new URL(path, ROOT));
  } catch {
    throw new Error(`读不到图片 ${path}`);
  }
  const size = webpSize(bytes);
  if (!size) throw new Error(`图片 ${path} 不是 WebP`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return {
    bytes,
    picture: {
      url: `${DOWNLOAD_BASE}/${IMAGES_TAG}/${sha256.slice(0, 32)}.webp`,
      size: bytes.length,
      sha256,
      ...size,
    },
  };
}
