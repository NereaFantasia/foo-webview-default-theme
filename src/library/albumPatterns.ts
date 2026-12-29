import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { defineConfigPref, startConfigPrefs, type ConfigPrefFace } from '../host/configPref.ts';
import type { ConfigWriter } from '../host/configWrite.ts';
import { evalBatchRows } from '../host/evalBatchRows.ts';
import { settle } from '../host/hostCall.ts';
import { albumKeyOf, trackPathOf, type Album, type AlbumKey } from '../host/libraryContract.ts';
import type { Store } from '../kit/store.ts';
import { evalPatternPreview, type PatternPreview } from '../track/patternPreview.ts';
import { DEFAULT_LIST_SORT, type ListSort } from './album-list/listSort.ts';
import { libraryTracksAtom, type LibraryTracksService } from './libraryTracks.ts';

// 专辑页「自定义字符串」一档的排序串与分节串，以及对各张专辑首曲求出的值

export const PATTERN_KINDS = ['sort', 'section'] as const;
export type PatternKind = (typeof PATTERN_KINDS)[number];

/** 写成 type 而不是 interface：要直接存进 config。空串是没设 */
export type AlbumPatterns = {
  readonly version: 1;
  readonly sort: string;
  readonly section: string;
};

const PREF = defineConfigPref<AlbumPatterns>(
  'defaultTheme.browser.albumPatterns',
  { version: 1, sort: '', section: '' },
  (raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
    if (Reflect.get(raw, 'version') !== 1) return undefined;
    const text = (kind: PatternKind) => {
      const value: unknown = Reflect.get(raw, kind);
      return typeof value === 'string' ? value : '';
    };
    return { version: 1, sort: text('sort'), section: text('section') };
  },
);

/**
 * 每批求值的首曲数。按实测，宿主空闲时 2000 首一批约 32 ms，与其他读取同时进行时到 170 ms；
 * 批小些，每次占宿主主线程的时间短些
 */
const BATCH_SIZE = 1000;

export interface PatternState {
  /** 空串是没设 */
  readonly pattern: string;
  /** 宿主能否编译这个串；没设、还没校验完或校验没有答复时为 null */
  readonly usable: boolean | null;
  /** idle：没有要求值，或串不能用；failed：校验或求值没有答复，可以重试 */
  readonly status: 'idle' | 'loading' | 'ready' | 'failed';
  /**
   * 各张专辑首曲求出的值，按专辑键；求值失败、宿主读不到信息或值为空串的专辑不在里面。这个串还没求出过时为 null。
   * 整库副本换代后重求期间留着上一份
   */
  readonly values: ReadonlyMap<AlbumKey, string> | null;
}

export type AlbumPatternsState = Readonly<Record<PatternKind, PatternState>>;

const EMPTY: PatternState = { pattern: '', usable: null, status: 'idle', values: null };
const stateAtom = atom<AlbumPatternsState>({ sort: EMPTY, section: EMPTY });
export const albumPatternsAtom: Atom<AlbumPatternsState> = atom((get) => get(stateAtom));

/** 串设了且没有确认无法编译：菜单里出「自定义字符串」这一档，选了它的照它排序或分节 */
export function patternUsable(state: PatternState): boolean {
  return state.pattern !== '' && state.usable !== false;
}

/** 选了「自定义字符串」而排序串不能用时按缺省排序；存着的偏好由调用方原样留着 */
export function usableListSort(sort: ListSort, state: PatternState): ListSort {
  return sort.field === 'custom' && !patternUsable(state) ? DEFAULT_LIST_SORT : sort;
}

export type AlbumPatternsFace = ConfigPrefFace & {
  titleformat: Pick<typeof fb.titleformat, 'evalBatch'>;
};

export interface AlbumPatternsService {
  /** 连上宿主、串读回时兑现，不会拒绝 */
  readonly ready: Promise<void>;
  /** 改一个串并写进 config，立即生效；写入成功答 true，失败时新串仍生效，再调一次会重试写入 */
  set(kind: PatternKind, pattern: string): Promise<boolean>;
  /**
   * 用 `pattern` 对这几张专辑的首曲求值，`values` 与专辑一一对应，不改动任何状态。整库副本还没读到时答 failed
   */
  preview(pattern: string, albums: readonly Album[]): Promise<PatternPreview>;
  /** 要用求出的值：登记整库副本，按当前代次对设了的串求值。返回的函数撤销这一次登记 */
  want(): () => void;
  /** 重新校验没有答复的串，再重求失败的 */
  retry(): Promise<void>;
  dispose(): void;
}

/**
 * 启动专辑的排序串与分节串：读回 config 里的两个串，向宿主校验能否编译。有人要值时，对整库副本里每张专辑
 * 的首曲（碟号、曲号序）求值；整库副本每换一代整份重求，换了串或释放时未完成的求值作废
 */
export function startAlbumPatterns(
  store: Store,
  tracks: Pick<LibraryTracksService, 'want'>,
  host: AlbumPatternsFace = fb,
  writer?: Pick<ConfigWriter, 'set'>,
): AlbumPatternsService {
  store.set(stateAtom, { sort: EMPTY, section: EMPTY });
  const prefs = startConfigPrefs(store, [PREF], host, writer);
  let disposed = false;
  let wanters = 0;
  let releaseTracks: (() => void) | undefined;
  const serial: Record<PatternKind, number> = { sort: 0, section: 0 };
  /** 已求过（或正在求）的是哪个串的哪一代整库副本 */
  const loaded: Record<PatternKind, string> = { sort: '', section: '' };

  const cell = (kind: PatternKind) => store.get(stateAtom)[kind];
  const update = (kind: PatternKind, change: Partial<PatternState>) =>
    store.set(stateAtom, { ...store.get(stateAtom), [kind]: { ...cell(kind), ...change } });

  /** 空路径数组只编译不求值：宿主编译失败答 `INVALID_PARAMS` */
  async function check(kind: PatternKind): Promise<void> {
    const { pattern } = cell(kind);
    if (pattern === '' || cell(kind).usable !== null) return;
    const mine = ++serial[kind];
    const answer = await settle(() => host.titleformat.evalBatch(pattern, []));
    if (disposed || mine !== serial[kind]) return;
    if (answer?.success === true) update(kind, { usable: true });
    else if (answer?.code === 'INVALID_PARAMS') update(kind, { usable: false });
    else update(kind, { status: 'failed' });
    await load(kind);
  }

  async function load(kind: PatternKind, force = false): Promise<void> {
    const { pattern, usable } = cell(kind);
    const library = store.get(libraryTracksAtom);
    if (disposed || wanters === 0 || pattern === '' || usable !== true) return;
    if (library.status !== 'ready' || library.generation === 0) return;
    const token = `${library.generation}\u0000${pattern}`;
    if (!force && loaded[kind] === token) return;
    loaded[kind] = token;
    const mine = ++serial[kind];
    const alive = () =>
      !disposed &&
      mine === serial[kind] &&
      store.get(libraryTracksAtom).generation === library.generation;
    update(kind, { status: 'loading' });
    const leaders = [...library.byAlbum].flatMap(([key, rows]) =>
      rows[0] ? [{ key, path: trackPathOf(rows[0]) }] : [],
    );
    const values = new Map<AlbumKey, string>();
    for (let start = 0; start < leaders.length; start += BATCH_SIZE) {
      const batch = leaders.slice(start, start + BATCH_SIZE);
      const rows = await evalBatchRows(
        host,
        pattern,
        batch.map((leader) => leader.path),
        alive,
      );
      if (!alive()) return;
      if (!rows) {
        loaded[kind] = '';
        update(kind, { status: 'failed' });
        return;
      }
      batch.forEach((leader, at) => {
        const row = rows[at];
        if (row?.success && row.infoAvailable !== false && row.result)
          values.set(leader.key, row.result);
      });
    }
    update(kind, { status: 'ready', values });
  }

  function loadAll(): void {
    for (const kind of PATTERN_KINDS) void load(kind);
  }

  /** 串换了：作废手上的值与未完成的求值，重新校验 */
  function syncPatterns(): void {
    const next = store.get(PREF.atom);
    for (const kind of PATTERN_KINDS) {
      if (next[kind] === cell(kind).pattern) continue;
      serial[kind] += 1;
      loaded[kind] = '';
      update(kind, { ...EMPTY, pattern: next[kind] });
      void check(kind);
    }
  }

  const offPref = store.sub(PREF.atom, syncPatterns);
  const offTracks = store.sub(libraryTracksAtom, loadAll);
  syncPatterns();

  return {
    ready: prefs.ready,
    set: (kind, pattern) => prefs.set(PREF, { ...store.get(PREF.atom), [kind]: pattern }),
    async preview(pattern, albums) {
      const library = store.get(libraryTracksAtom);
      if (library.status !== 'ready' && albums.length > 0) return { status: 'failed' };
      const paths = albums.map((album) => {
        const first = library.byAlbum.get(albumKeyOf(album))?.[0];
        return first ? trackPathOf(first) : '';
      });
      return evalPatternPreview(host, pattern, paths);
    },
    want() {
      if (disposed) return () => {};
      wanters += 1;
      releaseTracks ??= tracks.want();
      loadAll();
      let released = false;
      return () => {
        if (released || disposed) return;
        released = true;
        wanters -= 1;
        if (wanters > 0) return;
        releaseTracks?.();
        releaseTracks = undefined;
      };
    },
    async retry() {
      if (disposed) return;
      await Promise.all(
        PATTERN_KINDS.map((kind) =>
          cell(kind).usable === null ? check(kind) : load(kind, cell(kind).status === 'failed'),
        ),
      );
    },
    dispose() {
      disposed = true;
      serial.sort += 1;
      serial.section += 1;
      offPref();
      offTracks();
      releaseTracks?.();
      releaseTracks = undefined;
      prefs.dispose();
    },
  };
}
