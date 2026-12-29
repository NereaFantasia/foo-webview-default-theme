import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from './store.ts';

/** 偏好的同步存储接口。未设置时偏好只保存在内存中。实际的实现由 `prefStorage.ts` 提供，异步写入磁盘 */
export interface PrefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let pageStorage: PrefStorage | null = null;

/** 设置整个页面使用的偏好存储，应在应用启动时调用。传入 null 时恢复为只保存在内存中 */
export function installPrefStorage(storage: PrefStorage | null): void {
  pageStorage = storage;
}

/** 当前设置的偏好存储，未设置时为 null。业务代码应通过此函数取得存储，不能直接访问原生 `localStorage` */
export function browserStorage(): PrefStorage | null {
  return pageStorage;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 将未知值收窄为普通对象。不是对象、为数组或 null 时返回空对象 */
export function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return isRecord(value) ? value : {};
}

/** 解析 JSON 对象文本。为空、语法错误或不是普通对象时返回空对象 */
export function storedRecord(raw: string | null): Readonly<Record<string, unknown>> {
  if (raw === null) return {};
  try {
    return recordOf(JSON.parse(raw));
  } catch {
    return {};
  }
}

export interface LocalPrefSpec<T> {
  /**
   * 存储键，格式为 `default-theme.<区域>.v<N>`
   * 已发布的键不能重命名。改变存储格式时应递增版本并使用新键，保留旧键供旧版本读取
   */
  readonly key: string;
  /** 没有存储值、读取失败或无法解析时采用的缺省值 */
  readonly fallback: T;
  /** 解析存储的文本，无法识别时返回 undefined 以采用缺省值。复合对象应逐项校验，单项无效时不影响其他项 */
  readonly parse: (raw: string) => T | undefined;
  /** 将值转换为存储的文本，应能由 `parse` 还原 */
  readonly format: (value: T) => string;
}

/** 偏好的编解码器，`parse` 与 `format` 互为逆操作 */
export type PrefCodec<T> = Pick<LocalPrefSpec<T>, 'parse' | 'format'>;

/** 布尔值的编解码器，存储为 `'on'` 或 `'off'` */
export const ON_OFF: PrefCodec<boolean> = {
  parse: (raw) => (raw === 'on' ? true : raw === 'off' ? false : undefined),
  format: (value) => (value ? 'on' : 'off'),
};

/** 枚举值的编解码器，直接存储值的文本。不在 `choices` 中的值无法识别，采用缺省值 */
export function choiceCodec<T extends string | number>(choices: readonly T[]): PrefCodec<T> {
  return {
    parse: (raw) => choices.find((choice) => String(choice) === raw),
    format: (value) => String(value),
  };
}

/**
 * 一项保存在本机的偏好，不随 profile 保存。页面的偏好存储在启动时读取完成后即可同步读取，无需等待宿主。
 * 需要随 profile 保存、可以等待宿主就绪的偏好使用 `host/configPref.ts`
 *
 * 应在模块顶层使用 `defineLocalPref` 定义一次，当前值按 store 分别保存。各方法省略 `storage` 时使用页面的偏好存储，
 * 传入 null 时只保存在内存中。读写均不抛出错误：读取失败时采用缺省值，写入失败（如存储不可用或已满）时本次仍然生效，
 * 但下次启动时不会保留
 */
export interface LocalPref<T> {
  /** 当前值，只读。调用 `load` 之前为 `fallback` */
  readonly atom: Atom<T>;
  /** 读取存储的值，不更新 store */
  read(storage?: PrefStorage | null): T;
  /** 只写入存储，不更新 store。用于当前值由调用方自行保存的情况 */
  write(value: T, storage?: PrefStorage | null): void;
  /** 读取存储的值并写入 store，返回读取的值。再次调用会覆盖 store 中尚未写入存储的更改 */
  load(store: Store, storage?: PrefStorage | null): T;
  /** 更新 store 并写入存储，立即生效。值未改变（`Object.is`）时不写入。返回是否改变了值 */
  set(store: Store, value: T, storage?: PrefStorage | null): boolean;
  /** 恢复缺省值，其余同 `set` */
  reset(store: Store, storage?: PrefStorage | null): boolean;
}

export function defineLocalPref<T>(spec: LocalPrefSpec<T>): LocalPref<T> {
  const { key, fallback, parse, format } = spec;
  const current = atom<T>(fallback);

  function persist(storage: PrefStorage, value: T): void {
    try {
      storage.setItem(key, format(value));
    } catch {
      // 写入失败时本次仍然生效，只影响下次启动
    }
  }

  function read(storage: PrefStorage | null = browserStorage()): T {
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(key);
      return raw === null ? fallback : (parse(raw) ?? fallback);
    } catch {
      return fallback;
    }
  }

  function set(store: Store, value: T, storage = browserStorage()): boolean {
    if (Object.is(store.get(current), value)) return false;
    store.set(current, value);
    if (storage) persist(storage, value);
    return true;
  }

  return {
    atom: atom((get) => get(current)),
    read,
    write(value, storage = browserStorage()) {
      if (storage) persist(storage, value);
    },
    load(store, storage) {
      const value = read(storage);
      store.set(current, value);
      return value;
    },
    set,
    reset: (store, storage) => set(store, fallback, storage),
  };
}
