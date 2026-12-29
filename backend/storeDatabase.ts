import { DatabaseSync } from 'node:sqlite';

/**
 * 打开一个存储的数据库文件并建表。文件打不开，或内容不是数据库时，改用内存库：
 * 存储照常可用，这次运行写入的内容随进程退出丢失，原文件不动。
 * 打开时就要读写表的存储把这一步写在 `prepare` 里：数据页损坏时读到那一页才报错，同样改用内存库
 */
export function openStoreDatabase(
  path: string,
  schema: string,
  prepare: (db: DatabaseSync) => void = () => {},
): DatabaseSync {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path);
    // 设置并发写锁等待超时，避免瞬时冲突直接报错
    db.exec('PRAGMA busy_timeout = 2000');
    // 内容不是数据库的文件能打开，读表结构时才报错
    db.exec(schema);
    prepare(db);
    return db;
  } catch {
    try {
      db?.close();
    } catch {
      // 关不上不影响改用内存库
    }
    const memory = new DatabaseSync(':memory:');
    memory.exec(schema);
    prepare(memory);
    return memory;
  }
}

export interface SizedTableOptions {
  readonly table: string;
  /** 主键列 */
  readonly key: string;
  /** 一行占多少字节的 SQL 表达式 */
  readonly size: string;
  /** 淘汰时保留的先后：排在前面的先留，一般是最近使用的在前 */
  readonly order: string;
  /** 上限，字节 */
  readonly limit: number;
}

/** 写入触发淘汰时删到上限的这个比例以下，写满之后不必每次写入都扫全表 */
const TRIM_TO = 0.9;

/**
 * 按体积淘汰的表：按 `order` 依次累计每行的字节数，累计超过上限的行删掉。各方法出错时抛出，由调用方决定怎样降级。
 * 表名与列名是调用方写死的常量，直接拼进 SQL
 */
export function sizedTable(db: DatabaseSync, options: SizedTableOptions) {
  const { table, key, size, order } = options;
  let limit = options.limit;
  const trim = db.prepare(`DELETE FROM ${table} WHERE ${key} IN (SELECT ${key} FROM (
    SELECT ${key}, SUM(${size}) OVER (ORDER BY ${order}) AS total FROM ${table}) WHERE total > ?)`);
  const total = db.prepare(
    `SELECT COUNT(*) AS count, IFNULL(SUM(${size}), 0) AS bytes FROM ${table}`,
  );
  const sizeOf = db.prepare(`SELECT ${size} AS bytes FROM ${table} WHERE ${key} = ?`);
  /**
   * 本进程写入后的总字节数的上界：覆盖写入时旧值不扣除，别处删掉的行也不扣除，超过上限时才重新统计。
   * 没有值时下一次写入重新统计
   */
  let upper: number | undefined;

  function stats(): { readonly count: number; readonly bytes: number } {
    const row = total.get();
    return { count: Number(row?.count ?? 0), bytes: Number(row?.bytes ?? 0) };
  }

  return {
    /** 写入 `written` 这几行之后调，超过上限时淘汰；与写入放在同一个事务里 */
    trim(written: readonly (string | number | bigint)[]): void {
      if (upper !== undefined)
        for (const item of written) upper += Number(sizeOf.get(item)?.bytes ?? 0);
      if (upper === undefined || upper > limit) upper = stats().bytes;
      if (upper <= limit) return;
      trim.run(Math.floor(limit * TRIM_TO));
      // 事务回滚时删掉的行会恢复，所以不沿用这次的结果
      upper = undefined;
    },
    stats,
    clear(): void {
      db.exec(`DELETE FROM ${table}`);
      upper = undefined;
    },
    /** 换上限并立即删到新上限以内 */
    setLimit(bytes: number): void {
      limit = bytes;
      trim.run(limit);
      upper = undefined;
    },
  };
}

export type SizedTable = ReturnType<typeof sizedTable>;
