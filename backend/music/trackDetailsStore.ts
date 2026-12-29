import { join } from 'node:path';
import type { DownloadDetailsAction } from '../../src/server/downloadDetails.ts';
import {
  readSavedTrackDetails,
  slimSavedTrackDetails,
  type SavedTrackDetails,
} from '../../src/server/musicFacts.ts';
import { isRecord, readMusicRef, type MusicRef } from '../../src/server/musicObjects.ts';
import { openStoreDatabase } from '../storeDatabase.ts';

const keyOf = (ref: MusicRef) => `${ref.platform}:${ref.id}`;

function field(body: unknown, key: string): unknown {
  return isRecord(body) ? Reflect.get(body, key) : undefined;
}

/**
 * 已下载曲目的永久附带资料（SQLite）
 *
 * 按来源标记（`平台:ID`）存储单曲的声学分析、节拍、制作名单与语种等资料，不设过期时间也不随临时缓存淘汰。
 * 文件打不开或不是数据库时改用内存库，不覆盖原文件
 */
export function openTrackDetailsStore(path: string) {
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS details (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated INTEGER NOT NULL
    )`,
  );
  const select = db.prepare('SELECT data FROM details WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO details (key, data, updated) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET data = excluded.data, updated = excluded.updated`,
  );

  return {
    /** 没存过或行内容损坏时答 null */
    get(ref: MusicRef): SavedTrackDetails | null {
      const row = select.get(keyOf(ref));
      if (!row || typeof row.data !== 'string') return null;
      try {
        return readSavedTrackDetails(JSON.parse(row.data));
      } catch {
        return null;
      }
    },
    put(ref: MusicRef, details: SavedTrackDetails, now = Date.now()): void {
      const slim = slimSavedTrackDetails(details);
      if (!slim) return;
      upsert.run(keyOf(ref), JSON.stringify(slim), now);
    },
    close(): void {
      db.close();
    },
  };
}

export type TrackDetailsStore = ReturnType<typeof openTrackDetailsStore>;

/** 已下载曲目附带资料的后端路由处理；与在线音乐缓存和模块卸载独立 */
export function startTrackDetails(state: string) {
  const store = openTrackDetailsStore(join(state, 'download-details.v1.sqlite'));
  return {
    request(action: DownloadDetailsAction, body: unknown): unknown {
      const ref = readMusicRef(field(body, 'ref'));
      if (!ref) throw new Error('曲目标识无效');
      switch (action) {
        case 'get':
          return { details: store.get(ref) };
        case 'put': {
          const parsed = readSavedTrackDetails(field(body, 'details'));
          const slim = parsed ? slimSavedTrackDetails(parsed) : null;
          if (!slim) throw new Error('附带资料无效');
          store.put(ref, slim);
          return { success: true };
        }
      }
    },
    dispose(): void {
      store.close();
    },
  };
}
