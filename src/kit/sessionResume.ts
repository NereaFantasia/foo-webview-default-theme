/**
 * 上一页卸载时留给紧接着这次重载的记录，存在这个 WebView 的 `sessionStorage` 里：重载后还在，
 * foobar2000 重启后为空。只属于一个窗口、只读一次、不迁移格式，所以不经写入助手记代数
 */
export interface ReloadRecord {
  /** 取出记录并删掉；这一页不是重载打开的（导航、切换模板）时也删，只是答 null */
  take(): string | null;
  /** 写不进（存储被禁、写满）时这一次刷新回到启动落点 */
  put(text: string): void;
}

export interface ReloadRecordEnv {
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  readonly reloaded: () => boolean;
}

function browserEnv(): ReloadRecordEnv {
  let storage: ReloadRecordEnv['storage'] = null;
  try {
    storage = sessionStorage;
  } catch {
    // 存储被禁时访问即抛错
  }
  return {
    storage,
    reloaded: () =>
      performance
        .getEntriesByType('navigation')
        .some((entry) => 'type' in entry && entry.type === 'reload'),
  };
}

export function reloadRecord(key: string, env: ReloadRecordEnv = browserEnv()): ReloadRecord {
  return {
    take() {
      try {
        const text = env.storage?.getItem(key) ?? null;
        env.storage?.removeItem(key);
        return env.reloaded() ? text : null;
      } catch {
        return null;
      }
    },
    put(text) {
      try {
        env.storage?.setItem(key, text);
      } catch {
        // 写满或被禁：只影响这一次刷新
      }
    },
  };
}
