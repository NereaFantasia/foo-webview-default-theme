import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../host/hostCall.ts';

export interface JsonFileCacheHost {
  readonly misc: Pick<typeof fb.misc, 'getProfilePath'>;
  readonly file: Pick<typeof fb.file, 'read' | 'write'>;
}

export interface JsonFileCacheState {
  readonly count: number;
  readonly bytes: number;
  readonly loaded: boolean;
  readonly clearing: boolean;
  readonly failed: boolean;
}

export const EMPTY_JSON_FILE_CACHE: JsonFileCacheState = {
  count: 0,
  bytes: 0,
  loaded: false,
  clearing: false,
  failed: false,
};

export interface JsonFileCacheOptions<T> {
  /** 存储于用户 profile 下的子目录名（按业务隔离，如 webview-ui-artists） */
  readonly directory: string;
  /** 缓存文件名；格式重大调整时应使用带版本号的新文件名 */
  readonly file: string;
  readonly limit: number;
  /** 缓存文件的最大字节预算；超出时按 LRU 顺序从最旧条目开始淘汰 */
  readonly bytes: number;
  readonly key: (entry: T) => string;
  /** 条目反序列化与校验函数；若数据损坏返回 null。过期条目的判定由调用方控制 */
  readonly read: (value: unknown, now: number) => T | null;
}

export interface JsonFileCache<T> {
  readonly ready: Promise<void>;
  get(key: string): T | undefined;
  /** 写入或删除缓存条目；当 entry 为 null 时移除对应键 */
  save(key: string, entry: T | null): Promise<boolean>;
  clear(): Promise<boolean>;
  dispose(): void;
}

/** 两份缓存合成一份给界面看：条数、字节相加，都读完才算读完，任一份在清理或出错就算在清理或出错 */
export function combineJsonFileCacheStates(
  first: JsonFileCacheState,
  second: JsonFileCacheState,
): JsonFileCacheState {
  return {
    count: first.count + second.count,
    bytes: first.bytes + second.bytes,
    loaded: first.loaded && second.loaded,
    clearing: first.clearing || second.clearing,
    failed: first.failed || second.failed,
  };
}

const EMPTY_TEXT = JSON.stringify({ version: 1, entries: [] });

/**
 * 基于本地 JSON 文件的 LRU 键值缓存
 * 写入过程全局串行化，防止异步乱序导致新写入被旧写入覆盖；
 * 清理操作通过代数标记拦截排队中的旧写入，并在已有写操作完成后统一重置为空文件；
 * 命中读取或更新的条目移动至队列末尾，超出容量或字节上限时优先淘汰头部最旧项
 */
export function createJsonFileCache<T>(
  options: JsonFileCacheOptions<T>,
  host: JsonFileCacheHost,
  now: () => number = Date.now,
  changed: (state: JsonFileCacheState) => void = () => {},
): JsonFileCache<T> {
  const entries = new Map<string, T>();
  const size = (text: string) => new TextEncoder().encode(text).length;
  let path: string | null = null;
  let disposed = false;
  let writing: Promise<boolean> = Promise.resolve(true);
  let generation = 0;
  let clearing: Promise<boolean> | null = null;
  /** 文件在但读不出：这时不写回，原有条目留着，下一次保存前重读 */
  let unread = false;
  let state = EMPTY_JSON_FILE_CACHE;

  function publish(change: Partial<JsonFileCacheState>): void {
    state = { ...state, ...change };
    if (!disposed) changed(state);
  }

  async function hydrate(): Promise<void> {
    const mine = generation;
    const profile = await settle(() => host.misc.getProfilePath());
    if (disposed && !clearing) return;
    if (!profile || profile.success === false) {
      publish({ loaded: true, failed: true });
      return;
    }
    const filePath = `${profile.path.replace(/[\\/]+$/, '')}\\${options.directory}\\${options.file}`;
    path = filePath;
    if (disposed) return;
    const answer = await settle(() => host.file.read(filePath));
    if (disposed || mine !== generation) return;
    if (!answer || answer.success === false) {
      unread = !answer || answer.code !== 'NOT_FOUND';
      publish({ loaded: true, failed: unread });
      return;
    }
    unread = false;
    if (answer.content.length <= options.bytes) {
      try {
        const data: unknown = JSON.parse(answer.content);
        const list: unknown =
          typeof data === 'object' && data !== null && Reflect.get(data, 'version') === 1
            ? Reflect.get(data, 'entries')
            : null;
        const time = now();
        for (const item of Array.isArray(list) ? list.slice(-options.limit) : []) {
          const entry = options.read(item, time);
          if (entry) entries.set(options.key(entry), entry);
        }
      } catch {
        // 文件损坏时当作空缓存，下一次写入会盖掉它
      }
    }
    publish({ loaded: true, count: entries.size, bytes: size(answer.content) });
  }

  function serialize(): string {
    let text = JSON.stringify({ version: 1, entries: [...entries.values()] });
    while (entries.size > options.limit || size(text) > options.bytes) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
      text = JSON.stringify({ version: 1, entries: [...entries.values()] });
    }
    return text;
  }

  function write(text: string, mine: number): Promise<boolean> {
    writing = writing.then(async () => {
      if (disposed || mine !== generation || !path) return false;
      const filePath = path;
      const answer = await settle(() => host.file.write(filePath, text));
      return answer?.success === true;
    });
    return writing;
  }

  const ready = hydrate();
  return {
    ready,
    get(key) {
      const entry = entries.get(key);
      if (entry !== undefined) {
        entries.delete(key);
        entries.set(key, entry);
      }
      return entry;
    },
    async save(key, entry) {
      const mine = generation;
      await ready;
      if (unread) await hydrate();
      if (disposed || mine !== generation || clearing || unread) return false;
      entries.delete(key);
      if (entry !== null) entries.set(key, entry);
      const text = serialize();
      const count = entries.size;
      const ok = await write(text, mine);
      if (mine === generation)
        publish({ failed: !ok, ...(ok ? { count, bytes: size(text) } : {}) });
      return ok;
    },
    clear() {
      if (disposed) return Promise.resolve(false);
      if (clearing) return clearing;
      generation += 1;
      entries.clear();
      publish({ clearing: true, failed: false });
      clearing = ready.then(async () => {
        // 已发起的清空必须收尾；释放只取消普通排队写入与状态通知
        writing = writing.then(async () => {
          if (!path) return false;
          const filePath = path;
          const answer = await settle(() => host.file.write(filePath, EMPTY_TEXT));
          return answer?.success === true;
        });
        const ok = await writing;
        if (ok) unread = false;
        publish({
          loaded: true,
          clearing: false,
          failed: !ok,
          ...(ok ? { count: 0, bytes: size(EMPTY_TEXT) } : {}),
        });
        clearing = null;
        return ok;
      });
      return clearing;
    },
    dispose() {
      disposed = true;
      entries.clear();
    },
  };
}
