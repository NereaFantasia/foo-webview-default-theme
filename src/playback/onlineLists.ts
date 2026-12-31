import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type {
  MusicAlbumAbout,
  MusicListKind,
  MusicListOwners,
  MusicListResult,
} from '../server/musicProtocol.ts';
import type { MusicRef, MusicTrack } from '../server/musicObjects.ts';
import { MusicClientError, type MusicClient, type MusicClientFailureCode } from './musicClient.ts';

/** 没有页面在看、还留着曲目的列表张数：后退、前进回到这几张时不必再等 */
const KEEP = 4;
/** 要求核对的页面：手上那份的第一页取到不满这么久时不再取，毫秒 */
const RECHECK_MS = 60_000;

/** 一张在线列表：专辑、歌单（含榜单）、艺人的热门曲目或每日推荐 */
export interface OnlineList {
  readonly kind: MusicListKind;
  readonly ref: MusicRef;
}

export interface OnlineListState {
  /** failed 只指第一页没取到，续页失败记在 `moreFailed` */
  readonly phase: 'loading' | 'ready' | 'failed';
  readonly failure: MusicClientFailureCode | null;
  /** 列表本身；第一页到之前为 null，续页时换成新取到的 */
  readonly owner: MusicListOwners[MusicListKind] | null;
  /** 专辑的介绍、版权行与相关专辑；其他列表与平台没给时为 null */
  readonly about: MusicAlbumAbout | null;
  /** 已取到的曲目，按上游顺序 */
  readonly items: readonly MusicTrack[];
  readonly total: number | null;
  /** 还能接着取时是下一页的游标；只有歌单会有 */
  readonly cursor: string | null;
  readonly loadingMore: boolean;
  readonly moreFailed: boolean;
}

const LOADING: OnlineListState = {
  phase: 'loading',
  failure: null,
  owner: null,
  about: null,
  items: [],
  total: null,
  cursor: null,
  loadingMore: false,
  moreFailed: false,
};

export const onlineListKey = (list: OnlineList) =>
  JSON.stringify([list.ref.platform, list.kind, list.ref.id]);

/** 列表本身的封面：专辑与歌单是封面，艺人是头像 */
export function ownerCover(owner: MusicListOwners[MusicListKind]): string | null {
  return 'artwork' in owner ? owner.artwork : 'cover' in owner ? owner.cover : owner.avatar;
}

export interface OnlineListsService {
  /** 各张列表的数据，按 `onlineListKey` */
  readonly lists: Atom<ReadonlyMap<string, OnlineListState>>;
  /**
   * 页面挂上时要这张的数据，返回放手函数。手上没有或第一页失败了就去取；几个页面同时要同一张（切换动画里的
   * 新旧两层）共用一份。都放手后先留着，至多留 `KEEP` 张。`recheck` 为真时，手上那份的第一页取到已超过
   * `RECHECK_MS` 的先照旧给出，再取一次第一页，变了就换上
   */
  want(list: OnlineList, recheck?: boolean): () => void;
  /** 第一页失败时重取；续页失败时重取下一页 */
  retry(list: OnlineList): void;
  /** 接着取下一页；第一页还没到、没有下一页或正在取时不动 */
  more(list: OnlineList): Promise<void>;
  /**
   * 已取到的曲目；手上没有就取第一页（歌单只取第一页，不把剩下的取完）。取不到答 null；没人要的结果照常
   * 留进缓存
   */
  tracks(list: OnlineList): Promise<readonly MusicTrack[] | null>;
  /**
   * 这张列表的曲目在主题里改过。给了 `removed` 时去掉这几首；没给时重取第一页，没有页面在看的丢掉，下次打开时再取
   */
  changed(list: OnlineList, removed?: ReadonlySet<string>): void;
  /** 本地后端已连上。没连上时 `cover` 读不到存档 */
  readonly connected: Atom<boolean>;
  /** 这张列表的封面（见 `ownerCover`）。只读页面内存与后端存档，不向平台请求；读不到时答 null */
  cover(list: OnlineList): Promise<string | null>;
  /** 不等读取就能给出的封面：页面内存里的，或 `cover` 上一次读到的；都没有时为 undefined */
  lastCover(list: OnlineList): string | undefined;
  dispose(): void;
}

function failureOf(error: unknown): MusicClientFailureCode {
  return error instanceof MusicClientError ? error.code : 'backend-unavailable';
}

/** 存档的各页拼成一份：曲目按身份去重，列表本身与游标取最后一页的 */
function joined(pages: readonly MusicListResult[]): Partial<OnlineListState> | null {
  const last = pages.at(-1);
  if (!last) return null;
  const items = new Map<string, MusicTrack>();
  for (const page of pages)
    for (const track of page.items) if (!items.has(track.ref.id)) items.set(track.ref.id, track);
  return {
    phase: 'ready',
    owner: last.owner,
    about: last.about ?? null,
    items: [...items.values()],
    total: pages.reduce<number | null>((total, page) => page.total ?? total, null),
    cursor: last.nextCursor,
  };
}

const revisionOf = (owner: MusicListResult['owner'] | null) =>
  owner && 'revision' in owner ? owner.revision : undefined;

/** 第一页与已显示的开头相同、总数也相同；列表带版本标记时标记也要相同 */
const opensWith = (shown: OnlineListState, page: MusicListResult) =>
  shown.total === page.total &&
  revisionOf(shown.owner) === revisionOf(page.owner) &&
  page.items.every((track, at) => shown.items[at]?.ref.id === track.ref.id);

/**
 * 在线列表页与对象菜单共用的列表数据。每张列表自己的请求可单独取消：被丢掉或释放时作废，晚到的应答不落
 * 续页按曲目身份去重，平台偶尔会把上一页的条目再给一次
 * 第一页到之前先显示本地服务存着的各页。第一页与存档的开头和总数相同时留着存档，否则换成第一页；第一页取不到时
 * 存档照常留着
 * `port` 是本地后端连上的端口：页面载入时后端常还没连上，有页面在看、因此没取到的列表在连上后自己重取；
 * 上游失败不自动重取，免得撞上平台的频率限制
 */
export function startOnlineLists(
  store: Store,
  client: Pick<MusicClient, 'list' | 'savedList'>,
  port?: Atom<number | null>,
): OnlineListsService {
  const lists = atom<ReadonlyMap<string, OnlineListState>>(new Map());
  /** 各张有几个页面在看、最近一次放手是第几次、这一轮请求的取消信号与第一页的等待 */
  const holders = new Map<
    string,
    {
      readonly list: OnlineList;
      count: number;
      released: number;
      round: AbortController;
      first: Promise<void> | null;
      /** 最近一次取第一页的时刻 */
      asked: number;
    }
  >();
  let releases = 0;
  let disposed = false;
  /** `cover` 读到过的地址，让回到同一页时首帧就能画 */
  const covers = new Map<string, string>();
  const heldCover = (key: string) => {
    const owner = store.get(lists).get(key)?.owner;
    return owner ? ownerCover(owner) : null;
  };

  const recordOf = (list: OnlineList) => {
    const key = onlineListKey(list);
    let record = holders.get(key);
    if (!record)
      holders.set(
        key,
        (record = {
          list,
          count: 0,
          released: 0,
          round: new AbortController(),
          first: null,
          asked: 0,
        }),
      );
    return record;
  };
  function patch(key: string, signal: AbortSignal, change: Partial<OnlineListState>): void {
    if (disposed || signal.aborted) return;
    const next = new Map(store.get(lists));
    next.set(key, { ...LOADING, ...next.get(key), ...change });
    store.set(lists, next);
  }

  function load(list: OnlineList, recheck = false): Promise<void> {
    const key = onlineListKey(list);
    const record = recordOf(list);
    const state = store.get(lists).get(key);
    if (record.first && state?.phase === 'loading') return record.first;
    const held = state?.phase === 'ready';
    if (held && !(recheck && Date.now() - record.asked >= RECHECK_MS)) return Promise.resolve();
    record.asked = Date.now();
    const signal = record.round.signal;
    let answered = false;
    if (!held) {
      patch(key, signal, { ...LOADING });
      void client.savedList({ kind: list.kind, ref: list.ref }, { signal }).then(
        (pages) => {
          const saved = pages && joined(pages);
          if (saved && !answered) patch(key, signal, saved);
        },
        () => {},
      );
    }
    record.first = client.list({ kind: list.kind, ref: list.ref, cursor: null }, { signal }).then(
      (page) => {
        answered = true;
        const shown = store.get(lists).get(key);
        if (shown?.phase === 'ready' && opensWith(shown, page))
          patch(key, signal, { owner: page.owner, about: page.about ?? null });
        else
          patch(key, signal, {
            phase: 'ready',
            owner: page.owner,
            about: page.about ?? null,
            items: page.items,
            total: page.total,
            cursor: page.nextCursor,
          });
      },
      (error: unknown) => {
        answered = true;
        if (store.get(lists).get(key)?.phase !== 'ready')
          patch(key, signal, { phase: 'failed', failure: failureOf(error) });
      },
    );
    return record.first;
  }

  function drop(key: string): void {
    const record = holders.get(key);
    record?.round.abort();
    holders.delete(key);
    const next = new Map(store.get(lists));
    next.delete(key);
    store.set(lists, next);
  }
  /** 没人看的从最早放手的起丢，丢到只剩 `KEEP` 张 */
  function prune(): void {
    const idle = [...store.get(lists).keys()]
      .filter((key) => (holders.get(key)?.count ?? 0) === 0)
      .sort((a, b) => (holders.get(a)?.released ?? 0) - (holders.get(b)?.released ?? 0));
    for (const key of idle.slice(0, Math.max(0, idle.length - KEEP))) drop(key);
  }

  async function more(list: OnlineList): Promise<void> {
    const key = onlineListKey(list);
    const state = store.get(lists).get(key);
    if (state?.phase !== 'ready' || state.cursor === null || state.loadingMore) return;
    const signal = recordOf(list).round.signal;
    patch(key, signal, { loadingMore: true, moreFailed: false });
    try {
      const page = await client.list(
        { kind: list.kind, ref: list.ref, cursor: state.cursor },
        { signal },
      );
      const current = store.get(lists).get(key) ?? state;
      // 第一页换掉了显示的存档：这一页接不上
      if (current.items !== state.items) {
        patch(key, signal, { loadingMore: false });
        return;
      }
      const seen = new Set(current.items.map((track) => track.ref.id));
      patch(key, signal, {
        owner: page.owner,
        items: [...current.items, ...page.items.filter((track) => !seen.has(track.ref.id))],
        total: page.total ?? current.total,
        cursor: page.nextCursor,
        loadingMore: false,
      });
    } catch {
      patch(key, signal, { loadingMore: false, moreFailed: true });
    }
  }

  const stop = port
    ? store.sub(port, () => {
        if (store.get(port) === null) return;
        for (const [key, state] of store.get(lists)) {
          const record = holders.get(key);
          if (record?.count && state.phase === 'failed' && state.failure === 'backend-unavailable')
            void load(record.list);
        }
      })
    : undefined;

  return {
    lists,
    want(list, recheck) {
      const record = recordOf(list);
      record.count += 1;
      void load(list, recheck);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        record.count -= 1;
        if (record.count === 0) record.released = ++releases;
        prune();
      };
    },
    retry(list) {
      const state = store.get(lists).get(onlineListKey(list));
      if (state?.phase === 'failed') void load(list);
      else if (state?.moreFailed) void more(list);
    },
    more,
    async tracks(list) {
      const key = onlineListKey(list);
      await load(list);
      const state = store.get(lists).get(key);
      if ((holders.get(key)?.count ?? 0) === 0) {
        const record = recordOf(list);
        if (!record.released) record.released = ++releases;
        prune();
      }
      return state?.phase === 'ready' ? state.items : null;
    },
    changed(list, removed) {
      const key = onlineListKey(list);
      const state = store.get(lists).get(key);
      const record = holders.get(key);
      if (!state || !record) return;
      if (removed) {
        const items = state.items.filter((track) => !removed.has(track.ref.id));
        const total = state.total && state.total - (state.items.length - items.length);
        patch(key, record.round.signal, { items, total });
      } else if (record.count > 0) {
        record.asked = 0;
        void load(list, true);
      } else drop(key);
    },
    connected: atom((get) => !port || get(port) !== null),
    async cover(list) {
      const key = onlineListKey(list);
      let url = heldCover(key);
      if (url === null) {
        try {
          const pages = await client.savedList({ kind: list.kind, ref: list.ref });
          const owner = pages?.at(-1)?.owner;
          url = owner ? ownerCover(owner) : null;
        } catch {
          url = null;
        }
      }
      if (url === null) covers.delete(key);
      else covers.set(key, url);
      return url;
    },
    lastCover(list) {
      const key = onlineListKey(list);
      return heldCover(key) ?? covers.get(key);
    },
    dispose() {
      disposed = true;
      stop?.();
      for (const record of holders.values()) record.round.abort();
      holders.clear();
    },
  };
}

export const onlineListsKey = serviceKey<OnlineListsService>('onlineLists');

/**
 * 一张在线列表从头取到尾的曲目，按身份去重。不经页面共用的缓存，用于一次性的整张起播与下载
 * 给出 `limit` 时至多取这么多首，第一页取不到时抛出，后面某一页取不到时答已取到的；省略时必须取全，
 * 任何一页取不到都抛出
 */
export async function allOnlineTracks(
  client: Pick<MusicClient, 'list'>,
  list: OnlineList,
  limit?: number,
): Promise<readonly MusicTrack[]> {
  const found = new Map<string, MusicTrack>();
  let cursor: string | null = null;
  do {
    let page;
    try {
      page = await client.list({ kind: list.kind, ref: list.ref, cursor });
    } catch (error) {
      if (cursor === null || limit === undefined) throw error;
      break;
    }
    for (const track of page.items) if (!found.has(track.ref.id)) found.set(track.ref.id, track);
    cursor = page.nextCursor;
  } while (cursor !== null && (limit === undefined || found.size < limit));
  return [...found.values()].slice(0, limit);
}
