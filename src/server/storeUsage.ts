/** 本地服务里一个落盘缓存的占用：条数与字节数 */
export interface StoreUsage {
  readonly count: number;
  readonly bytes: number;
}

function field(raw: unknown, key: string): unknown {
  return typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined;
}

export function readStoreUsage(raw: unknown): StoreUsage | null {
  const count = field(raw, 'count');
  const bytes = field(raw, 'bytes');
  return Number.isSafeInteger(count) &&
    Number.isSafeInteger(bytes) &&
    typeof count === 'number' &&
    typeof bytes === 'number' &&
    count >= 0 &&
    bytes >= 0
    ? { count, bytes }
    : null;
}
