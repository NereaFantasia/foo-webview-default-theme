import type { SQLOutputValue } from 'node:sqlite';
import { openStoreDatabase } from '../storeDatabase.ts';
import { join } from 'node:path';
import {
  LISTEN_RECENT_LIMIT,
  readListenEntry,
  type ListenEntry,
  type ListenHistoryAction,
  type ListenStats,
} from '../../src/server/listenHistoryProtocol.ts';
import { readMusicRef, type MusicRef } from '../../src/server/musicObjects.ts';

/** 收听记录至多留的条数，超出时删最早的 */
export const LISTEN_HISTORY_LIMIT = 100_000;

/** 一行占的字节数：文本列按 UTF-8 计，数值列合计按 24 字节 */
const ROW_BYTES = `24 + LENGTH(CAST(title AS BLOB)) + LENGTH(CAST(artists AS BLOB))
  + LENGTH(CAST(album AS BLOB)) + IFNULL(LENGTH(CAST(platform AS BLOB)), 0)
  + IFNULL(LENGTH(CAST(track_id AS BLOB)), 0) + IFNULL(LENGTH(CAST(path AS BLOB)), 0)
  + IFNULL(LENGTH(CAST(source AS BLOB)), 0)`;

/** 写库失败，与记录无效区分开：路由答 500，页面留着这一条下次再送 */
export class ListenHistoryWriteError extends Error {}

function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
}

/**
 * 本机收听记录：状态目录里单独一个 SQLite 文件。这是用户数据，不与能删掉重建的媒体库镜像共用文件；
 * 打不开时降级为内存库，这次运行记下的随退出丢失
 */
export function openListenHistory(path: string, limit = LISTEN_HISTORY_LIMIT) {
  // 在线曲目记平台与 ID，本地曲目记路径与子曲目号；艺人与来源存 JSON
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS plays (
    at INTEGER NOT NULL, platform TEXT, track_id TEXT, path TEXT, subsong INTEGER,
    title TEXT NOT NULL, artists TEXT NOT NULL, album TEXT NOT NULL, duration REAL NOT NULL,
    source TEXT);
    CREATE INDEX IF NOT EXISTS plays_at ON plays (at)`,
  );
  const insert = db.prepare(
    `INSERT INTO plays (at, platform, track_id, path, subsong, title, artists, album, duration,
     source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const latest = db.prepare('SELECT * FROM plays ORDER BY at DESC LIMIT ?');
  const latestOnline = db.prepare(
    'SELECT * FROM plays WHERE platform IS NOT NULL ORDER BY at DESC LIMIT ?',
  );
  const played = db.prepare(
    'SELECT COUNT(*) AS count FROM plays WHERE platform = ? AND track_id = ?',
  );
  const trim = db.prepare(
    'DELETE FROM plays WHERE rowid IN (SELECT rowid FROM plays ORDER BY at DESC LIMIT -1 OFFSET ?)',
  );
  const usage = db.prepare(
    `SELECT COUNT(*) AS count, IFNULL(SUM(${ROW_BYTES}), 0) AS bytes FROM plays`,
  );

  const toEntry = (row: Record<string, SQLOutputValue>): ListenEntry | null => {
    const parse = (text: SQLOutputValue): unknown => {
      try {
        return typeof text === 'string' ? JSON.parse(text) : null;
      } catch {
        return undefined;
      }
    };
    return readListenEntry({
      at: Number(row.at),
      track:
        row.platform !== null
          ? { kind: 'online', ref: { platform: row.platform, id: row.track_id } }
          : { kind: 'local', path: row.path, subsong: Number(row.subsong) },
      title: row.title,
      artists: parse(row.artists),
      album: row.album,
      duration: Number(row.duration),
      source: parse(row.source),
    });
  };

  return {
    /** 写入并删到上限以内 */
    add(entry: ListenEntry): void {
      const { track } = entry;
      db.exec('BEGIN');
      try {
        insert.run(
          entry.at,
          track.kind === 'online' ? track.ref.platform : null,
          track.kind === 'online' ? track.ref.id : null,
          track.kind === 'local' ? track.path : null,
          track.kind === 'local' ? track.subsong : null,
          entry.title,
          JSON.stringify(entry.artists),
          entry.album,
          entry.duration,
          entry.source && JSON.stringify(entry.source),
        );
        trim.run(limit);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    /** 最近的 `limit` 条，新的在前；读不出的行略去 */
    recent(limit: number, online: boolean): ListenEntry[] {
      return (online ? latestOnline : latest).all(limit).flatMap((row) => toEntry(row) ?? []);
    },
    /** 这首在线曲目记了几次 */
    count: (ref: MusicRef): number => Number(played.get(ref.platform, ref.id)?.count ?? 0),
    stats(): ListenStats {
      const row = usage.get();
      return {
        count: Number(row?.count ?? 0),
        bytes: Number(row?.bytes ?? 0),
        saved: db.location() !== null,
      };
    },
    clear(): void {
      db.exec('DELETE FROM plays');
    },
    close(): void {
      db.close();
    },
  };
}

/** 收听记录的请求处理，请求体已由调用方限长并解析成 JSON */
export function startListenHistory(state: string, limit?: number) {
  const history = openListenHistory(join(state, 'listen-history.v1.sqlite'), limit);
  return {
    request(action: ListenHistoryAction, body: unknown): unknown {
      switch (action) {
        case 'add': {
          const entry = readListenEntry(body);
          if (!entry) throw new Error('收听记录无效');
          try {
            history.add(entry);
          } catch (error) {
            throw new ListenHistoryWriteError('收听记录写入失败', { cause: error });
          }
          return { success: true };
        }
        case 'recent': {
          const limit = field(body, 'limit');
          if (!Number.isSafeInteger(limit) || typeof limit !== 'number' || limit <= 0)
            throw new Error('条数无效');
          const entries = history.recent(
            Math.min(limit, LISTEN_RECENT_LIMIT),
            field(body, 'online') === true,
          );
          return { entries };
        }
        case 'count': {
          const ref = readMusicRef(field(body, 'ref'));
          if (!ref) throw new Error('曲目无效');
          return { count: history.count(ref) };
        }
        case 'stats':
          return history.stats();
        case 'clear':
          history.clear();
          return { success: true };
      }
    },
    dispose(): void {
      history.close();
    },
  };
}
