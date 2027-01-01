import { atom, type Atom, type PrimitiveAtom } from 'jotai/vanilla';
import { defineLocalPref, storedRecord } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import {
  FAVORITE_KINDS,
  PLAYLIST_WRITE_LIMIT,
  favoriteKeyOf,
  type AccountFavoriteEntry,
  type AccountFavoriteKeys,
  type AccountFavoriteList,
  type AccountPlaylistWrite,
  type AccountPlaylistWritten,
  type FavoriteItems,
  type FavoriteKind,
} from '../server/musicFavorites.ts';
import {
  MUSIC_PLATFORMS,
  type MusicPlatform,
  type MusicPlaylist,
  type MusicRef,
} from '../server/musicObjects.ts';
import { statusSource } from '../server/musicProtocol.ts';
import type { AccountFavoritesClient } from './accountFavoritesClient.ts';
import { MusicClientError, type MusicClientFailureCode } from './musicClient.ts';
import type { MusicStatusService } from './musicStatus.ts';

/** 账号里一类收藏的读取结果 */
export interface AccountFavoritesRead<K extends FavoriteKind = FavoriteKind> {
  /** idle 是还没要过；loading 是第一次读还没读完，已读到的几页已在 `entries` 里 */
  readonly phase: 'idle' | 'loading' | 'ready' | 'failed';
  /** 读失败的原因。`ready` 时不为 null 表示最近一次重读失败，`entries` 是上一次读到的 */
  readonly failure: MusicClientFailureCode | null;
  readonly entries: readonly AccountFavoriteEntry<K>[];
  /** 平台报告的总数；还没读到第一页时为 null */
  readonly total: number | null;
}

/** 账号里能加歌的歌单 */
export interface OwnPlaylists {
  readonly phase: AccountFavoritesRead['phase'];
  readonly items: readonly MusicPlaylist[];
}

/** 收藏保存在哪里：本地收藏，或曲目所属平台的账号 */
export type FavoritePlace = 'account' | 'local';

/** 收藏保存位置选了本地收藏的平台；没列的平台登录后保存到账号 */
const FAVORITE_PLACE_PREF = defineLocalPref<readonly MusicPlatform[]>({
  key: 'default-theme.favorite-place.v1',
  fallback: [],
  parse: (raw) => {
    const local = storedRecord(raw).local;
    return Array.isArray(local)
      ? MUSIC_PLATFORMS.filter((platform) => local.includes(platform))
      : undefined;
  },
  format: (local) => JSON.stringify({ local }),
});

export interface AccountFavoritesService {
  /**
   * 每个平台的每一类一个固定的原子。`library` 为真时是账号的云端媒体库，省略时是收藏；
   * `want`、`retry`、`refresh` 同此
   */
  read<K extends FavoriteKind>(
    platform: MusicPlatform,
    kind: K,
    library?: boolean,
  ): Atom<AccountFavoritesRead<K>>;
  /** 这个平台有条目正在读：第一次分页读、后台重读与手动刷新，收藏与云端媒体库合在一起 */
  syncing(platform: MusicPlatform): Atom<boolean>;
  /**
   * 页面要这一类：没读过或读失败时分页读全，读过的先照旧给出、在后台重读。重读到的第一页与给出的条目开头一致、
   * 总数也相同时认定没变，不再往下读；否则读完整份换上。返回放手函数；都放手后在途的读取作废
   */
  want(platform: MusicPlatform, kind: FavoriteKind, library?: boolean): () => void;
  /** 有人要的那一类读失败时重读：第一次读失败，或给出旧条目时重读失败 */
  retry(platform: MusicPlatform, kind: FavoriteKind, library?: boolean): void;
  /**
   * 手动刷新：重读这个平台的身份表与有人要的各类条目，条目整份读到最后一页，读完前照旧给出旧的。答是否都读成了
   */
  refresh(platform: MusicPlatform, library?: boolean): Promise<boolean>;
  /** 这个平台的收藏保存位置设置，不看登录与能力 */
  place(platform: MusicPlatform): Atom<FavoritePlace>;
  setPlace(platform: MusicPlatform, place: FavoritePlace): void;
  /** 这个平台登录着、能把这一类收藏写回账号，不看保存位置设置 */
  writable(platform: MusicPlatform, kind: FavoriteKind): Atom<boolean>;
  /**
   * 收藏页之外，这个平台的这一类收藏实际保存到哪里：登录了、能写回这一类、设置不是本地收藏时是账号。
   * 在线音乐状态还在读时为 null
   */
  placeOf(platform: MusicPlatform, kind: FavoriteKind): Atom<FavoritePlace | null>;
  /** 账号里这一类收藏了的对象 ID；身份表还没读到时为 null */
  keys(platform: MusicPlatform, kind: FavoriteKind): Atom<ReadonlySet<string> | null>;
  /** 账号里这一项此刻收藏了没有；身份表还没读到时为 null */
  has(platform: MusicPlatform, kind: FavoriteKind, id: string): Atom<boolean | null>;
  /** 这张歌单是不是账号自己建的：自己建的收不进这个账号的收藏。身份表还没读到时为 false */
  created(platform: MusicPlatform, id: string): Atom<boolean>;
  /**
   * 在账号里收藏或取消一项：立即生效，写入按次序排队，失败时撤回并记下原因。
   * 收藏时给了快照，读到过的那一类条目里也立即加上，没给时收藏页正在看这一类就重读；
   * 取消的条目留着，下次重读时才去掉
   */
  set<K extends FavoriteKind>(
    kind: K,
    ref: MusicRef,
    item: FavoriteItems[K] | null,
    on: boolean,
  ): Promise<boolean>;
  /** 这个平台登录着、能写自己建的歌单时是歌单名称的字数上限，否则为 null */
  playlistNames(platform: MusicPlatform): Atom<number | null>;
  /** 能往这张歌单里加歌、从中移除歌曲。身份表还没读到时为 false */
  editable(platform: MusicPlatform, id: string): Atom<boolean>;
  /** 收藏的歌曲所在的那张系统歌单，如「我喜欢的音乐」；平台没给或还没读到时为 null */
  liked(platform: MusicPlatform): Atom<MusicPlaylist | null>;
  /**
   * 账号里能加歌的歌单，按平台的次序，`phase` 同 `read`。要有人 `wantOwnLists` 才会去读
   */
  ownLists(platform: MusicPlatform): Atom<OwnPlaylists>;
  /** 要读自己建的歌单；返回放手函数 */
  wantOwnLists(platform: MusicPlatform): () => void;
  retryOwnLists(platform: MusicPlatform): void;
  /**
   * 写一次自己建的歌单，与收藏的写入一起排队；写成后读到的歌单与首数随即更新。曲目数不限，超过一次的上限时分批写。
   * 失败时抛出 `MusicClientError`，在那之前写成的几批保留
   */
  writePlaylist(
    platform: MusicPlatform,
    input: AccountPlaylistWrite,
  ): Promise<AccountPlaylistWritten>;
  /** 最近一次写失败的原因（改动已撤回）；界面读了就调 `clearNotice` */
  readonly notice: Atom<MusicClientFailureCode | null>;
  clearNotice(): void;
  dispose(): void;
}

type Reads = { readonly [K in FavoriteKind]: PrimitiveAtom<AccountFavoritesRead<K>> };

interface Keys {
  readonly phase: 'idle' | 'loading' | 'ready' | 'failed';
  readonly sets: Readonly<Record<FavoriteKind, ReadonlySet<string>>>;
  /** 账号自己建的歌单 */
  readonly created: ReadonlySet<string>;
  readonly editable: ReadonlySet<string>;
  readonly liked: MusicPlaylist | null;
}

/** `has` 与 `placeOf` 的原子缓存超过这个数就清空重来：原子本身从状态算，清掉不影响正确性 */
const ATOM_CACHE_LIMIT = 2000;

const idle = <K extends FavoriteKind>(): AccountFavoritesRead<K> => ({
  phase: 'idle',
  failure: null,
  entries: [],
  total: null,
});

const idleReads = (): Reads => ({
  track: atom(idle<'track'>()),
  album: atom(idle<'album'>()),
  artist: atom(idle<'artist'>()),
  playlist: atom(idle<'playlist'>()),
});

const NO_KEYS: Keys = {
  phase: 'idle',
  sets: { track: new Set(), album: new Set(), artist: new Set(), playlist: new Set() },
  created: new Set(),
  editable: new Set(),
  liked: null,
};

const keysOf = (keys: AccountFavoriteKeys): Keys['sets'] => ({
  track: new Set(keys.track),
  album: new Set(keys.album),
  artist: new Set(keys.artist),
  playlist: new Set(keys.playlist),
});

/** 给出的条目以 `head` 开头，总数也是 `total` */
function opensWith<K extends FavoriteKind>(
  shown: AccountFavoritesRead<K>,
  kind: K,
  head: readonly AccountFavoriteEntry<K>[],
  total: number,
): boolean {
  if (shown.total !== total || head.length > shown.entries.length) return false;
  return head.every((entry, index) => {
    const other = shown.entries[index];
    return !!other && favoriteKeyOf(kind, other.item.ref) === favoriteKeyOf(kind, entry.item.ref);
  });
}

function failureOf(error: unknown): MusicClientFailureCode {
  return error instanceof MusicClientError ? error.code : 'backend-unavailable';
}

function cached<T>(cache: Map<string, T>, key: string, make: () => T): T {
  let value = cache.get(key);
  if (value === undefined) {
    if (cache.size >= ATOM_CACHE_LIMIT) cache.clear();
    value = make();
    cache.set(key, value);
  }
  return value;
}

/**
 * 平台账号收藏与云端媒体库的页面侧服务。读到的条目留在内存里，页面再要时先给旧的再重读，在别处改过的收藏下次打开收藏页时出现。
 * 启动后第一次读某一类时，先显示后端存下的上一次读全的那份，这次读全后再替换。
 * 能写回的平台登录后读一次身份表，收藏保存到账号时心形的状态靠它；收藏页打开那一家的曲目时重读一次。
 * 账号退出或换了账号（按昵称认），那个平台读到的都清掉，在途的读取作废
 */
export function startAccountFavorites(
  store: Store,
  deps: {
    readonly client: AccountFavoritesClient;
    readonly status: Pick<MusicStatusService, 'state'>;
    /** 一项收进账号收藏写成之后调用 */
    onSaved?(kind: FavoriteKind, ref: MusicRef): void;
  },
): AccountFavoritesService {
  const { client, status } = deps;
  const lifetime = new AbortController();
  FAVORITE_PLACE_PREF.load(store);
  const platforms = new Map<
    MusicPlatform,
    {
      readonly reads: Reads;
      readonly library: Reads;
      readonly keys: PrimitiveAtom<Keys>;
      /** 在途的条目读取数 */
      readonly pending: PrimitiveAtom<number>;
      readonly syncing: Atom<boolean>;
      generation: number;
      signedAs: string | null;
    }
  >();
  const wanted = new Map<string, { count: number; round: AbortController }>();
  const wantKey = (platform: MusicPlatform, kind: FavoriteKind, library = false) =>
    `${platform}\0${kind}\0${library}`;
  const noticeAtom = atom<MusicClientFailureCode | null>(null);
  const hasAtoms = new Map<string, Atom<boolean | null>>();
  const placeAtoms = new Map<string, Atom<FavoritePlace | null>>();
  const settingAtoms = new Map<string, Atom<FavoritePlace>>();
  const writableAtoms = new Map<string, Atom<boolean>>();
  const keySetAtoms = new Map<string, Atom<ReadonlySet<string> | null>>();
  const createdAtoms = new Map<string, Atom<boolean>>();
  const editableAtoms = new Map<string, Atom<boolean>>();
  const nameAtoms = new Map<string, Atom<number | null>>();
  const likedAtoms = new Map<string, Atom<MusicPlaylist | null>>();
  const ownAtoms = new Map<string, Atom<OwnPlaylists>>();
  let writes: Promise<unknown> = Promise.resolve();

  const writable = (platform: MusicPlatform, kind: FavoriteKind) =>
    cached(writableAtoms, `${platform}\0${kind}`, () =>
      atom((get) => {
        const read = get(status.state);
        const source = read.status === 'ready' ? statusSource(read.music, platform) : null;
        return !!source?.account && !!source.capabilities.favoriteWrites?.includes(kind);
      }),
    );

  /** 状态里这个平台登录的是谁；没登录或还没读到状态时为 null */
  function signedAs(platform: MusicPlatform): string | null {
    const read = store.get(status.state);
    const account = read.status === 'ready' ? statusSource(read.music, platform)?.account : null;
    return account ? (account.nickname ?? '') : null;
  }

  function entryOf(platform: MusicPlatform) {
    let entry = platforms.get(platform);
    if (!entry) {
      const pending = atom(0);
      entry = {
        reads: idleReads(),
        library: idleReads(),
        keys: atom(NO_KEYS),
        pending,
        syncing: atom((get) => get(pending) > 0),
        generation: 0,
        signedAs: signedAs(platform),
      };
      platforms.set(platform, entry);
    }
    return entry;
  }

  function readsOf(platform: MusicPlatform, library = false): Reads {
    const entry = entryOf(platform);
    return library ? entry.library : entry.reads;
  }

  /** 登录了、能写回：这个平台要读身份表。设置选了本地收藏也读，「收藏到」菜单要标出账号里收着的 */
  function keyed(platform: MusicPlatform): boolean {
    const read = store.get(status.state);
    const source = read.status === 'ready' ? statusSource(read.music, platform) : null;
    return !!source?.account && !!source.capabilities.favoriteWrites?.length;
  }

  /** 答读没读成；已在读时不另读，答 true */
  async function loadKeys(platform: MusicPlatform): Promise<boolean> {
    const entry = entryOf(platform);
    const generation = entry.generation;
    const before = store.get(entry.keys);
    if (before.phase === 'loading') return true;
    // 重读时留着旧的身份表，读完再换
    if (before.phase !== 'ready') store.set(entry.keys, { ...NO_KEYS, phase: 'loading' });
    try {
      const keys = await client.accountFavoriteKeys(platform, { signal: lifetime.signal });
      if (entry.generation === generation)
        store.set(entry.keys, {
          phase: 'ready',
          sets: keysOf(keys),
          created: new Set(keys.created),
          editable: new Set(keys.editable),
          liked: keys.liked ?? null,
        });
      return true;
    } catch {
      if (entry.generation === generation && before.phase !== 'ready')
        store.set(entry.keys, { ...NO_KEYS, phase: 'failed' });
      return false;
    }
  }

  /**
   * 答读没读成；作废了的不算失败。已给出条目、又不是 `full` 时，第一页与给出的开头一致就停：收藏按加入时间倒序，
   * 增减几乎都会改变第一页或总数，漏掉的只有第一页之外同时加减了同样多的项，手动刷新补回
   */
  async function load<K extends FavoriteKind>(
    platform: MusicPlatform,
    kind: K,
    signal: AbortSignal,
    full: boolean,
    library: boolean,
  ): Promise<boolean> {
    const entry = entryOf(platform);
    const target = readsOf(platform, library)[kind];
    const generation = entry.generation;
    const stale = () => signal.aborted || entry.generation !== generation;
    let refreshing = store.get(target).phase === 'ready';
    if (!refreshing) {
      store.set(target, { ...idle<K>(), phase: 'loading' });
      // 存档与第一页同时要；存档先到时显示存档，之后读到的页不再逐页显示
      void client.savedAccountFavorites(platform, kind, library, { signal }).then(
        (saved) => {
          if (!saved || stale() || store.get(target).phase !== 'loading') return;
          store.set(target, {
            phase: 'ready',
            failure: null,
            entries: [...saved.items],
            total: saved.total,
          });
          refreshing = true;
        },
        () => {},
      );
    }
    const entries: AccountFavoriteEntry<K>[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    let total = 0;
    try {
      do {
        const first = cursor === null;
        const page: AccountFavoriteList<K> = await client.accountFavorites(
          { platform, kind, cursor, ...(library ? { library } : {}) },
          { signal },
        );
        if (stale()) return true;
        // 平台按位置分页，两页之间收藏有增减时同一项可能出现两次
        for (const item of page.items) {
          const key = favoriteKeyOf(kind, item.item.ref);
          if (seen.has(key)) continue;
          seen.add(key);
          entries.push(item);
        }
        total = page.total;
        cursor = page.nextCursor;
        if (first && refreshing && !full && opensWith(store.get(target), kind, entries, total)) {
          const shown = store.get(target);
          if (shown.failure) store.set(target, { ...shown, failure: null });
          return true;
        }
        if (!refreshing)
          store.set(target, { phase: 'loading', failure: null, entries: [...entries], total });
      } while (cursor !== null);
      store.set(target, { phase: 'ready', failure: null, entries, total });
      return true;
    } catch (error) {
      if (stale()) return true;
      // 重读失败时留着上一次读全的那份，记下原因
      store.set(
        target,
        refreshing
          ? { ...store.get(target), failure: failureOf(error) }
          : { phase: 'failed', failure: failureOf(error), entries, total },
      );
      return false;
    }
  }

  const readOf = <K extends FavoriteKind>(reads: Reads, kind: K) => store.get(reads[kind]);

  /** 清掉读到的；`loadingOnly` 时只清第一次读到一半的 */
  function clear<K extends FavoriteKind>(reads: Reads, kind: K, loadingOnly: boolean): void {
    const target = reads[kind];
    if (!loadingOnly || store.get(target).phase === 'loading') store.set(target, idle<K>());
  }

  /** 有人要这一类时读；没人要时答 true */
  function start(
    platform: MusicPlatform,
    kind: FavoriteKind,
    full = false,
    library = false,
  ): Promise<boolean> {
    const record = wanted.get(wantKey(platform, kind, library));
    if (!record) return Promise.resolve(true);
    const { pending } = entryOf(platform);
    const signal = AbortSignal.any([lifetime.signal, record.round.signal]);
    store.set(pending, store.get(pending) + 1);
    return load(platform, kind, signal, full, library).finally(() =>
      store.set(pending, store.get(pending) - 1),
    );
  }

  /** 身份表里加上或去掉一项；还没读到身份表时不动 */
  function applyKey(platform: MusicPlatform, kind: FavoriteKind, id: string, on: boolean): void {
    const target = entryOf(platform).keys;
    const now = store.get(target);
    if (now.phase !== 'ready' || now.sets[kind].has(id) === on) return;
    const next = new Set(now.sets[kind]);
    if (on) next.add(id);
    else next.delete(id);
    store.set(target, { ...now, sets: { ...now.sets, [kind]: next } });
  }

  /**
   * 读到过的条目里还没有这一项时加在最前；这一类的条目带收藏时间时记此刻，不带时也不带。
   * 取消的不从条目里去掉：收藏页里取消过的行留着，能点回来，下次重读时才消失
   */
  function prependEntry<K extends FavoriteKind>(
    platform: MusicPlatform,
    kind: K,
    item: FavoriteItems[K],
  ): void {
    const target = entryOf(platform).reads[kind];
    const now = store.get(target);
    if (now.phase === 'idle' || now.entries.some((entry) => entry.item.ref.id === item.ref.id))
      return;
    const dated = now.entries[0]?.addedAt !== null;
    store.set(target, {
      ...now,
      entries: [{ kind, item, addedAt: dated ? Date.now() : null }, ...now.entries],
      total: now.total === null ? null : now.total + 1,
    });
  }

  /** 自己建的歌单在哪一份里：收藏与云端媒体库分开的平台在媒体库里 */
  function ownInLibrary(platform: MusicPlatform): boolean {
    const read = store.get(status.state);
    const source = read.status === 'ready' ? statusSource(read.music, platform) : null;
    return source?.capabilities.library?.includes('playlist') ?? false;
  }

  /** 把一次写成了的改动反映到读到的歌单与身份表 */
  function applyPlaylist(
    platform: MusicPlatform,
    input: AccountPlaylistWrite,
    { changed, created }: AccountPlaylistWritten,
  ): void {
    const entry = entryOf(platform);
    const { playlist: target } = readsOf(platform, ownInLibrary(platform));
    const now = store.get(target);
    const keys = store.get(entry.keys);
    const relist = (id: string, on: boolean) => {
      if (keys.phase !== 'ready') return;
      const change = (set: ReadonlySet<string>) => {
        const next = new Set(set);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      };
      store.set(entry.keys, {
        ...keys,
        created: ownInLibrary(platform) ? keys.created : change(keys.created),
        editable: change(keys.editable),
      });
    };
    if (created) {
      relist(created.ref.id, true);
      if (now.phase !== 'idle')
        store.set(target, {
          ...now,
          entries: [
            { kind: 'playlist', item: created, addedAt: null, created: true },
            ...now.entries,
          ],
          total: now.total === null ? null : now.total + 1,
        });
      return;
    }
    if (input.op === 'create') return;
    if (input.op === 'delete') {
      relist(input.id, false);
      const entries = now.entries.filter(({ item }) => item.ref.id !== input.id);
      if (entries.length === now.entries.length) return;
      store.set(target, { ...now, entries, total: now.total === null ? null : now.total - 1 });
      return;
    }
    const step = input.op === 'add' ? changed.length : -changed.length;
    store.set(target, {
      ...now,
      entries: now.entries.map((item) =>
        item.item.ref.id === input.id && item.item.trackCount !== null
          ? { ...item, item: { ...item.item, trackCount: item.item.trackCount + step } }
          : item,
      ),
    });
  }

  /** 身份表的去留跟着登录与能力：该读的没读过就读，不该读的清掉 */
  function syncKeys(): void {
    const read = store.get(status.state);
    if (read.status !== 'ready') return;
    for (const source of read.music.sources) {
      const entry = entryOf(source.platform);
      if (keyed(source.platform)) {
        const phase = store.get(entry.keys).phase;
        if (phase === 'idle' || phase === 'failed') void loadKeys(source.platform);
      } else if (store.get(entry.keys) !== NO_KEYS) store.set(entry.keys, NO_KEYS);
    }
  }

  // 退出登录或换了账号：清掉这个平台读到的，有人要的重读
  const stopStatus = store.sub(status.state, () => {
    if (store.get(status.state).status !== 'ready') return;
    for (const [platform, entry] of platforms) {
      const now = signedAs(platform);
      if (now === entry.signedAs) continue;
      entry.signedAs = now;
      entry.generation += 1;
      store.set(entry.keys, NO_KEYS);
      for (const kind of FAVORITE_KINDS) {
        clear(entry.reads, kind, false);
        clear(entry.library, kind, false);
        if (now === null) continue;
        void start(platform, kind);
        void start(platform, kind, false, true);
      }
    }
    syncKeys();
  });
  syncKeys();

  function want(platform: MusicPlatform, kind: FavoriteKind, library = false): () => void {
    const key = wantKey(platform, kind, library);
    let record = wanted.get(key);
    if (!record) {
      record = { count: 0, round: new AbortController() };
      wanted.set(key, record);
      void start(platform, kind, false, library);
      // 打开收藏页看这一家时顺带重读身份表，在别处改过的收藏也反映到心形上
      if (kind === 'track' && keyed(platform)) void loadKeys(platform);
    }
    record.count += 1;
    const mine = record;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      mine.count -= 1;
      if (mine.count > 0) return;
      mine.round.abort();
      wanted.delete(key);
      // 第一次读到一半没人要了：下次从头读
      clear(readsOf(platform, library), kind, true);
    };
  }

  function retry(platform: MusicPlatform, kind: FavoriteKind, library?: boolean): void {
    const read = readOf(readsOf(platform, library), kind);
    if (read.phase === 'failed' || (read.phase === 'ready' && read.failure))
      void start(platform, kind, false, library);
  }

  return {
    read: (platform, kind, library) => readsOf(platform, library)[kind],
    syncing: (platform) => entryOf(platform).syncing,
    want,
    retry,
    async refresh(platform, library) {
      const reads = [
        keyed(platform) ? loadKeys(platform) : Promise.resolve(true),
        ...FAVORITE_KINDS.map((kind) => start(platform, kind, true, library)),
      ];
      return (await Promise.all(reads)).every(Boolean);
    },
    place: (platform) =>
      cached(settingAtoms, platform, () =>
        atom((get): FavoritePlace =>
          get(FAVORITE_PLACE_PREF.atom).includes(platform) ? 'local' : 'account',
        ),
      ),
    setPlace(platform, place) {
      const local = store.get(FAVORITE_PLACE_PREF.atom).filter((item) => item !== platform);
      FAVORITE_PLACE_PREF.set(
        store,
        place === 'local'
          ? MUSIC_PLATFORMS.filter((item) => item === platform || local.includes(item))
          : local,
      );
    },
    writable,
    placeOf: (platform, kind) =>
      cached(placeAtoms, `${platform}\0${kind}`, () => {
        const canWrite = writable(platform, kind);
        return atom((get): FavoritePlace | null => {
          const read = get(status.state);
          // 后端读不到状态时账号也写不了，按本地收藏
          if (read.status !== 'ready') return read.status === 'failed' ? 'local' : null;
          if (!get(canWrite)) return 'local';
          return get(FAVORITE_PLACE_PREF.atom).includes(platform) ? 'local' : 'account';
        });
      }),
    keys: (platform, kind) =>
      cached(keySetAtoms, `${platform}\0${kind}`, () => {
        const keys = entryOf(platform).keys;
        return atom((get) => {
          const now = get(keys);
          return now.phase === 'ready' ? now.sets[kind] : null;
        });
      }),
    has: (platform, kind, id) =>
      cached(hasAtoms, `${platform}\0${kind}\0${id}`, () => {
        const keys = entryOf(platform).keys;
        return atom((get) => {
          const now = get(keys);
          return now.phase === 'ready' ? now.sets[kind].has(id) : null;
        });
      }),
    created: (platform, id) =>
      cached(createdAtoms, `${platform}\0${id}`, () => {
        const keys = entryOf(platform).keys;
        return atom((get) => get(keys).created.has(id));
      }),
    playlistNames: (platform) =>
      cached(nameAtoms, platform, () =>
        atom((get) => {
          const read = get(status.state);
          const source = read.status === 'ready' ? statusSource(read.music, platform) : null;
          return (source?.account && source.capabilities.playlists?.nameLimit) ?? null;
        }),
      ),
    editable: (platform, id) =>
      cached(editableAtoms, `${platform}\0${id}`, () => {
        const keys = entryOf(platform).keys;
        return atom((get) => get(keys).editable.has(id));
      }),
    liked: (platform) =>
      cached(likedAtoms, platform, () => {
        const keys = entryOf(platform).keys;
        return atom((get) => get(keys).liked);
      }),
    ownLists: (platform) =>
      cached(ownAtoms, platform, () => {
        const { keys, reads, library } = entryOf(platform);
        return atom((get) => {
          get(status.state);
          const read = get((ownInLibrary(platform) ? library : reads).playlist);
          const { editable } = get(keys);
          return {
            phase: read.phase,
            items: read.entries.flatMap(({ item }) => (editable.has(item.ref.id) ? [item] : [])),
          };
        });
      }),
    retryOwnLists: (platform) => retry(platform, 'playlist', ownInLibrary(platform)),
    wantOwnLists: (platform) => want(platform, 'playlist', ownInLibrary(platform)),
    writePlaylist(platform, input) {
      const { generation } = entryOf(platform);
      const run = writes
        .catch(() => {})
        .then(async (): Promise<AccountPlaylistWritten> => {
          const write = async (part: AccountPlaylistWrite) => {
            const written = await client.writeAccountPlaylist(platform, part);
            if (entryOf(platform).generation === generation) applyPlaylist(platform, part, written);
            return written;
          };
          if (input.op !== 'add' && input.op !== 'remove') return write(input);
          const changed: string[] = [];
          for (let at = 0; at < input.tracks.length; at += PLAYLIST_WRITE_LIMIT) {
            const tracks = input.tracks.slice(at, at + PLAYLIST_WRITE_LIMIT);
            changed.push(...(await write({ ...input, tracks })).changed);
          }
          return { changed };
        });
      writes = run;
      return run;
    },
    set(kind, ref, item, on) {
      const { platform, id } = ref;
      const generation = entryOf(platform).generation;
      applyKey(platform, kind, id, on);
      if (on && item) prependEntry(platform, kind, item);
      const run = writes
        .catch(() => {})
        .then(() => client.setAccountFavorite(platform, { kind, id, on }))
        .then(
          () => {
            // 没有快照加不进条目：收藏页正在看这一类时重读一次，新收的才出现
            if (on && !item && wanted.has(wantKey(platform, kind))) void start(platform, kind);
            if (on) deps.onSaved?.(kind, ref);
            return true;
          },
          (error: unknown) => {
            if (lifetime.signal.aborted || entryOf(platform).generation !== generation)
              return false;
            store.set(noticeAtom, failureOf(error));
            applyKey(platform, kind, id, !on);
            // 条目按平台此刻的为准：有人要就重读，没人要就清掉，下次要时再读
            if (wanted.has(wantKey(platform, kind))) void start(platform, kind);
            else clear(entryOf(platform).reads, kind, false);
            return false;
          },
        );
      writes = run;
      return run;
    },
    notice: noticeAtom,
    clearNotice: () => store.set(noticeAtom, null),
    dispose() {
      lifetime.abort();
      stopStatus();
    },
  };
}

export const accountFavoritesKey = serviceKey<AccountFavoritesService>('accountFavorites');
