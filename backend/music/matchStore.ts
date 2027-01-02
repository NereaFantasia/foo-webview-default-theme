import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';
import {
  MUSIC_MATCH_FOUND_SINCE,
  MUSIC_MATCH_RULES,
  type MusicMatch,
  type MusicMatchRequest,
  type MusicMatchWrite,
} from '../../src/server/musicMatch.ts';
import type { MusicPlatform } from '../../src/server/musicObjects.ts';

/** 总量上限，字节。一条约一百字节 */
const STORE_BYTES = 2 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 各种结论的有效期，毫秒 */
const FOUND_MS = 30 * DAY_MS;
const MISSING_MS = 3 * DAY_MS;
const MISSING_RECENT_MS = DAY_MS;

const keyOf = ({ kind, ref, platform }: MusicMatchRequest, rules = MUSIC_MATCH_RULES) =>
  JSON.stringify([rules, kind, ref.platform, ref.id, platform]);

/**
 * 跨平台核对的结论（SQLite）：一个平台上的曲目、专辑或艺人在另一个平台上的 ID，或者那里没有。
 * 只存 ID，按最近使用淘汰。读写失败时当没有存过，页面会重新核对
 */
export function openMatchStore(path: string, now: () => number = Date.now) {
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS matches (key TEXT PRIMARY KEY, source TEXT NOT NULL,
      platform TEXT NOT NULL, id TEXT, until INTEGER NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS matches_used ON matches (used)`,
  );
  const table = sizedTable(db, {
    table: 'matches',
    key: 'key',
    size: "LENGTH(CAST(key AS BLOB)) + LENGTH(CAST(IFNULL(id, '') AS BLOB))",
    order: 'used DESC, key',
    limit: STORE_BYTES,
  });
  const select = db.prepare('SELECT id, until FROM matches WHERE key = ?');
  const touch = db.prepare('UPDATE matches SET used = ? WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO matches (key, source, platform, id, until, used) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET id = excluded.id, until = excluded.until, used = excluded.used`,
  );

  return {
    get(input: MusicMatchRequest): MusicMatch {
      try {
        for (let rules = MUSIC_MATCH_RULES; rules >= MUSIC_MATCH_FOUND_SINCE; rules -= 1) {
          const key = keyOf(input, rules);
          const row = select.get(key);
          if (!row || Number(row.until) <= now()) continue;
          const id = typeof row.id === 'string' ? row.id : null;
          if (id === null && rules < MUSIC_MATCH_RULES) continue;
          touch.run(now(), key);
          return { known: true, id };
        }
        return { known: false };
      } catch {
        return { known: false };
      }
    },
    put(input: MusicMatchWrite): void {
      const { ref, platform, id, recent } = input;
      const key = keyOf(input);
      const kept = id !== null ? FOUND_MS : recent ? MISSING_RECENT_MS : MISSING_MS;
      try {
        db.exec('BEGIN');
        try {
          upsert.run(key, ref.platform, platform, id, now() + kept, now());
          table.trim([key]);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      } catch {
        // 存不下只是下次重新核对
      }
    },
    /** 删掉涉及这些平台的结论；失败时抛出 */
    remove(platforms: readonly MusicPlatform[]): void {
      const list = JSON.stringify(platforms);
      db.prepare(
        `DELETE FROM matches WHERE platform IN (SELECT value FROM json_each(?))
         OR source IN (SELECT value FROM json_each(?))`,
      ).run(list, list);
    },
    /** 条数与字节数；读不出时抛出 */
    stats: () => table.stats(),
    /** 删掉全部；删不掉时抛出 */
    clear: () => table.clear(),
    close: () => db.close(),
  };
}

export type MatchStore = ReturnType<typeof openMatchStore>;
