import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import type { FavoriteKind } from '../server/musicFavorites.ts';
import { isRecord, type MusicRef } from '../server/musicObjects.ts';
import type { AppleAccount, AppleMusicService } from './appleMusic.ts';

/** 能加进 Apple 账号媒体库的三类 */
export type AppleLibraryKind = 'songs' | 'albums' | 'playlists';

export interface AppleLibrary {
  /** 账号媒体库里有没有这个目录对象；没登录、还没问到时为 null。只收了一部分的专辑是 false */
  has(kind: AppleLibraryKind, id: string): Atom<boolean | null>;
  /** 要知道这一项：同一拍里要的合成一次查询，问到过的不再问 */
  want(kind: AppleLibraryKind, id: string): void;
  /** 添加或移出：立即生效，写失败时撤回并置 `failed`。答写没写成 */
  set(kind: AppleLibraryKind, id: string, on: boolean): Promise<boolean>;
  /** 在主题里从媒体库删除、还没加回来的目录 ID */
  readonly deleted: Atom<ReadonlySet<string>>;
  /** 任何一项查到或改过时换一个值；按 `has` 排出来的界面要跟着重算时订阅它 */
  readonly changes: Atom<unknown>;
  /** 最近一次写失败（改动已撤回）；界面读了就调 `clearFailure` */
  readonly failed: Atom<boolean>;
  clearFailure(): void;
}

/**
 * 这个对象能进 Apple 账号媒体库时答它的种类，否则为 null。只有目录里的歌曲、专辑与歌单能添加：
 * 账号上传的歌曲与自己建的歌单本来就在媒体库里，移出等于删除
 */
export function appleLibraryKindOf(kind: FavoriteKind, ref: MusicRef): AppleLibraryKind | null {
  if (ref.platform !== 'am') return null;
  if (kind === 'playlist') return ref.id.startsWith('pl.') ? 'playlists' : null;
  if (kind === 'artist' || !/^\d+$/.test(ref.id)) return null;
  return kind === 'track' ? 'songs' : 'albums';
}

/** Apple 的语义：喜爱的歌曲、专辑与歌单同时进资料库；已知在里面的不再写 */
export function addFavoriteToLibrary(
  store: Store,
  library: AppleLibrary,
  kind: FavoriteKind,
  ref: MusicRef,
): void {
  const target = appleLibraryKindOf(kind, ref);
  if (target && !store.get(library.has(target, ref.id))) void library.set(target, ref.id, true);
}

/** 一次查询最多带这么多个 ID */
const BATCH = 100;

function readAdded(value: unknown): ReadonlySet<string> | null {
  const added = isRecord(value) ? value.added : null;
  return Array.isArray(added) && added.every((id) => typeof id === 'string')
    ? new Set<string>(added)
    : null;
}

/** 账号媒体库的状态只在页面内存里，换账号时清空 */
export function startAppleLibrary(
  store: Store,
  deps: Pick<AppleMusicService, 'ask'> & {
    readonly account: Atom<AppleAccount>;
    readonly signal: AbortSignal;
  },
): AppleLibrary {
  const { ask, account, signal } = deps;
  const states = atom<ReadonlyMap<string, boolean>>(new Map<string, boolean>());
  const deleted = atom<ReadonlySet<string>>(new Set<string>());
  const failed = atom(false);
  const atoms = new Map<string, Atom<boolean | null>>();
  /** 问过或正在问的项 */
  const asked = new Set<string>();
  const pending = new Map<AppleLibraryKind, string[]>();
  let generation = 0;
  /** 写成过几次专辑 */
  let albumWrites = 0;

  const keyOf = (kind: AppleLibraryKind, id: string) => `${kind}\0${id}`;
  const identity = () => {
    const now = store.get(account);
    return now.status === 'signed-in'
      ? `${now.profile.storefront}\0${now.profile.name ?? ''}`
      : null;
  };

  function put(key: string, on: boolean | undefined): void {
    const next = new Map(store.get(states));
    if (on === undefined) {
      next.delete(key);
      asked.delete(key);
    } else next.set(key, on);
    store.set(states, next);
  }

  function mark(id: string, gone: boolean): void {
    const next = new Set(store.get(deleted));
    if (gone) next.add(id);
    else next.delete(id);
    store.set(deleted, next);
  }

  async function query(kind: AppleLibraryKind, ids: readonly string[]): Promise<void> {
    const mine = generation;
    const albums = albumWrites;
    try {
      const added = await ask('library-state', { kind, ids }, readAdded, signal);
      if (mine !== generation) return;
      // 途中有专辑进出，问到的可能是之前的
      if (kind === 'songs' && albums !== albumWrites) return await query(kind, ids);
      const next = new Map(store.get(states));
      // 途中写过的项以写的为准
      for (const id of ids)
        if (!next.has(keyOf(kind, id))) next.set(keyOf(kind, id), added.has(id));
      store.set(states, next);
    } catch {
      // 读不出时保持未知，下次要时再问
      if (mine === generation) for (const id of ids) asked.delete(keyOf(kind, id));
    }
  }

  /** 整张专辑连同里面的歌曲一起进出媒体库：问到过的歌曲改回未知，界面随即重新问 */
  function forgetSongs(): void {
    albumWrites += 1;
    const next = new Map(store.get(states));
    for (const key of next.keys())
      if (key.startsWith(keyOf('songs', ''))) {
        next.delete(key);
        asked.delete(key);
      }
    store.set(states, next);
  }

  function flush(): void {
    for (const [kind, ids] of pending)
      for (let from = 0; from < ids.length; from += BATCH)
        void query(kind, ids.slice(from, from + BATCH));
    pending.clear();
  }

  let signedAs = identity();
  const off = store.sub(account, () => {
    const now = identity();
    if (now === signedAs) return;
    signedAs = now;
    generation += 1;
    asked.clear();
    pending.clear();
    store.set(states, new Map<string, boolean>());
    store.set(deleted, new Set<string>());
  });
  signal.addEventListener('abort', off, { once: true });

  return {
    has(kind, id) {
      const key = keyOf(kind, id);
      let found = atoms.get(key);
      if (!found) {
        found = atom((get) => get(states).get(key) ?? null);
        atoms.set(key, found);
      }
      return found;
    },
    want(kind, id) {
      const key = keyOf(kind, id);
      if (signedAs === null || asked.has(key)) return;
      asked.add(key);
      if (!pending.size) queueMicrotask(flush);
      const ids = pending.get(kind);
      if (ids) ids.push(id);
      else pending.set(kind, [id]);
    },
    async set(kind, id, on) {
      const key = keyOf(kind, id);
      const mine = generation;
      const before = store.get(states).get(key);
      const wasDeleted = store.get(deleted).has(id);
      asked.add(key);
      put(key, on);
      mark(id, !on);
      try {
        await ask('library-set', { kind, id, on }, () => true, signal);
        if (kind === 'albums' && mine === generation) forgetSongs();
        return true;
      } catch {
        if (mine === generation) {
          put(key, before);
          mark(id, wasDeleted);
          store.set(failed, true);
        }
        return false;
      }
    },
    deleted,
    changes: states,
    failed,
    clearFailure: () => store.set(failed, false),
  };
}
