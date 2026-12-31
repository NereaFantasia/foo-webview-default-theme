import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';
import {
  readMusicListResult,
  type MusicListKind,
  type MusicListRequest,
  type MusicListResult,
} from '../../src/server/musicProtocol.ts';
import type { MusicPlatform, MusicRef } from '../../src/server/musicObjects.ts';

/** 总量上限，字节 */
const STORE_BYTES = 50 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 在这段时间内第一页也直接答存档、不问来源包，毫秒。歌单每次都向来源包核对第一页 */
const FRESH_MS: Partial<Record<MusicListKind, number>> = { album: 7 * DAY_MS, artist: DAY_MS };

/**
 * 第一页的签名：列表带版本标记（`revision`）时只认它，没有时用总数加各曲目的 ID。
 * 平台按位置分页，签名相同时存着的续页仍接得上
 */
const signature = (page: MusicListResult) => {
  const revision = 'revision' in page.owner ? page.owner.revision : undefined;
  return revision === undefined
    ? JSON.stringify([page.total, page.items.map((track) => track.ref.id)])
    : JSON.stringify({ revision });
};

/**
 * 在线列表的存档（SQLite）：每张列表存来源包答过的各页，从第一页起首尾相接，按最近使用淘汰到总量上限以内。
 * 第一页的签名变了就丢掉后面各页，存着的续页因此都接得上最近一次取到的第一页。每日推荐不存
 */
export function openListStore(path: string, limitBytes = STORE_BYTES) {
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS lists (key TEXT PRIMARY KEY, platform TEXT NOT NULL,
      data TEXT NOT NULL, fetched INTEGER NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS lists_used ON lists (used)`,
  );
  const table = sizedTable(db, {
    table: 'lists',
    key: 'key',
    size: 'LENGTH(CAST(key AS BLOB)) + LENGTH(CAST(data AS BLOB))',
    order: 'used DESC, key',
    limit: limitBytes,
  });
  const select = db.prepare('SELECT data, fetched FROM lists WHERE key = ?');
  const touch = db.prepare('UPDATE lists SET used = ? WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO lists (key, platform, data, fetched, used) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key)
     DO UPDATE SET data = excluded.data, fetched = excluded.fetched, used = excluded.used`,
  );
  const keyOf = (kind: MusicListKind, ref: MusicRef) =>
    JSON.stringify([ref.platform, kind, ref.id]);

  /** 存着的各页与第一页的取得时间；读不出或有一页不合格时当没存 */
  function read(kind: MusicListKind, ref: MusicRef, now: number) {
    const key = keyOf(kind, ref);
    const row = select.get(key);
    if (typeof row?.data !== 'string') return undefined;
    const raw: unknown = JSON.parse(row.data);
    if (!Array.isArray(raw) || raw.length === 0) return undefined;
    const pages: MusicListResult[] = [];
    for (const item of raw) {
      const page = readMusicListResult(item, kind);
      if (!page) return undefined;
      pages.push(page);
    }
    touch.run(now, key);
    return { pages, fetched: Number(row.fetched) };
  }

  function write(input: MusicListRequest, pages: MusicListResult[], fetched: number, now: number) {
    const key = keyOf(input.kind, input.ref);
    db.exec('BEGIN');
    try {
      upsert.run(key, input.ref.platform, JSON.stringify(pages), fetched, now);
      table.trim([key]);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  /** 这一页在存着的各页里的序号：续页接在 `nextCursor` 等于它游标的那一页后面；前一页没存时是 -1 */
  function indexOf(pages: readonly MusicListResult[], cursor: string | null): number {
    if (cursor === null) return 0;
    const before = pages.findIndex((page) => page.nextCursor === cursor);
    return before < 0 ? -1 : before + 1;
  }

  return {
    /** 存着的各页，从第一页起；没有时答 null */
    saved(kind: MusicListKind, ref: MusicRef, now = Date.now()): MusicListResult[] | null {
      try {
        return read(kind, ref, now)?.pages ?? null;
      } catch {
        return null;
      }
    },
    /** 不问来源包就能答的一页：存着的续页，或有效期内的专辑与艺人热门；没有时答 undefined */
    page(input: MusicListRequest, now = Date.now()): MusicListResult | undefined {
      try {
        const saved = read(input.kind, input.ref, now);
        if (!saved) return undefined;
        if (input.cursor === null) {
          const fresh = FRESH_MS[input.kind];
          return fresh !== undefined && now - saved.fetched < fresh ? saved.pages[0] : undefined;
        }
        return saved.pages[indexOf(saved.pages, input.cursor)];
      } catch {
        return undefined;
      }
    },
    /** 存下来源包答的一页。第一页签名不变时保留后面各页；续页只接在它的前一页后面 */
    put(input: MusicListRequest, result: MusicListResult, now = Date.now()): void {
      if (input.kind === 'daily') return;
      try {
        const saved = read(input.kind, input.ref, now);
        if (input.cursor === null) {
          const same = saved?.pages[0] && signature(saved.pages[0]) === signature(result);
          write(input, [result, ...(same ? saved.pages.slice(1) : [])], now, now);
          return;
        }
        const at = saved ? indexOf(saved.pages, input.cursor) : -1;
        if (saved && at > 0)
          write(input, [...saved.pages.slice(0, at), result], saved.fetched, now);
      } catch {
        // 存不下只是下次照常问来源包
      }
    },
    /** 删掉这一张；失败时抛出 */
    forget(kind: MusicListKind, ref: MusicRef): void {
      db.prepare('DELETE FROM lists WHERE key = ?').run(keyOf(kind, ref));
    },
    /** 删掉这些平台的全部列表；失败时抛出 */
    remove(platforms: readonly MusicPlatform[]): void {
      db.prepare('DELETE FROM lists WHERE platform IN (SELECT value FROM json_each(?))').run(
        JSON.stringify(platforms),
      );
    },
    /** 条数与字节数；读不出时抛出 */
    stats: () => table.stats(),
    /** 删掉全部列表；删不掉时抛出 */
    clear: () => table.clear(),
    close(): void {
      db.close();
    },
  };
}

export type ListStore = ReturnType<typeof openListStore>;
