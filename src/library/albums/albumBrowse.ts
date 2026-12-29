import type { ConfigWriter } from '../../host/configWrite.ts';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import type { ConfigPrefFace, ConfigPersistence } from '../../host/configPref.ts';
import type { Store } from '../../kit/store.ts';
import { albumsAtom, startAlbums, type AlbumsFace, type AlbumsMirror } from '../albums.ts';
import { albumSearchHitsAtom, startAlbumSearchHits } from './albumSearchHits.ts';
import type { AlbumSearchHitsFace } from './albumSearchHits.ts';
import { filterAlbums, sectionAlbums, sortAlbums, type AlbumSection } from '../albumSections.ts';
import { artistCreditsAtom, startArtistCredits } from './artistCredits.ts';
import type { ArtistCreditsFace } from './artistCredits.ts';
import { libraryTracksAtom } from '../libraryTracks.ts';
import { playStatsAtom } from '../playStats.ts';
import { isStatsField, sortListAlbums } from '../album-list/listSort.ts';
import { listPrefsAtom } from '../album-list/listPrefs.ts';
import { albumPatternsAtom, type PatternKind, type PatternState } from '../albumPatterns.ts';
import { ALBUMS_PANE, browserPrefsAtom, wallSortAtom } from './browserPrefs.ts';
import {
  collapsedSectionsAtom,
  startCollapsedSections,
  type CollapsedSections,
} from './collapsedSections.ts';
import {
  albumGroupsAtom,
  albumKeyOf,
  builtinKeysOf,
  type Album,
} from '../../host/libraryContract.ts';
import { linkedCounts, settleLinkedFacets } from '../../track/filter-pane/linkedFacets.ts';
import {
  albumFacetIndexOf,
  applyFacets,
  EMPTY_FACET_SELECTION,
  FACET_FIELDS,
  facetOptionsOf,
  hasFacetSelection,
  pruneFacetSelection,
  toggleFacet,
  type FacetField,
  type FacetOptions,
  type FacetSelection,
} from './facets.ts';
import { libraryRootsAtom } from './libraryRoots.ts';
import { EMPTY_QUERY_INPUT, queryInputText, type QueryInput } from '../../track/queryInput.ts';

// 专辑页的浏览状态：清单 → 筛选 → 过滤 → 排序 → 分节。换分节、换排序都不打宿主；打宿主的是清单
// 本身、过滤词的曲目级命中、库根、艺术家档的署名表与折叠状态，各归各的服务
// 过滤词与筛选的勾选只活在这一次运行里；折叠了哪些节写进 config，跨重启记住

/**
 * 此刻画哪一态。disabled：库没开，先于一切；loading：首次读取还没回来，或分节依据要的数据还在等；
 * empty：库开着但一张都没有；noMatch：有清单、过滤后一张不剩，曲目级命中还在路上时不判；
 * ready：照常画，读取失败（另有横幅）与宿主未连接也归这里
 */
export type BrowsePhase = 'disabled' | 'loading' | 'empty' | 'noMatch' | 'ready';

export interface AlbumBrowseState {
  /** 搜索框的输入：模式与两份草稿；只有当前模式的那份参与过滤 */
  readonly input: QueryInput;
  /** 高级查询宿主认不出；过滤仍按上一份命中 */
  readonly invalid: boolean;
  readonly facets: FacetSelection;
  /** 当前分节依据下折叠了的节，按节键；null 是「未知」节 */
  readonly collapsed: ReadonlySet<string | null>;
  readonly sections: readonly AlbumSection[];
  /** 平铺档只有一个键为 null 的节，不画节头 */
  readonly headers: boolean;
  /** 艺术家档里一张专辑可能出现在几节 */
  readonly repeats: boolean;
  /** 过滤后有几张；艺术家档里一张占几块也只算一张 */
  readonly shown: number;
  readonly phase: BrowsePhase;
}

const inputAtom = atom<QueryInput>(EMPTY_QUERY_INPUT);
const facetSelectionAtom = atom<FacetSelection>(EMPTY_FACET_SELECTION);

/** 只按搜索框过滤，筛选栏的勾选不算；没有过滤时就是清单本身 */
const searchedAtom = atom((get): readonly Album[] => {
  const { albums } = get(albumsAtom);
  const input = get(inputAtom);
  if (queryInputText(input).trim() === '') return albums;
  const { hits } = get(albumSearchHitsAtom);
  if (input.mode !== 'advanced') return filterAlbums(albums, input.text, hits);
  // 高级查询只看曲目命中：含命中曲目的整张专辑留下；还没有命中（在路上头一份、失败）时不筛
  return hits === null ? albums : albums.filter((album) => hits.has(albumKeyOf(album)));
});

const facetIndexAtom = atom((get) => albumFacetIndexOf(get(albumsAtom).albums));
/** 联动计数只数搜索框筛出的专辑；null 是全部 */
const facetBaseAtom = atom((get): ReadonlySet<string> | null => {
  const searched = get(searchedAtom);
  return searched === get(albumsAtom).albums ? null : new Set(searched.map(albumKeyOf));
});

/** 整个媒体库的取值与张数 */
export const allFacetOptionsAtom: Atom<FacetOptions> = atom((get) =>
  facetOptionsOf(linkedCounts(get(facetIndexAtom), EMPTY_FACET_SELECTION, null, FACET_FIELDS)),
);
/** 满足搜索与上面各节勾选的取值与张数 */
export const facetOptionsAtom: Atom<FacetOptions> = atom((get) =>
  facetOptionsOf(
    linkedCounts(
      get(facetIndexAtom),
      get(facetSelectionAtom),
      get(facetBaseAtom),
      get(ALBUMS_PANE.order),
    ),
  ),
);

const filteredAtom = atom((get) => {
  const filtered = applyFacets(get(searchedAtom), get(facetSelectionAtom));
  const { sort, seed, custom } = get(wallSortAtom);
  if (!custom) return sortAlbums(filtered, get(browserPrefsAtom).sort);
  const { byAlbum } = get(libraryTracksAtom);
  const stats = isStatsField(sort.field) ? get(playStatsAtom).byHandle : null;
  const values = sort.field === 'custom' ? get(albumPatternsAtom).sort.values : null;
  return sortListAlbums(filtered, sort, {
    seed,
    tracksOf: (album) => byAlbum.get(albumKeyOf(album)),
    statsOf: (track) => stats?.get(track.handle),
    customOf: (album) => values?.get(albumKeyOf(album)),
  });
});

/** 当前形态的排序与分节用不用「自定义字符串」一档 */
export const patternsInUseAtom: Atom<Readonly<Record<PatternKind, boolean>>> = atom((get) => {
  const { dimension, form } = get(browserPrefsAtom);
  const sortField = form === 'wall' ? get(wallSortAtom).sort.field : get(listPrefsAtom).sort.field;
  return { sort: sortField === 'custom', section: dimension === 'custom' };
});

/** 排序串或分节串的值：求出过一份就用它，换代重求期间不再等 */
function patternPhase(state: PatternState): 'waiting' | 'failed' | 'ready' {
  if (state.values !== null) return 'ready';
  return state.status === 'failed' ? 'failed' : 'waiting';
}

/**
 * 当前分节依据与排序要的外部数据到没到：艺术家档等署名表（读失败是 failed），一级目录档等库根那一次读取，
 * 自定义字符串一档等第一份求出的值，其余档不用等。排序串求值失败时照常分节，没有值的专辑排最后。
 * 没到时一节都不出，骨架与横幅由 phase 与界面画
 */
const sectioningAtom = atom((get): 'waiting' | 'failed' | 'ready' => {
  const dimension = get(browserPrefsAtom).dimension;
  const patterns = get(albumPatternsAtom);
  const inUse = get(patternsInUseAtom);
  if (inUse.sort && patternPhase(patterns.sort) === 'waiting') return 'waiting';
  if (inUse.section) return patternPhase(patterns.section);
  if (dimension === 'libraryRoot') return get(libraryRootsAtom).loaded ? 'ready' : 'waiting';
  if (dimension !== 'artist') return 'ready';
  const credits = get(artistCreditsAtom);
  if (credits.credits !== null) return 'ready';
  return credits.status === 'failed' ? 'failed' : 'waiting';
});

/**
 * 分节已经排定：清单读回过，当前分节依据要的数据也到了。没排定时看得见的专辑是临时的空清单，
 * 多选不按它剔选中
 */
export const sectionsSettledAtom: Atom<boolean> = atom((get) => {
  const status = get(albumsAtom).status;
  return (status === 'ready' || status === 'failed') && get(sectioningAtom) === 'ready';
});

/** 过滤后按当前分节依据分好的节；不含折叠状态，开合一节时不变 */
export const albumSectionsAtom: Atom<readonly AlbumSection[]> = atom((get) => {
  if (get(sectioningAtom) !== 'ready') return [];
  const credits = get(artistCreditsAtom).credits;
  const groups = get(albumGroupsAtom);
  const roots = get(libraryRootsAtom);
  const dimension = get(browserPrefsAtom).dimension;
  const values = dimension === 'custom' ? get(albumPatternsAtom).section.values : null;
  return sectionAlbums(get(filteredAtom), dimension, {
    roots: roots.roots.map((root) => root.absolutePath).filter((path) => path.length > 0),
    relativeBase: roots.relativeBase,
    customOf: (album) => values?.get(albumKeyOf(album)),
    creditsOf: (album) => {
      // 署名表按宿主规则的键给出；按归并字符串归并的专辑合并它各曲宿主规则键下的署名
      const keys = builtinKeysOf(albumKeyOf(album), groups);
      if (keys.length === 1 && keys[0]) return credits?.get(keys[0]) ?? [];
      return [...new Set(keys.flatMap((key) => credits?.get(key) ?? []))];
    },
  });
});

const phaseAtom = atom((get): BrowsePhase => {
  const albums = get(albumsAtom);
  const count = albums.albums.length;
  if (!albums.enabled) return 'disabled';
  if (albums.status === 'loading' && count === 0) return 'loading';
  if (get(sectioningAtom) === 'waiting' && count > 0) return 'loading';
  if (albums.status === 'ready' && count === 0) return 'empty';
  const filtering =
    queryInputText(get(inputAtom)).trim() !== '' || hasFacetSelection(get(facetSelectionAtom));
  const pending = get(albumSearchHitsAtom).pending;
  if (count > 0 && get(filteredAtom).length === 0 && filtering && !pending) return 'noMatch';
  return 'ready';
});

/** 搜索、分面、计数与阶段。页头与筛选只读这一份：开合一节时它不变，页面不跟着整页重渲染 */
export type AlbumFilterState = Pick<
  AlbumBrowseState,
  'input' | 'invalid' | 'facets' | 'shown' | 'phase'
>;

export const albumFilterStateAtom: Atom<AlbumFilterState> = atom((get) => ({
  input: get(inputAtom),
  invalid: get(albumSearchHitsAtom).invalid,
  facets: get(facetSelectionAtom),
  shown: get(filteredAtom).length,
  phase: get(phaseAtom),
}));

export const albumBrowseAtom: Atom<AlbumBrowseState> = atom((get) => {
  const dimension = get(browserPrefsAtom).dimension;
  return {
    ...get(albumFilterStateAtom),
    collapsed: get(collapsedSectionsAtom),
    sections: get(albumSectionsAtom),
    headers: dimension !== 'album',
    repeats: dimension === 'artist',
  };
});

/** 看得见的专辑按阅读顺序排开，折叠的节不算；艺术家档的副本各占一位。多选按它记 */
export const visibleAlbumsAtom: Atom<readonly Album[]> = atom((get) => {
  const { sections, collapsed, headers } = get(albumBrowseAtom);
  return sections.flatMap((section) =>
    headers && collapsed.has(section.key) ? [] : section.albums,
  );
});

export type AlbumBrowseFace = AlbumsFace & ArtistCreditsFace & AlbumSearchHitsFace & ConfigPrefFace;

export interface AlbumBrowseService {
  readonly persistence: ConfigPersistence;
  /** 连上宿主、清单与折叠状态的初读做完时兑现，不会拒绝 */
  readonly ready: Promise<void>;
  /** 搜索框的输入变了：普通词按专辑字段加曲目命中过滤，高级查询交宿主求值、命中曲目的整张专辑留下 */
  setInput(input: QueryInput): void;
  toggleFacet(field: FacetField, name: string): void;
  /** 换一节的勾选，下面各节对不上的勾选随之去掉 */
  selectFacet(field: FacetField, names: ReadonlySet<string>): void;
  /** 各节的次序变了：按新次序去掉对不上的勾选 */
  settleFacets(): void;
  clearFacets(): void;
  /** 折叠或展开当前分节依据下的一节，并记进 config；平铺档没有节可折 */
  toggleSection(key: string | null): void;
  /** 改折叠存档的整份并记进 config：列表形态的两层开合走这里 */
  updateCollapsed(change: (value: CollapsedSections) => CollapsedSections): void;
  /** 失败横幅上的重试：重读专辑清单，署名表失败过的一并重读 */
  retry(): Promise<void>;
  dispose(): void;
}

/**
 * 启动专辑页的浏览：专辑清单、署名表、曲目级命中与折叠状态四个服务在这里一起起停。库根由 `app/` 另起
 * 分节依据与排序取自 `browserPrefsAtom`，要先启动偏好服务
 */
export function startAlbumBrowse(
  store: Store,
  host: AlbumBrowseFace = fb,
  writer?: Pick<ConfigWriter, 'set'>,
  mirror?: AlbumsMirror,
): AlbumBrowseService {
  store.set(inputAtom, EMPTY_QUERY_INPUT);
  store.set(facetSelectionAtom, EMPTY_FACET_SELECTION);
  const albums = startAlbums(store, host, mirror);
  const credits = startArtistCredits(store, host);
  const hits = startAlbumSearchHits(store, host);
  const collapsed = startCollapsedSections(store, host, writer);
  let disposed = false;
  // 库变了之后筛选里已经没有的值剔掉，否则筛出 0 张，又没有可以取消的那一项
  const offOptions = store.sub(allFacetOptionsAtom, () => {
    const current = store.get(facetSelectionAtom);
    const next = pruneFacetSelection(current, store.get(allFacetOptionsAtom));
    if (next !== current) store.set(facetSelectionAtom, next);
  });
  const settle = (picks: FacetSelection, from: number) => {
    const order = store.get(ALBUMS_PANE.order);
    const index = store.get(facetIndexAtom);
    store.set(
      facetSelectionAtom,
      settleLinkedFacets(index, picks, store.get(facetBaseAtom), order, from),
    );
  };

  return {
    ready: Promise.all([albums.ready, collapsed.ready]).then(() => {}),
    persistence: collapsed.persistence,
    setInput(input) {
      const current = store.get(inputAtom);
      if (
        disposed ||
        (input.mode === current.mode &&
          input.text === current.text &&
          input.advancedText === current.advancedText)
      )
        return;
      store.set(inputAtom, input);
      if (input.mode === 'advanced') hits.query(input.advancedText);
      else hits.search(input.text);
    },
    toggleFacet(field, name) {
      if (disposed) return;
      store.set(facetSelectionAtom, toggleFacet(store.get(facetSelectionAtom), field, name));
    },
    selectFacet(field, names) {
      if (disposed) return;
      const picks = { ...store.get(facetSelectionAtom), [field]: names };
      settle(picks, store.get(ALBUMS_PANE.order).indexOf(field) + 1);
    },
    settleFacets() {
      if (!disposed) settle(store.get(facetSelectionAtom), 0);
    },
    clearFacets() {
      if (!disposed) store.set(facetSelectionAtom, EMPTY_FACET_SELECTION);
    },
    toggleSection(key) {
      if (!disposed) collapsed.toggle(key);
    },
    updateCollapsed(change) {
      if (!disposed) collapsed.update(change);
    },
    async retry() {
      if (disposed) return;
      const creditsFailed = store.get(artistCreditsAtom).status === 'failed';
      await Promise.all([albums.retry(), creditsFailed ? credits.retry() : undefined]);
    },
    dispose() {
      disposed = true;
      offOptions();
      collapsed.dispose();
      hits.dispose();
      credits.dispose();
      albums.dispose();
    },
  };
}
