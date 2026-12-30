import { join } from 'node:path';
import {
  ALBUM_LOOKUPS_BATCH,
  ALBUM_LOOKUPS_KEY_LIMIT,
  ALBUM_LOOKUPS_PAGE,
  readAlbumLookupRow,
  type AlbumLookupRow,
  type AlbumLookupsAction,
  type AlbumLookupsPage,
} from '../../src/server/albumLookupsProtocol.ts';
import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';

/** 总量上限，字节。一张专辑约一千字节 */
const STORE_BYTES = 64 * 1024 * 1024;

/**
 * 补全专辑信息的查找记录（SQLite），一张专辑一行。超过总量上限时先删最久没写过的；文件打不开或不是数据库时
 * 改用内存库，原文件不动。读写出错时抛出，页面据此当作读不出，而不是没存过
 */
export function openAlbumLookups(path: string, limit = STORE_BYTES) {
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS lookups (
      key TEXT PRIMARY KEY, data TEXT NOT NULL, written INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS lookups_written ON lookups (written)`,
  );
  const select = db.prepare('SELECT key, data FROM lookups WHERE key > ? ORDER BY key LIMIT ?');
  const remove = db.prepare('DELETE FROM lookups WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO lookups (key, data, written) VALUES (?, ?, ?) ON CONFLICT (key)
     DO UPDATE SET data = excluded.data, written = excluded.written`,
  );
  const table = sizedTable(db, {
    table: 'lookups',
    key: 'key',
    size: 'LENGTH(CAST(key AS BLOB)) + LENGTH(CAST(data AS BLOB))',
    order: 'written DESC, key',
    limit,
  });

  return {
    page(after: string): AlbumLookupsPage {
      const rows = select
        .all(after, ALBUM_LOOKUPS_PAGE)
        .map((row) => ({ key: String(row.key), data: String(row.data) }));
      const last = rows.length === ALBUM_LOOKUPS_PAGE ? rows.at(-1) : undefined;
      return { rows, next: last?.key ?? null };
    },
    put(rows: readonly AlbumLookupRow[], now = Date.now()): void {
      db.exec('BEGIN');
      try {
        for (const { key, data } of rows)
          if (data === null) remove.run(key);
          else upsert.run(key, data, now);
        table.trim(rows.map(({ key }) => key));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    stats: () => table.stats(),
    clear: () => table.clear(),
    close: () => db.close(),
  };
}

function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
}

/** 查找记录的请求处理，请求体已由调用方限长并解析成 JSON。请求无效或存储出错时抛出 */
export function startAlbumLookups(state: string) {
  const store = openAlbumLookups(join(state, 'album-lookups.v1.sqlite'));
  return {
    request(action: AlbumLookupsAction, body: unknown): unknown {
      switch (action) {
        case 'page': {
          const after = field(body, 'after');
          if (typeof after !== 'string' || after.length > ALBUM_LOOKUPS_KEY_LIMIT)
            throw new Error('起点无效');
          return store.page(after);
        }
        case 'put': {
          const raw = field(body, 'rows');
          if (!Array.isArray(raw) || raw.length > ALBUM_LOOKUPS_BATCH) throw new Error('记录无效');
          const rows = raw.map(readAlbumLookupRow);
          if (!rows.every((row) => row !== null)) throw new Error('记录无效');
          store.put(rows);
          return { success: true };
        }
        case 'stats':
          return store.stats();
        case 'clear':
          store.clear();
          return { success: true };
      }
    },
    dispose: () => store.close(),
  };
}
