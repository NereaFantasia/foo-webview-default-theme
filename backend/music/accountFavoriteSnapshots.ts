import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FAVORITE_KINDS,
  FAVORITE_TOTAL_LIMIT,
  favoriteKeyOf,
  readAccountFavoriteSnapshot,
  type AccountFavoriteEntry,
  type AccountFavoriteList,
  type AccountFavoriteListRequest,
  type AccountFavoriteSnapshot,
  type FavoriteKind,
} from '../../src/server/musicFavorites.ts';
import { isRecord, MUSIC_PLATFORMS, type MusicPlatform } from '../../src/server/musicObjects.ts';
import { writeStateFile } from './stateFile.ts';

const FILE = 'account-favorites.v1.json';
/** 文件最大字节数：读到更大的当作没有存档，不整个读进内存 */
const MAX_FILE_BYTES = 64 * 1024 * 1024;

interface Saved extends AccountFavoriteSnapshot {
  readonly platform: MusicPlatform;
  readonly kind: FavoriteKind;
  /** 云端媒体库的存档；收藏的存档省略 */
  readonly library?: true;
  /** 读取时登录的账号，按昵称认，没有昵称时是空串 */
  readonly account: string;
}

/** 一次读取读到哪里：已读的各项与下一页的游标 */
interface Reading {
  readonly account: string;
  readonly items: readonly AccountFavoriteEntry[];
  readonly next: string;
}

const keyOf = (platform: MusicPlatform, kind: FavoriteKind, library = false) =>
  `${platform}\n${kind}${library ? '\nlibrary' : ''}`;

async function load(path: string): Promise<Map<string, Saved>> {
  const lists = new Map<string, Saved>();
  let value: unknown;
  try {
    const text = await readFile(path, 'utf8');
    if (text.length > MAX_FILE_BYTES) return lists;
    value = JSON.parse(text);
  } catch {
    // 没有文件或读不出来时当作没有存档，下次读全时覆盖
    return lists;
  }
  if (!isRecord(value) || value.schema !== 1 || !Array.isArray(value.lists)) return lists;
  for (const raw of value.lists) {
    if (!isRecord(raw) || typeof raw.account !== 'string') continue;
    const platform = MUSIC_PLATFORMS.find((item) => item === raw.platform);
    const kind = FAVORITE_KINDS.find((item) => item === raw.kind);
    const snapshot = platform && kind ? readAccountFavoriteSnapshot(raw, kind) : null;
    const library = raw.library === true;
    if (platform && kind && snapshot)
      lists.set(keyOf(platform, kind, library), {
        ...snapshot,
        platform,
        kind,
        ...(library ? { library } : {}),
        account: raw.account,
      });
  }
  return lists;
}

/**
 * 平台账号收藏与云端媒体库的存档，存在状态目录的一个文件里。一次读取从第一页顺着游标读到最后一页，这一类就整份存下，
 * 连同读取时的账号与时刻；读到一半中断的不存。写不进文件时存档只留在内存里
 */
export function openAccountFavoriteSnapshots(directory: string) {
  const path = join(directory, FILE);
  let lists: Promise<Map<string, Saved>> | null = null;
  const readings = new Map<string, Reading>();
  let writes: Promise<void> = Promise.resolve();
  const all = () => (lists ??= load(path));

  function persist(saved: ReadonlyMap<string, Saved>) {
    const value = { schema: 1, lists: [...saved.values()] };
    writes = writes.then(() => writeStateFile(path, value)).catch(() => {});
  }

  return {
    /** 记下 `account` 读到的一页。平台按位置分页，同一项可能出现在相邻两页，只留一份 */
    async record(
      platform: MusicPlatform,
      account: string,
      input: AccountFavoriteListRequest,
      page: AccountFavoriteList,
    ): Promise<void> {
      const key = keyOf(platform, input.kind, input.library);
      const before = readings.get(key);
      readings.delete(key);
      const chained =
        input.cursor === null || (before?.account === account && before.next === input.cursor);
      if (!chained) return;
      const items = input.cursor === null || !before ? [] : [...before.items];
      const seen = new Set(items.map((entry) => favoriteKeyOf(input.kind, entry.item.ref)));
      for (const entry of page.items) {
        const id = favoriteKeyOf(input.kind, entry.item.ref);
        if (seen.has(id)) continue;
        seen.add(id);
        items.push(entry);
      }
      if (items.length > FAVORITE_TOTAL_LIMIT) return;
      if (page.nextCursor !== null) {
        readings.set(key, { account, items, next: page.nextCursor });
        return;
      }
      const saved = await all();
      saved.set(key, {
        platform,
        kind: input.kind,
        ...(input.library ? { library: true as const } : {}),
        account,
        items,
        total: page.total,
        savedAt: Date.now(),
      });
      persist(saved);
    },
    /** `account` 存下的这一类；没有存档或存档属于别的账号时为 null */
    async read(
      platform: MusicPlatform,
      account: string,
      kind: FavoriteKind,
      library = false,
    ): Promise<AccountFavoriteSnapshot | null> {
      const found = (await all()).get(keyOf(platform, kind, library));
      return found?.account === account
        ? { items: found.items, total: found.total, savedAt: found.savedAt }
        : null;
    },
    /** 删掉这些平台的存档，退出登录与卸载来源包时用 */
    async forget(platforms: readonly MusicPlatform[]): Promise<void> {
      const saved = await all();
      for (const platform of platforms)
        for (const kind of FAVORITE_KINDS)
          for (const library of [false, true]) {
            saved.delete(keyOf(platform, kind, library));
            readings.delete(keyOf(platform, kind, library));
          }
      persist(saved);
    },
    /** 存档文件的字节数；没有文件时为 0，读不出时抛出 */
    async bytes(): Promise<number> {
      await writes;
      try {
        return (await stat(path)).size;
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 0;
        throw error;
      }
    },
    /** 等之前的 `record` 与 `forget` 都写进文件 */
    flush: () => all().then(() => writes),
  };
}
