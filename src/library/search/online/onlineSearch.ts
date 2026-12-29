import { atom, type Atom, type PrimitiveAtom } from 'jotai/vanilla';
import type { Store } from '../../../kit/store.ts';
import type { SearchPageCategory } from '../../../nav/places.ts';
import {
  MusicClientError,
  type MusicClient,
  type MusicClientFailureCode,
} from '../../../playback/musicClient.ts';
import {
  MUSIC_SEARCH_KINDS,
  type MusicSearchItems,
  type MusicSearchKind,
} from '../../../server/musicProtocol.ts';
import { MUSIC_PLATFORMS, type MusicPlatform } from '../../../server/musicObjects.ts';
import { relevantFirst } from './onlineRelevance.ts';

/** 没有给来源时搜的平台 */
export const ONLINE_PLATFORM: MusicPlatform = 'wy';

/** 在线结果的分类：比媒体库多歌单与 MV */
export type OnlineCategory = SearchPageCategory;

export interface OnlineKindState<K extends MusicSearchKind> {
  /** idle 是还没要过这一类；failed 只指第一页没取到，续页失败记在 `moreFailed` */
  readonly status: 'idle' | 'loading' | 'ready' | 'failed';
  readonly items: readonly MusicSearchItems[K][];
  /** 平台给的总数，没给时为 null */
  readonly total: number | null;
  /** 还能接着取时是下一页的游标 */
  readonly cursor: string | null;
  readonly failure: MusicClientFailureCode | null;
  readonly loadingMore: boolean;
  readonly moreFailed: boolean;
}

const IDLE = {
  status: 'idle',
  items: [],
  total: null,
  cursor: null,
  failure: null,
  loadingMore: false,
  moreFailed: false,
} as const satisfies OnlineKindState<MusicSearchKind>;

type KindAtoms = { readonly [K in MusicSearchKind]: PrimitiveAtom<OnlineKindState<K>> };

/** 一个查询词下各平台已取到第一页的类别 */
export interface OnlineHandover {
  readonly text: string;
  readonly states: ReadonlyMap<
    MusicPlatform,
    Partial<Record<MusicSearchKind, OnlineKindState<MusicSearchKind>>>
  >;
}

const kindAtoms = (): KindAtoms => ({
  track: atom<OnlineKindState<'track'>>(IDLE),
  album: atom<OnlineKindState<'album'>>(IDLE),
  artist: atom<OnlineKindState<'artist'>>(IDLE),
  playlist: atom<OnlineKindState<'playlist'>>(IDLE),
  mv: atom<OnlineKindState<'mv'>>(IDLE),
});

export interface OnlineSearch {
  readonly text: Atom<string>;
  /** `kinds` 读的是哪个平台的结果 */
  readonly platform: Atom<MusicPlatform>;
  /** 当前平台能搜的种类；别的类别不取，界面里也选不上 */
  readonly searchable: Atom<readonly MusicSearchKind[]>;
  /** 当前平台的各类结果；换平台时换成那个平台已取到的，不重取 */
  readonly kinds: { readonly [K in MusicSearchKind]: Atom<OnlineKindState<K>> };
  /** 换查询词：各平台各类清空，不发请求。与当前查询相同时不做任何处理 */
  setText(text: string): void;
  /** 取当前平台这些类别的第一页：还没要过或第一页失败的才取，已取到或正在取的不重取；平台不搜的类别略过 */
  load(kinds: readonly MusicSearchKind[]): void;
  /** 接着取当前平台下一页；没有下一页、第一页还没取到或正在取时不动 */
  more(kind: MusicSearchKind): Promise<void>;
  /** 交出当前查询词下各平台已取到的类别，给同一查询词的另一份搜索用 */
  handover(): OnlineHandover;
  /** 查询词相同时接过 `handover` 里自己还没要过的类别，之后不再为它们向平台要；查询词不同时不动 */
  adopt(handover: OnlineHandover): void;
  dispose(): void;
}

function failureOf(error: unknown): MusicClientFailureCode {
  return error instanceof MusicClientError ? error.code : 'backend-unavailable';
}

/**
 * 一个查询词的在线结果，按平台、按类别分开取、分开续页。换查询词或释放时取消在途请求，晚到的应答丢弃。
 * 换平台不取消别的平台在途的请求，应答写进各自平台的状态。
 * 续页的结果按身份去重，因为平台翻页时偶尔会把上一页的条目再给一次。
 * `port` 是本地后端连上的端口：当前平台因后端尚未连上而没取到的类别，连上后自动重取，上游失败不自动重取。
 * `platform` 是当前要看的平台，缺省网易云；`searchable` 是它能搜的种类，缺省各类都能搜
 */
export function startOnlineSearch(
  store: Store,
  client: Pick<MusicClient, 'search'>,
  port?: Atom<number | null>,
  platform: Atom<MusicPlatform> = atom(ONLINE_PLATFORM),
  searchable: Atom<readonly MusicSearchKind[]> = atom<readonly MusicSearchKind[]>(
    MUSIC_SEARCH_KINDS,
  ),
): OnlineSearch {
  const text = atom('');
  const states = new Map(MUSIC_PLATFORMS.map((one) => [one, kindAtoms()] as const));
  let round = new AbortController();
  let disposed = false;

  const atomOf = <K extends MusicSearchKind>(
    owner: MusicPlatform,
    kind: K,
  ): PrimitiveAtom<OnlineKindState<K>> => {
    const found = states.get(owner);
    if (!found) throw new Error(`没有 ${owner} 的在线搜索状态`);
    return found[kind];
  };
  const current = <K extends MusicSearchKind>(kind: K) =>
    atom((get) => get(atomOf(get(platform), kind)));
  const kinds = {
    track: current('track'),
    album: current('album'),
    artist: current('artist'),
    playlist: current('playlist'),
    mv: current('mv'),
  };

  function patch<K extends MusicSearchKind>(
    owner: MusicPlatform,
    kind: K,
    signal: AbortSignal,
    change: (state: OnlineKindState<K>) => OnlineKindState<K>,
  ) {
    if (!signal.aborted) store.set(atomOf(owner, kind), change(store.get(atomOf(owner, kind))));
  }

  const page = async <K extends MusicSearchKind>(
    owner: MusicPlatform,
    kind: K,
    cursor: string | null,
    signal: AbortSignal,
  ) => {
    const query = store.get(text);
    const result = await client.search({ platform: owner, kind, query, cursor }, { signal });
    return { ...result, items: relevantFirst(query, result.items) };
  };

  async function first<K extends MusicSearchKind>(owner: MusicPlatform, kind: K) {
    const signal = round.signal;
    patch(owner, kind, signal, () => ({ ...IDLE, status: 'loading' }));
    try {
      const result = await page(owner, kind, null, signal);
      patch(owner, kind, signal, () => ({
        ...IDLE,
        status: 'ready',
        items: result.items,
        total: result.total,
        cursor: result.nextCursor,
      }));
    } catch (error) {
      patch(owner, kind, signal, () => ({ ...IDLE, status: 'failed', failure: failureOf(error) }));
    }
  }

  const stop = port
    ? store.sub(port, () => {
        if (store.get(port) === null || disposed) return;
        const owner = store.get(platform);
        for (const kind of store.get(searchable)) {
          const { status, failure } = store.get(atomOf(owner, kind));
          if (status === 'failed' && failure === 'backend-unavailable') void first(owner, kind);
        }
      })
    : undefined;

  return {
    text,
    platform,
    searchable,
    kinds,
    setText(next) {
      if (next === store.get(text)) return;
      round.abort();
      round = new AbortController();
      store.set(text, next);
      for (const owner of MUSIC_PLATFORMS)
        for (const kind of MUSIC_SEARCH_KINDS) store.set(atomOf(owner, kind), IDLE);
    },
    load(wanted) {
      if (disposed || !store.get(text).trim()) return;
      const owner = store.get(platform);
      const allowed = store.get(searchable);
      for (const kind of wanted) {
        if (!allowed.includes(kind)) continue;
        const { status } = store.get(atomOf(owner, kind));
        if (status === 'idle' || status === 'failed') void first(owner, kind);
      }
    },
    more: async <K extends MusicSearchKind>(kind: K) => {
      const owner = store.get(platform);
      if (!store.get(searchable).includes(kind)) return;
      const state = store.get(atomOf(owner, kind));
      if (state.status !== 'ready' || state.cursor === null || state.loadingMore) return;
      const signal = round.signal;
      patch(owner, kind, signal, (now) => ({ ...now, loadingMore: true, moreFailed: false }));
      try {
        const result = await page(owner, kind, state.cursor, signal);
        patch(owner, kind, signal, (now) => {
          const seen = new Set(now.items.map((item) => item.ref.id));
          return {
            ...now,
            items: [...now.items, ...result.items.filter((item) => !seen.has(item.ref.id))],
            total: result.total ?? now.total,
            cursor: result.nextCursor,
            loadingMore: false,
          };
        });
      } catch {
        patch(owner, kind, signal, (now) => ({ ...now, loadingMore: false, moreFailed: true }));
      }
    },
    handover() {
      const ready = new Map<
        MusicPlatform,
        Partial<Record<MusicSearchKind, OnlineKindState<MusicSearchKind>>>
      >();
      for (const owner of MUSIC_PLATFORMS)
        for (const kind of MUSIC_SEARCH_KINDS) {
          const state = store.get(atomOf(owner, kind));
          if (state.status === 'ready') ready.set(owner, { ...ready.get(owner), [kind]: state });
        }
      return { text: store.get(text), states: ready };
    },
    adopt(handover) {
      if (disposed || handover.text !== store.get(text)) return;
      for (const [owner, given] of handover.states)
        for (const kind of MUSIC_SEARCH_KINDS) {
          const state = given[kind];
          const target = atomOf(owner, kind);
          if (state && store.get(target).status === 'idle')
            store.set(target, { ...state, loadingMore: false, moreFailed: false });
        }
    },
    dispose() {
      disposed = true;
      stop?.();
      round.abort();
    },
  };
}
