import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoverCacheHit } from '../../src/server/coverCacheProtocol.ts';
import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';

/** 总量上限的缺省值，字节 */
const STORE_BYTES = 256 * 1024 * 1024;

export interface StoredCoverImage {
  readonly type: string;
  readonly data: Uint8Array;
}

function readKeyOf(db: DatabaseSync): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'read'").get();
  if (typeof row?.value === 'string') return row.value;
  const created = randomBytes(16).toString('hex');
  db.prepare("INSERT INTO meta (key, value) VALUES ('read', ?)").run(created);
  return created;
}

/**
 * 本地封面缩略图的持久化存储（SQLite）
 *
 * 键是宿主封面协议的地址原文，值是宿主答的图片字节、类型与 ETag。每次写入都分配新编号，同一编号的内容不再变，
 * 图片地址因此可以长缓存。读钥存在库里，重启后不变。按最近使用淘汰到总量上限以内；数据库打不开时降级为内存库
 */
export function openCoverStore(path: string, limitBytes = STORE_BYTES) {
  let read = '';
  const db = openStoreDatabase(
    path,
    `
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS thumbs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      etag TEXT NOT NULL,
      type TEXT NOT NULL,
      data BLOB NOT NULL,
      bytes INTEGER NOT NULL,
      used INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS thumbs_used ON thumbs (used);
  `,
    (opened) => {
      read = readKeyOf(opened);
    },
  );
  const select = db.prepare('SELECT id, etag FROM thumbs WHERE key = ?');
  const touch = db.prepare('UPDATE thumbs SET used = ? WHERE id = ?');
  const image = db.prepare('SELECT type, data FROM thumbs WHERE id = ?');
  const remove = db.prepare('DELETE FROM thumbs WHERE key = ?');
  const insert = db.prepare(
    'INSERT INTO thumbs (key, etag, type, data, bytes, used) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const table = sizedTable(db, {
    table: 'thumbs',
    key: 'id',
    size: 'bytes',
    order: 'used DESC, id DESC',
    limit: limitBytes,
  });

  function transaction<T>(work: () => T): T {
    db.exec('BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    read,
    /** 存着的键连同编号与 ETag，并刷新它们的使用时间；读不出时答空 */
    lookup(keys: readonly string[], now = Date.now()): CoverCacheHit[] {
      try {
        return transaction(() => {
          const hits: CoverCacheHit[] = [];
          for (const key of keys) {
            const row = select.get(key);
            if (!row) continue;
            touch.run(now, row.id);
            hits.push({ key, id: Number(row.id), etag: String(row.etag) });
          }
          return hits;
        });
      } catch {
        return [];
      }
    },
    image(id: number): StoredCoverImage | undefined {
      try {
        const row = image.get(id);
        return row && typeof row.type === 'string' && row.data instanceof Uint8Array
          ? { type: row.type, data: row.data }
          : undefined;
      } catch {
        return undefined;
      }
    },
    /** 同一个键再写时换新编号，旧编号随即读不到 */
    put(key: string, etag: string, type: string, data: Uint8Array, now = Date.now()): void {
      try {
        transaction(() => {
          remove.run(key);
          const { lastInsertRowid } = insert.run(key, etag, type, data, data.byteLength, now);
          table.trim([lastInsertRowid]);
        });
      } catch {
        // 写不进去只是下次启动仍向宿主取
      }
    },
    /** 条数与字节数；读不出时抛出 */
    stats: () => table.stats(),
    /** 删掉全部缩略图，读钥不变；编号自增，清空后也不会重用旧编号。删不掉时抛出 */
    clear: () => table.clear(),
    drop(key: string): void {
      try {
        remove.run(key);
      } catch {
        // 删不掉时下次核对再删
      }
    },
    close(): void {
      db.close();
    },
  };
}

export type CoverStore = ReturnType<typeof openCoverStore>;
