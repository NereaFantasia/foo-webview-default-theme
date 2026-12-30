/**
 * 补全专辑信息的查找记录：查到的内容与用户标的忽略，一张专辑一行。页面与后端共用，路径是 `/album-lookups/<动作>`。
 * 键与内容由页面编码，后端不解读；`stats` 答 `StoreUsage`
 */
export const ALBUM_LOOKUPS_ACTIONS = ['page', 'put', 'stats', 'clear'] as const;
export type AlbumLookupsAction = (typeof ALBUM_LOOKUPS_ACTIONS)[number];

/** 一次读取的行数 */
export const ALBUM_LOOKUPS_PAGE = 1000;
/** 一次写入的行数上限 */
export const ALBUM_LOOKUPS_BATCH = 200;
/** 键与单行内容的上限，字符数 */
export const ALBUM_LOOKUPS_KEY_LIMIT = 8192;
export const ALBUM_LOOKUPS_ENTRY_LIMIT = 16_384;
/** 请求体的字节上限 */
export const ALBUM_LOOKUPS_BODY_LIMIT = 8 * 1024 * 1024;

export interface AlbumLookupRow {
  readonly key: string;
  /** 写入时为 null 表示删掉这一行 */
  readonly data: string | null;
}

function field(raw: unknown, key: string): unknown {
  return typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined;
}

export function readAlbumLookupRow(raw: unknown): AlbumLookupRow | null {
  const key = field(raw, 'key');
  const data = field(raw, 'data');
  if (typeof key !== 'string' || !key || key.length > ALBUM_LOOKUPS_KEY_LIMIT) return null;
  if (data === null) return { key, data };
  return typeof data === 'string' && data.length <= ALBUM_LOOKUPS_ENTRY_LIMIT
    ? { key, data }
    : null;
}

/** `page` 的应答：`next` 是下一页的起点，读完时为 null */
export interface AlbumLookupsPage {
  readonly rows: readonly AlbumLookupRow[];
  readonly next: string | null;
}

export function readAlbumLookupsPage(raw: unknown): AlbumLookupsPage | null {
  const rows = field(raw, 'rows');
  const next = field(raw, 'next');
  if (!Array.isArray(rows) || (next !== null && typeof next !== 'string')) return null;
  const read = rows.map(readAlbumLookupRow);
  return read.every((row) => row !== null) ? { rows: read, next } : null;
}
