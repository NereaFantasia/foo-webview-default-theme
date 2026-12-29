/** 封面缩略图缓存的请求动作；页面与后端共用，路径是 `/covers/<动作>`。`stats` 答 `StoreUsage` */
export const COVER_CACHE_ACTIONS = ['lookup', 'put', 'drop', 'stats', 'clear'] as const;
export type CoverCacheAction = (typeof COVER_CACHE_ACTIONS)[number];

/** 缓存键是宿主封面协议的地址原文 */
export const COVER_CACHE_KEY = /^fb2k:\/\/artwork\/\?\S{1,4000}$/;
/** 一次查询最多带的键数 */
export const COVER_LOOKUP_LIMIT = 200;
/** 单张图的字节上限，超出的不存 */
export const COVER_ENTRY_BYTES = 2 * 1024 * 1024;
/** 请求体的字节上限：图按 Base64 写进 JSON，约膨胀三分之一，另留出键与其他字段的余量 */
export const COVER_CACHE_BODY_LIMIT = 3 * 1024 * 1024;
export const COVER_IMAGE_TYPE = /^image\/(?:jpeg|png|webp|gif|bmp|avif)$/;
/** 宿主答的 ETag 原样保存，后台核对时作 `If-None-Match` 发回；没有 ETag 的图没法只问不取地核对，不存 */
export const COVER_ETAG = /^[\x21-\x7e]{1,200}$/;
/** `<img>` 读一张缩略图的路由。编号每次写入都换新的，读钥只能读图 */
export const COVER_IMAGE_ROUTE = /^\/covers\/thumb\/([1-9]\d{0,14})\?k=([0-9a-f]{32})$/;

export function coverImagePath(id: number, read: string): string {
  return `/covers/thumb/${String(id)}?k=${read}`;
}

export interface CoverCacheHit {
  readonly key: string;
  readonly id: number;
  readonly etag: string;
}

/** `read` 是读钥；`hits` 只含存着的键 */
export interface CoverLookupReply {
  readonly read: string;
  readonly hits: readonly CoverCacheHit[];
}

function field(raw: unknown, key: string): unknown {
  return typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined;
}

function readHit(raw: unknown): CoverCacheHit | null {
  const key = field(raw, 'key');
  const id = field(raw, 'id');
  const etag = field(raw, 'etag');
  return typeof key === 'string' &&
    COVER_CACHE_KEY.test(key) &&
    typeof id === 'number' &&
    Number.isSafeInteger(id) &&
    id > 0 &&
    typeof etag === 'string' &&
    COVER_ETAG.test(etag)
    ? { key, id, etag }
    : null;
}

export function readCoverLookup(raw: unknown): CoverLookupReply | null {
  const read = field(raw, 'read');
  const hits = field(raw, 'hits');
  if (typeof read !== 'string' || !/^[0-9a-f]{32}$/.test(read) || !Array.isArray(hits)) return null;
  const parsed: CoverCacheHit[] = [];
  for (const item of hits) {
    const hit = readHit(item);
    if (!hit) return null;
    parsed.push(hit);
  }
  return { read, hits: parsed };
}
