import { Library20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type RefCallback,
} from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { CommandBar } from '../../kit/CommandBar.tsx';
import { useService } from '../../kit/useService.ts';
import { useViewSwitch } from '../../motion/useViewSwitch.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';
import { createSnapshotSlot } from '../../nav/navHistory.ts';
import { usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { TableSort } from '../../table/TrackTableHeader.tsx';
import { beginTrackDrag } from '../../track/drop/beginTrackDrag.ts';
import { dropsKey } from '../../track/drop/drops.ts';
import { useFilterSurface } from '../../track/FilterSurface.tsx';
import { TRACK_FILTER_CODEC, type TrackFilter } from '../../track/trackFilter.ts';
import { readTableSort } from '../../table/useTableSnapshot.ts';
import { choice, finite, textOrNull } from '../../kit/jsonRead.ts';
import { recordOf } from '../../kit/localPref.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { albumsKey } from '../albumServices.ts';
import { albumsAtom } from '../albums.ts';
import { STANDARD_GRID_SHAPE } from '../cover-tile/CoverGrid.tsx';
import { ARTIST_GRID_SHAPE } from '../cover-tile/ObjectTile.tsx';
import { dragAlbums, dragTracks } from '../trackDrag.ts';
import type { SearchMenuService } from './menus/searchMenu.ts';
import { SearchResultMenu } from './menus/SearchResultMenu.tsx';
import {
  readSearchView,
  saveSearchView,
  SEARCH_VIEWS,
  type SearchView,
} from './results/searchView.ts';
import { SearchViewSwitch } from './results/SearchViewSwitch.tsx';
import { LibraryOverview } from './LibraryOverview.tsx';
import { ResultZone } from './overview/Overview.tsx';
import { useSearchSession } from './searchContext.ts';
import { SearchFeedback } from './SearchFeedback.tsx';
import { SearchFieldMenu } from './SearchFieldMenu.tsx';
import { searchHitKey, SEARCH_SCOPES, type SearchHit, type SearchScope } from './searchQuery.ts';
import { SearchResultList } from './SearchResultList.tsx';
import { SearchResultRow } from './SearchResultRow.tsx';
import { SearchResultTile } from './SearchResultTile.tsx';
import type { SearchResultsService } from './searchResults.ts';
import { searchKey, type SearchCategory } from './searchServices.ts';
import { SearchTracksBar, SearchTracksFilter, SearchTracksTable } from './tracks/SearchTracks.tsx';
import type { SearchTracksService } from './tracks/searchTracks.ts';
import { useSearchTracks } from './tracks/useSearchTracks.ts';
import { useScrollBack } from './useScrollBack.ts';
import { useTabsTier } from './useTabsTier.ts';
import styles from './LibraryResults.module.css';

interface LibrarySnapshot {
  readonly category: SearchCategory;
  readonly top: number;
  readonly active: string | null;
  readonly view: SearchView;
  readonly loaded: number;
  readonly field: SearchScope;
  /** 「曲目」一类的筛选与排序 */
  readonly filter: TrackFilter;
  readonly sort: TableSort | null;
}
const CATEGORIES = [
  'all',
  'artists',
  'albums',
  'tracks',
] as const satisfies readonly SearchCategory[];
const SLOT = createSnapshotSlot<LibrarySnapshot>({
  name: 'searchResults',
  codec: {
    encode: (saved) => ({ ...saved, filter: TRACK_FILTER_CODEC.encode(saved.filter) }),
    decode(value) {
      const saved = recordOf(value);
      const category = choice(CATEGORIES, saved.category);
      const view = choice(SEARCH_VIEWS, saved.view);
      const field = choice(SEARCH_SCOPES, saved.field);
      const top = finite(saved.top);
      const loaded = finite(saved.loaded);
      const active = textOrNull(saved.active);
      const filter = TRACK_FILTER_CODEC.decode(saved.filter);
      const sort = readTableSort(saved.sort);
      if (
        !category ||
        !view ||
        !field ||
        top === undefined ||
        loaded === undefined ||
        active === undefined ||
        !filter ||
        sort === undefined
      )
        return undefined;
      return { category, top, active, view, loaded, field, filter, sort };
    },
  },
});
const LIST_CELL = { width: null, height: 56, stretch: true } as const;
const ALBUM_GRID = { shape: STANDARD_GRID_SHAPE } as const;
const ARTIST_GRID = { shape: ARTIST_GRID_SHAPE } as const;
const playsOnEnter = (hit: SearchHit) => hit.kind === 'track';
/** 命令栏的宽度，像素：带文字与只留图标。「曲目」有字段▾、筛选、排序、视图四枚键，其余分类至多两枚 */
const TRACK_TOOLS = { labelled: 430, icons: 148 };
const TOOLS = { labelled: 220, icons: 72 };

export interface LibraryResultsProps {
  readonly text: string;
  readonly results: SearchResultsService;
  readonly menu: SearchMenuService;
  readonly tracks: SearchTracksService;
  /** 分类由结果页按历史记录给 */
  readonly category: SearchCategory;
  onCategory(category: SearchCategory): void;
  /** 分类页签，`narrow` 时收成下拉；`measure` 挂在页签的外层上，量它占多宽 */
  renderTabs(narrow: boolean, measure: RefCallback<HTMLElement>): ReactNode;
  /**
   * 合看时接在媒体库后面的在线一区。给了时媒体库只露预览、带区标题，没有命中就整区不出。
   * 参数是这页的滚动区，那一区的曲目表按它虚拟化
   */
  renderOnline?(scroller: HTMLElement | null): ReactNode;
  /** 媒体库没有匹配时切到在线音乐范围；不给时不出这个键 */
  onSearchOnline?(): void;
}

/**
 * 结果页里媒体库的部分：分类页签兼作命令栏，下面是「全部」的总览、各类的列表或「曲目」的表格；
 * 与在线结果合看时各分类都是预览，后面接在线一区
 */
export function LibraryResults({
  text,
  results,
  menu,
  tracks,
  category,
  onCategory,
  renderTabs,
  renderOnline,
  onSearchOnline,
}: LibraryResultsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const catalog = useAtomValueRawSync(albumsAtom);
  const merged = renderOnline !== undefined;
  const session = useSearchSession();
  const search = useService(searchKey);
  const store = useStore();
  const state = useAtomValueRawSync(results.state);
  const albums = useAtomValueRawSync(results.albums);
  const artists = useAtomValueRawSync(results.artists);
  const best = useAtomValueRawSync(results.best);
  const notice = useAtomValueRawSync(useService(objectOpenerKey).notice);
  const playNotice = useAtomValueRawSync(search.notice);
  const menuFailed = useAtomValueRawSync(menu.notice);
  const field = useAtomValueRawSync(results.scope);
  const chooseField = (next: SearchScope) => {
    results.setScope(next);
    tracks.setScope(next);
  };
  const [active, setActive] = useState<string | null>(null);
  const [view, setView] = useState<SearchView>(readSearchView);
  const [menuAt, setMenuAt] = useState<TablePoint | null>(null);
  /** 菜单对着卡片打开，不是列表里的行 */
  const [menuOnCard, setMenuOnCard] = useState(false);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { restore: restoreScroll, cancel: cancelRestore } = useScrollBack();
  const pending = useRef<LibrarySnapshot | null>(null);
  const ready = state.status !== 'loading' && state.status !== 'idle';
  const artistHits = useMemo(
    () => artists.map((artist) => ({ kind: 'artist', artist }) as const),
    [artists],
  );
  const albumHits = useMemo(
    () => albums.map((album) => ({ kind: 'album', album }) as const),
    [albums],
  );
  const trackHits = useMemo(
    () => state.tracks.map((track) => ({ kind: 'track', track }) as const),
    [state.tracks],
  );
  const table = category === 'tracks' && !merged;
  const tracksModel = useSearchTracks(tracks, table);
  const { tier, row: controlsRow, tabs: tabsRef } = useTabsTier(table ? TRACK_TOOLS : TOOLS);
  // 结果页的筛选只弹出、不嵌入页面，所以没有要记住的固定与展开
  const surface = useFilterSurface({
    docked: false,
    expanded: false,
    narrow: tier === 'narrow',
    onDock: () => {},
    onExpand: () => {},
  });
  usePageSnapshot(
    SLOT,
    {
      capture: () => ({
        category,
        view,
        top: scroller?.scrollTop ?? 0,
        active,
        loaded: state.tracks.length,
        field,
        filter: store.get(tracks.filter.state),
        sort: store.get(tracks.sort),
      }),
      restore: (snapshot) => {
        pending.current = snapshot;
        setView(snapshot.view);
        results.setScope(snapshot.field);
        tracks.setScope(snapshot.field);
        tracks.filter.restore(snapshot.filter);
        tracks.setSort(snapshot.sort);
      },
    },
    ready && !!scroller,
  );
  // 分类或来源由页面换过来时关菜单、清选中、回到顶上；后退时留给恢复现场的 effect
  const shown = `${category}:${merged}`;
  const lastShown = useRef(shown);
  useLayoutEffect(() => {
    if (lastShown.current === shown) return;
    lastShown.current = shown;
    if (pending.current) return;
    menu.close();
    setMenuAt(null);
    setActive(null);
    cancelRestore();
    if (scroller) scroller.scrollTop = 0;
  }, [shown, menu, scroller, cancelRestore]);
  // 排在恢复现场的 effect 之前：同一次提交里恢复会先清掉 pending，排在后面就看不到它，返回时会误播切分类的上滑
  useViewSwitch({ current: scroller }, `${shown}:${view}`, () => pending.current !== null);
  useLayoutEffect(() => {
    const saved = pending.current;
    if (!saved || saved.category !== category || saved.view !== view || !scroller || !ready) return;
    if (state.loadingMore) return;
    if (
      saved.loaded > state.tracks.length &&
      state.total !== null &&
      state.tracks.length < state.total &&
      !state.moreFailed &&
      !state.limited
    ) {
      void results.more(saved.loaded);
      return;
    }
    pending.current = null;
    setActive(saved.active);
    restoreScroll(scroller, saved.top);
    if (saved.active && !session.open) {
      const item = scroller.querySelector<HTMLElement>(
        `[data-search-hit="${CSS.escape(encodeURIComponent(saved.active))}"]`,
      );
      // 列表里的项拿不了焦点，焦点归它所在的列表
      const list = (item ?? scroller).querySelector<HTMLElement>('[data-search-list]');
      (item?.closest<HTMLElement>('[data-search-list]') ?? item ?? list ?? scroller).focus({
        preventScroll: true,
      });
    }
  }, [category, view, scroller, session.open, ready, results, state, restoreScroll]);

  const activate = useCallback(
    (hit: SearchHit, play = false) => {
      setActive(searchHitKey(hit));
      session.activate(hit, text, play);
    },
    [session, text],
  );
  const openMenu = useCallback(
    (hit: SearchHit, at: TablePoint, selection: readonly SearchHit[] = [hit], card = false) => {
      if (hit.kind === 'artist') return;
      setActive(searchHitKey(hit));
      void menu.open(hit, selection);
      setMenuAt(at);
      setMenuOnCard(card);
    },
    [menu],
  );
  const openCardMenu = useCallback(
    (hit: SearchHit, at: TablePoint, selection?: readonly SearchHit[]) =>
      openMenu(hit, at, selection, true),
    [openMenu],
  );
  const drops = useService(dropsKey);
  const albumDrag = useService(albumsKey).drag;
  const dragHit = useCallback(
    (hit: SearchHit, event: DragEvent<HTMLElement>, picked: readonly SearchHit[] = [hit]) => {
      if (hit.kind === 'artist') return;
      if (hit.kind === 'album') {
        beginTrackDrag(drops, event, dragAlbums([hit.album], t, albumDrag));
        return;
      }
      // 搜索结果只带部分字段，没有路径的曲目拖不出去
      const tracks = picked.flatMap((item) => {
        if (item.kind !== 'track' || !item.track.path) return [];
        const { path, subsong = 0, title = '', album = '', handle } = item.track;
        return [{ path, subsong, title, album, handle }];
      });
      const lead = tracks.find(({ handle }) => handle === hit.track.handle);
      beginTrackDrag(drops, event, lead ? dragTracks(tracks, t, lead) : null);
    },
    [drops, albumDrag, t],
  );
  const notices = (
    <>
      {menuFailed && (
        <PageNotice className={styles.notice} intent="warning">
          {t('album.commandFailed')}
        </PageNotice>
      )}
      {(notice || playNotice) && (
        <PageNotice className={styles.notice} intent="warning">
          {t(notice ?? playNotice ?? 'album.playFailed')}
        </PageNotice>
      )}
    </>
  );
  const counted = (count: number, one: MessageKey, many: MessageKey) =>
    count
      ? [t(plural(count, one, many), { count: new Intl.NumberFormat(locale).format(count) })]
      : [];
  const wants = (one: SearchCategory) => category === 'all' || category === one;
  const counts = [
    ...(wants('artists')
      ? counted(artists.length, 'search.artistCountOne', 'search.artistCount')
      : []),
    ...(wants('albums') ? counted(albums.length, 'search.albumCountOne', 'search.albumCount') : []),
    ...(wants('tracks')
      ? counted(state.total ?? 0, 'album.menuTracksOne', 'album.menuTracks')
      : []),
  ];
  // 读完了、这一类没有命中：合看时整区不出，在线结果顶上来
  const missing = state.status === 'ready' && catalog.status === 'ready' && counts.length === 0;
  const overview = (
    <LibraryOverview
      category={category}
      best={best}
      artists={artistHits}
      albums={albumHits}
      tracks={trackHits}
      scroller={scroller}
      active={active}
      onActive={setActive}
      onActivate={activate}
      onMenu={openMenu}
      onCardMenu={openCardMenu}
      onDrag={dragHit}
      onCategory={onCategory}
    />
  );
  const fieldMenu = (
    <SearchFieldMenu
      scope={field}
      scopes={SEARCH_SCOPES}
      labelled={tier === 'wide'}
      onScope={chooseField}
    />
  );
  return (
    <>
      <div ref={controlsRow} className={styles.controls} data-search-controls>
        {renderTabs(tier === 'narrow', tabsRef)}
        {table ? (
          <SearchTracksBar model={tracksModel} surface={surface} tier={tier} field={fieldMenu} />
        ) : (
          <CommandBar
            tier={tier}
            label={t('query.toolbar')}
            view={
              <>
                {fieldMenu}
                {category !== 'all' && !merged && (
                  <SearchViewSwitch
                    view={view}
                    labelled={tier === 'wide'}
                    onChange={(next) => {
                      menu.close();
                      setMenuAt(null);
                      setView(next);
                      saveSearchView(next);
                    }}
                  />
                )}
              </>
            }
          />
        )}
      </div>
      {table && <SearchTracksFilter model={tracksModel} surface={surface} />}
      <div
        ref={setScroller}
        className={styles.scroller}
        tabIndex={-1}
        data-search-scroller
        aria-busy={state.status === 'loading'}
      >
        {merged ? (
          <>
            {!missing && (
              <ResultZone
                title={t('online.scopeLibrary')}
                mark={<Library20Regular />}
                counts={counts}
                onOpen={() => onCategory(category)}
              >
                {overview}
              </ResultZone>
            )}
            {!missing && <SearchFeedback results={results} category={category} />}
            {notices}
            {renderOnline(scroller)}
          </>
        ) : category === 'all' ? (
          <>
            <ResultZone>{overview}</ResultZone>
            <SearchFeedback results={results} onSearchOnline={onSearchOnline} />
            {notices}
          </>
        ) : category === 'tracks' ? (
          <SearchTracksTable
            model={tracksModel}
            scroller={scroller}
            label={t('search.tracks')}
            empty={
              <SearchFeedback results={results} category="tracks" onSearchOnline={onSearchOnline} />
            }
          />
        ) : (
          <SearchResultList
            key={category}
            items={category === 'artists' ? artistHits : albumHits}
            keyOf={searchHitKey}
            cell={view === 'grid' ? (category === 'artists' ? ARTIST_GRID : ALBUM_GRID) : LIST_CELL}
            playsOnEnter={playsOnEnter}
            renderItem={(hit, props) =>
              view === 'grid' && hit.kind !== 'track' ? (
                <SearchResultTile hit={hit} {...props} />
              ) : (
                <SearchResultRow hit={hit} option {...props} />
              )
            }
            label={t(`search.${category}`)}
            scroller={scroller}
            active={active}
            onActive={setActive}
            onActivate={activate}
            view={view}
            onMenu={view === 'grid' ? openCardMenu : openMenu}
            onAll={async () => (category === 'artists' ? artistHits : albumHits)}
          />
        )}
        {!merged && (category === 'artists' || category === 'albums') && (
          <SearchFeedback results={results} category={category} onSearchOnline={onSearchOnline} />
        )}
        {!merged && category !== 'all' && notices}
      </div>
      <SearchResultMenu
        menu={menu}
        at={menuAt}
        modal={menuOnCard}
        text={text}
        onClose={() => setMenuAt(null)}
      />
    </>
  );
}
