import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  ANALYSIS_CACHE_ENTRY_LIMIT,
  ANALYSIS_CACHE_KEY,
  APPLE_DYNAMICS_KEY,
  type AnalysisCacheAction,
} from '../../src/server/analysisCacheProtocol.ts';
import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';

/** 总量上限，字节 */
const STORE_BYTES = 64 * 1024 * 1024;

/**
 * 整轨分析结果的持久化存储（SQLite）
 *
 * 键是页面算好的摘要，值是页面编码的结果。按最近使用淘汰到总量上限以内；文件打不开或不是数据库时改用内存库，
 * 原文件不动。查询出错时抛出，页面据此当作读不出，而不是没存过
 */
export function openAnalysisStore(path: string, limitBytes = STORE_BYTES) {
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS results (
    key TEXT PRIMARY KEY, data TEXT NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS results_used ON results (used)`,
  );
  const select = db.prepare('SELECT data FROM results WHERE key = ?');
  const touch = db.prepare('UPDATE results SET used = ? WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO results (key, data, used) VALUES (?, ?, ?) ON CONFLICT (key)
     DO UPDATE SET data = excluded.data, used = excluded.used`,
  );
  const table = sizedTable(db, {
    table: 'results',
    key: 'key',
    size: 'LENGTH(CAST(key AS BLOB)) + LENGTH(CAST(data AS BLOB))',
    order: 'used DESC, key',
    limit: limitBytes,
  });

  return {
    /** 没存过答 null；读到就刷新使用时间 */
    get(key: string, now = Date.now()): string | null {
      const row = select.get(key);
      if (!row) return null;
      try {
        touch.run(now, key);
      } catch {
        // 刷新不了只影响淘汰的先后
      }
      return String(row.data);
    },
    put(key: string, data: string, now = Date.now()): void {
      db.exec('BEGIN');
      try {
        upsert.run(key, data, now);
        table.trim([key]);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    stats: () => table.stats(),
    clear: () => table.clear(),
    clearApple() {
      db.exec("DELETE FROM results WHERE key GLOB 'am-d1.*'");
    },
    close(): void {
      db.close();
    },
  };
}

export type AnalysisStore = ReturnType<typeof openAnalysisStore>;

function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
}

function cacheKey(key: unknown, session: string): string {
  if (typeof key === 'string') {
    if (ANALYSIS_CACHE_KEY.test(key)) return key;
    if (APPLE_DYNAMICS_KEY.test(key) && key.startsWith(`am-d1.${session}.`))
      return 'am-d1.' + key.slice(-64);
  }
  throw new Error('缓存键无效');
}

/** 整轨分析缓存的请求处理：状态目录里一个 SQLite 文件，请求体已由调用方限长并解析成 JSON。存储出错时抛出 */
export function startAnalysisCache(state: string) {
  const store = openAnalysisStore(join(state, 'track-analysis.v1.sqlite'));
  // 登录代号只用于校验请求。重启时仍可复用原存档，换账号后拒绝旧写入
  let session = randomBytes(8).toString('hex');
  let pendingClear = false;
  const keyOf = (value: unknown) => {
    const key = cacheKey(value, session);
    if (pendingClear && key.startsWith('am-d1.')) {
      store.clearApple();
      pendingClear = false;
    }
    return key;
  };
  return {
    appleDynamics: {
      key: (digest: string) => `am-d1.${session}.${digest}`,
      get: (key: string) => store.get(keyOf(key)),
      clear() {
        session = randomBytes(8).toString('hex');
        try {
          store.clearApple();
          pendingClear = false;
        } catch {
          // 清理失败不打断账号切换。下次读写之前必须先清除旧账号的结果
          pendingClear = true;
        }
      },
    },
    request(action: AnalysisCacheAction, body: unknown): unknown {
      switch (action) {
        case 'get':
          return { data: store.get(keyOf(field(body, 'key'))) };
        case 'put': {
          const data = field(body, 'data');
          if (typeof data !== 'string' || !data || data.length > ANALYSIS_CACHE_ENTRY_LIMIT)
            throw new Error('结果无效');
          store.put(keyOf(field(body, 'key')), data);
          return { success: true };
        }
        case 'stats':
          return store.stats();
        case 'clear':
          store.clear();
          return { success: true };
      }
    },
    dispose(): void {
      store.close();
    },
  };
}
