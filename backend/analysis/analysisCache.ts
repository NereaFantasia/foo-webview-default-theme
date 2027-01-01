import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  ANALYSIS_CACHE_ENTRY_LIMIT,
  ANALYSIS_CACHE_KEY,
  APPLE_DYNAMICS_KEY,
  SPECTROGRAM_ENTRY_LIMIT,
  type AnalysisCacheAction,
  type AnalysisCacheKind,
} from '../../src/server/analysisCacheProtocol.ts';
import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';

/** 总量上限，字节 */
const STORE_BYTES = 64 * 1024 * 1024;
const SPECTROGRAM_BYTES = 256 * 1024 * 1024;

/**
 * 整轨分析结果的持久化存储（SQLite）
 *
 * 键是页面算好的摘要，值是页面编码的结果。按最近使用淘汰到总量上限以内；文件打不开或不是数据库时改用内存库，
 * 原文件不动。查询出错时抛出，页面据此当作读不出，而不是没存过
 */
export function openAnalysisStore(
  path: string,
  limitBytes = STORE_BYTES,
  kind: AnalysisCacheKind = 'analysis',
) {
  const binary = kind === 'spectrogram';
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS results (
    key TEXT PRIMARY KEY, data ${binary ? 'BLOB' : 'TEXT'} NOT NULL, used INTEGER NOT NULL);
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
      return row.data instanceof Uint8Array
        ? Buffer.from(row.data).toString('base64')
        : String(row.data);
    },
    put(key: string, data: string, now = Date.now()): void {
      db.exec('BEGIN');
      try {
        upsert.run(key, binary ? Buffer.from(data, 'base64') : data, now);
        table.trim([key]);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    stats: () => table.stats(),
    clear() {
      table.clear();
      if (binary) db.exec('VACUUM');
    },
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

/** 声谱图单独限额，避免大图淘汰拍点与响度。磁盘只存压缩字节，Base64 仅用于传输 */
export function startAnalysisCache(state: string) {
  const store = openAnalysisStore(join(state, 'track-analysis.v1.sqlite'));
  const spectra = openAnalysisStore(
    join(state, 'spectrograms.v1.sqlite'),
    SPECTROGRAM_BYTES,
    'spectrogram',
  );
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
    request(
      action: AnalysisCacheAction,
      body: unknown,
      kind: AnalysisCacheKind = 'analysis',
    ): unknown {
      const binary = kind === 'spectrogram';
      const target = binary ? spectra : store;
      const key = () => {
        const value = field(body, 'key');
        if (!binary) return keyOf(value);
        if (typeof value === 'string' && ANALYSIS_CACHE_KEY.test(value)) return value;
        throw new Error('缓存键无效');
      };
      switch (action) {
        case 'get':
          return { data: target.get(key()) };
        case 'put': {
          const data = field(body, 'data');
          const limit = binary ? SPECTROGRAM_ENTRY_LIMIT : ANALYSIS_CACHE_ENTRY_LIMIT;
          if (typeof data !== 'string' || !data || data.length > limit) throw new Error('结果无效');
          if (
            binary &&
            (!data.startsWith('H4sI') || Buffer.from(data, 'base64').toString('base64') !== data)
          )
            throw new Error('声谱图数据无效');
          target.put(key(), data);
          return { success: true };
        }
        case 'stats':
          return target.stats();
        case 'clear':
          target.clear();
          return { success: true };
      }
    },
    dispose(): void {
      spectra.close();
      store.close();
    },
  };
}
