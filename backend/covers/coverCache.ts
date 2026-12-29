import { timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import {
  COVER_CACHE_KEY,
  COVER_ENTRY_BYTES,
  COVER_ETAG,
  COVER_IMAGE_ROUTE,
  COVER_IMAGE_TYPE,
  COVER_LOOKUP_LIMIT,
  type CoverCacheAction,
} from '../../src/server/coverCacheProtocol.ts';
import { openCoverStore } from './coverStore.ts';

function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
}

function cacheKey(value: unknown): string {
  if (typeof value !== 'string' || !COVER_CACHE_KEY.test(value)) throw new Error('缓存键无效');
  return value;
}

function keys(body: unknown): string[] {
  const value = field(body, 'keys');
  if (!Array.isArray(value) || value.length > COVER_LOOKUP_LIMIT) throw new Error('缓存键无效');
  return value.map(cacheKey);
}

function imageBytes(body: unknown): Buffer {
  const data = field(body, 'data');
  const bytes = typeof data === 'string' ? Buffer.from(data, 'base64') : null;
  if (!bytes || bytes.length === 0 || bytes.length > COVER_ENTRY_BYTES)
    throw new Error('图片内容无效');
  return bytes;
}

function matching(text: unknown, pattern: RegExp, message: string): string {
  if (typeof text !== 'string' || !pattern.test(text)) throw new Error(message);
  return text;
}

/** 封面缩略图缓存的请求处理：状态目录里一个 SQLite 文件，请求体已由调用方限长并解析成 JSON */
export function startCoverCache(state: string) {
  const store = openCoverStore(join(state, 'cover-thumbs.v1.sqlite'));
  const readKey = Buffer.from(store.read);
  return {
    request(action: CoverCacheAction, body: unknown): unknown {
      switch (action) {
        case 'lookup':
          return { read: store.read, hits: store.lookup(keys(body)) };
        case 'put':
          store.put(
            cacheKey(field(body, 'key')),
            matching(field(body, 'etag'), COVER_ETAG, 'ETag 无效'),
            matching(field(body, 'type'), COVER_IMAGE_TYPE, '图片类型无效'),
            imageBytes(body),
          );
          return { success: true };
        case 'drop':
          store.drop(cacheKey(field(body, 'key')));
          return { success: true };
        case 'stats':
          return store.stats();
        case 'clear':
          store.clear();
          return { success: true };
      }
    },
    /** 答一张缩略图；地址里的读钥不对答 403，编号不存在答 404 */
    image(url: string, response: ServerResponse): void {
      const match = COVER_IMAGE_ROUTE.exec(url);
      const key = Buffer.from(match?.[2] ?? '');
      if (!match || key.length !== readKey.length || !timingSafeEqual(key, readKey)) {
        response.writeHead(403).end();
        return;
      }
      const found = store.image(Number(match[1]));
      if (!found) {
        response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
        return;
      }
      response.writeHead(200, {
        'Content-Type': found.type,
        'Content-Length': found.data.byteLength,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(found.data);
    },
    dispose(): void {
      store.close();
    },
  };
}
