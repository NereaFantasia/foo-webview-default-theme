import { Spinner } from '@fluentui/react-components';
import { Heart48Regular, Star48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { CoverTheme } from '../../covers/CoverTheme.tsx';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { COMMAND_BAR_TIERS, type CommandBarTier } from '../../kit/CommandBar.tsx';
import { useService } from '../../kit/useService.ts';
import { useWidthTier } from '../../kit/useWidthTier.ts';
import { useChangeFade } from '../../motion/useChangeFade.ts';
import { useViewSwitch } from '../../motion/useViewSwitch.ts';
import { createSnapshotSlot, historyKey } from '../../nav/navHistory.ts';
import {
  favoritesSubject,
  readFavoritesSubject,
  type FavoriteSource,
  type FavoriteTab,
  type PageProps,
} from '../../nav/places.ts';
import { usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { accountFavoritesKey, type FavoritePlace } from '../../playback/accountFavorites.ts';
import { appleLibraryKindOf } from '../../playback/appleLibrary.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import { PREFERRED_PLATFORM } from '../../playback/preferredPlatform.ts';
import { onlineFavoritesKey } from '../../playback/onlineFavorites.ts';
import { onlineKey } from '../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../playback/playback.ts';
import type { RecordedSource } from '../../playback/playbackSource.ts';
import {
  FAVORITE_KINDS,
  type AccountFavoriteEntry,
  type FavoriteKind,
} from '../../server/musicFavorites.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlaylist,
  MusicTrack,
} from '../../server/musicObjects.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { browserPrefsAtom } from '../albums/browserPrefs.ts';
import { STANDARD_GRID_SHAPE } from '../cover-tile/CoverGrid.tsx';
import { shuffled } from '../online/onlineListRows.ts';
import { failureDetail } from '../online/onlineFailure.ts';
import { OnlineFailureView, OnlineNotice, OnlineStaleNotice } from '../online/OnlineListStatus.tsx';
import { playbackPausedAtom } from '../playingAlbum.ts';
import { SearchResultList } from '../search/SearchResultList.tsx';
import { EmptyState } from '../../kit/EmptyState.tsx';
import type { OnlineColumn, OnlineTrackSort } from '../search/online/onlineColumns.ts';
import {
  useBlockedTrack,
  OnlineTrackHeader,
  OnlineTrackRow,
  useUnblock,
} from '../search/online/OnlineItems.tsx';
import { objectTargetOf, OnlineObjectMenu } from '../search/online/OnlineObjectMenu.tsx';
import { OnlineTrackMenu } from '../search/online/OnlineTrackMenu.tsx';
import { useOpenElsewhere } from '../search/online/useElsewhere.ts';
import { usePreviewOnlineTrack } from '../search/online/usePreviewOnlineTrack.ts';
import { onlinePlayKey } from '../search/online/onlinePlay.ts';
import { useOnlineTileActions } from '../search/online/useOnlineTileActions.ts';
import {
  albumText,
  artistText,
  DEFAULT_SORT,
  playlistText,
  TRACK_SORT_FIELDS,
  trackRows,
  WALL_SORT_FIELDS,
  wallRows,
  type FavoriteSort,
  type TrackSortField,
  type WallSortField,
} from './favoritesRows.ts';
import { FavoritesHeader } from './FavoritesHeader.tsx';
import { FAVORITES_VIEW_PREF, lastTabOf } from './favoritesPlace.ts';
import styles from './FavoritesPage.module.css';
import {
  accountSources,
  currentSource,
  FavoritesSourceMenu,
  tabsOf,
} from './FavoritesSourceMenu.tsx';
import {
  FAVORITES_TEXT,
  LIBRARY_TEXT,
  LIKED_TEXT,
  TAB_KINDS,
  TRACK_SORT_LABELS,
  WALL_SORT_LABELS,
} from './favoritesText.ts';
import { libraryLead, LibraryHome } from './LibraryHome.tsx';
import { FavoriteFolders } from './FavoriteFolders.tsx';
import { FavoritesWall } from './FavoritesWall.tsx';
import { useAccountFavorites } from './useAccountFavorites.ts';
import { useAppleLibraryRemoval } from '../../track/appleLibraryRemoval.ts';
import { downloadedPathsAtom, downloadsKey } from '../../track/download/service.ts';
import { canDownloadAtom, downloadEnabledAtom } from '../../track/download/prefs.ts';
import { sourceMark } from '../../track/download/tags.ts';
import { useRetainedEntries } from './useRetainedEntries.ts';
import { usePlayMv } from '../search/online/usePlayMv.ts';

const TRACK_CELL = { width: null, height: 40, stretch: true } as const;
/** 从收藏起播的来源：写「收藏」，点它回到收藏页 */
const FAVORITES_SOURCE: RecordedSource = { kind: 'onlineFavorites', subject: 'track', name: '' };
const keyOfTrack = (track: MusicTrack) => onlineKey(track.ref);
const playsOnEnter = () => true;

/** 一个来源的排序与只看哪些，每个来源各记各的 */
interface SourceView {
  readonly trackSort: FavoriteSort<TrackSortField>;
  readonly wallSort: FavoriteSort<WallSortField>;
  /** 资料库里只看喜爱的 */
  readonly onlyFavorites: boolean;
  /** 资料库的歌曲只看已下载的 */
  readonly onlyDownloaded: boolean;
}
type SourceViews = Readonly<Partial<Record<FavoriteSource, SourceView>>>;
const DEFAULT_VIEW: SourceView = {
  trackSort: DEFAULT_SORT,
  wallSort: DEFAULT_SORT,
  onlyFavorites: false,
  onlyDownloaded: false,
};

interface FavoritesSnapshot {
  readonly views: SourceViews;
  readonly query: string;
  readonly top: number;
}
const SLOT = createSnapshotSlot<FavoritesSnapshot>();

/** 本地收藏没有账号可写、可同步时订阅的占位 */
const NEVER = atom(false);

/** 字段换了：收藏时间缺省新到旧，其余缺省升序 */
const firstDirection = (field: string) => field === 'added';

/**
 * 收藏页：页头、页签与命令栏、下面是曲目表或封面墙。条目来自本地收藏服务：收藏的身份启动时读好，快照按页签分页读；
 * 取消收藏后数据马上改，这一行却留在页里（心形变空、封面墙图块变淡，再点能收回来），离开页面才消失。
 * 曲目表选中两首以上时命令栏左半换成选区操作；放不下时先收「收藏时间」「音质」，再收「专辑」。
 * 登录了能读账号收藏的平台时，标题后面能选来源：本地收藏，或某个平台账号里的收藏。本地视图里收藏键与
 * 「收藏」管本地收藏，账号视图里平台能写回时管账号，这两种视图的收藏键常显；平台不能写回时按收藏保存位置设置。
 * 收藏与资料库分开的平台看的是资料库，收藏键管的仍是账号收藏；「仅喜爱」打开后各类改读账号收藏，
 * 不在资料库里的喜爱歌曲也会列出。来源与分类取自地点的主体，换一个就新记一条历史；排序每个来源各记各的。
 * 曲目是视频的平台不出页签，整页换成收藏夹视图
 */
export function FavoritesPage({ place }: PageProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const favorites = useService(onlineFavoritesKey);
  const player = useService(onlinePlayKey);
  const downloads = useService(downloadsKey);
  const canDownload = useAtomValueRawSync(canDownloadAtom);
  const state = useAtomValueRawSync(favorites.state);
  const counts = useAtomValueRawSync(favorites.counts);
  // 取消收藏后数据马上改，这一行留在本页里，离开页面才消失；`removed` 是留着的里此刻不在收藏里的
  const localTracks = useAtomValueRawSync(favorites.entries('track'));
  const localTrackRows = useRetainedEntries(localTracks);
  const localAlbums = useRetainedEntries(useAtomValueRawSync(favorites.entries('album')));
  const localArtists = useRetainedEntries(useAtomValueRawSync(favorites.entries('artist')));
  const localPlaylists = useRetainedEntries(useAtomValueRawSync(favorites.entries('playlist')));
  const status = useAtomValueRawSync(useService(musicStatusKey).state);
  const sources = useMemo(() => accountSources(status), [status]);
  const playing = useAtomValueRawSync(playingOnlineKeyAtom);
  const paused = useAtomValueRawSync(playbackPausedAtom);
  const unblock = useUnblock();
  const blocked = useBlockedTrack(unblock);
  const openElsewhere = useOpenElsewhere();
  const [measure, tier] = useWidthTier<CommandBarTier>(COMMAND_BAR_TIERS);

  const history = useService(historyKey);
  const seen = readFavoritesSubject(place.subject);
  const source = currentSource(
    seen?.source ?? null,
    sources,
    useAtomValueRawSync(PREFERRED_PLATFORM.atom),
  );
  const accountSource = sources.find((item) => item.platform === source) ?? null;
  const platform = accountSource?.platform ?? null;
  const shelved = accountSource?.library === true;
  // 主体里的分类这一家没有时看第一个有的
  const tabs = tabsOf(accountSource);
  const tab = tabs.find((value) => value === seen?.tab) ?? tabs[0] ?? 'tracks';
  const overview = tab === 'overview';
  // 首页按专辑的读取进度显示载入与失败
  const kind = overview ? 'album' : TAB_KINDS[tab];
  const wall = tab === 'artists' || tab === 'playlists' ? tab : 'albums';
  const [views, setViews] = useState<SourceViews>({});
  const {
    trackSort,
    wallSort: pickedSort,
    onlyFavorites,
    onlyDownloaded,
  } = views[source] ?? DEFAULT_VIEW;
  // 平台的艺人没有添加时间，只能按名称排
  const nameOnly = shelved && tab === 'artists';
  const wallSort = useMemo(
    (): FavoriteSort<WallSortField> =>
      nameOnly && pickedSort.field !== 'name' ? { field: 'name', descending: false } : pickedSort,
    [nameOnly, pickedSort],
  );
  /** 此刻读的是资料库，不是账号收藏 */
  const library = shelved && (overview || !onlyFavorites);
  const text = library ? LIBRARY_TEXT : shelved ? LIKED_TEXT : FAVORITES_TEXT;
  const changeView = (change: Partial<SourceView>) =>
    setViews((now) => ({ ...now, [source]: { ...(now[source] ?? DEFAULT_VIEW), ...change } }));
  const setTrackSort = (sort: FavoriteSort<TrackSortField>) => changeView({ trackSort: sort });
  const setWallSort = (sort: FavoriteSort<WallSortField>) => changeView({ wallSort: sort });
  const [query, setQuery] = useState('');
  const { tileSize } = useAtomValueRawSync(browserPrefsAtom);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [picked, setPicked] = useState<readonly MusicTrack[]>([]);
  /** 换一个值就重画曲目表，选中也随之清掉 */
  const [listKey, setListKey] = useState(0);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const playMv = usePlayMv(setNotice);
  const preview = usePreviewOnlineTrack();
  const [trackMenu, setTrackMenu] = useState<{
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
  } | null>(null);
  const [restoreTop, setRestoreTop] = useState<number | null>(null);
  const { tileActions: onlineTile, menu: tileMenu, closeMenu } = useOnlineTileActions(setNotice);
  /** 资料库里的专辑打开后标出收了哪几首 */
  const tileActions = (item: MusicAlbum | MusicArtist | MusicPlaylist) => {
    if (!shelved || !('releaseDate' in item)) return onlineTile(item);
    const target = objectTargetOf(item);
    return onlineTile({ ...target, list: { ...target.list, library: true } });
  };

  // 收藏夹视图的收藏夹取自账号收藏里的歌单
  const folderView = accountSource?.videos === true;
  // 后退、前进也会换来源、分类与只看哪些，所以按显示的是哪一处清掉选中，不放在点击里
  const view = `${source}:${tab}`;
  const shown = [view, onlyFavorites, onlyDownloaded].join(':');
  const [shownBefore, setShownBefore] = useState(shown);
  if (shownBefore !== shown) {
    setShownBefore(shown);
    setActive(null);
    setPicked([]);
    setListKey((key) => key + 1);
  }
  useViewSwitch({ current: scroller }, view, () => restoreTop !== null);
  // 播放全部要曲目的快照，所以曲目一直要；别的页签再要自己那一类
  useEffect(() => favorites.want('track'), [favorites]);
  useEffect(() => (kind === 'track' ? undefined : favorites.want(kind)), [favorites, kind]);
  const localPhase = useAtomValueRawSync(favorites.snapshotPhase(kind));
  const account = useAccountFavorites(accountSource && { ...accountSource, library }, kind);
  const accountFavorites = useService(accountFavoritesKey);
  const store = useStore();
  const pinned = (writable: boolean): FavoritePlace | undefined =>
    platform === null ? 'local' : writable ? 'account' : undefined;
  const trackPlace = pinned(
    useAtomValueRawSync(platform ? accountFavorites.writable(platform, 'track') : NEVER),
  );
  const tilePlace = pinned(
    useAtomValueRawSync(platform ? accountFavorites.writable(platform, kind) : NEVER),
  );
  const syncing = useAtomValueRawSync(platform ? accountFavorites.syncing(platform) : NEVER);
  const reads = account?.reads;
  const liveTracks: readonly AccountFavoriteEntry<'track'>[] = reads?.track.entries ?? localTracks;
  const trackEntries: readonly AccountFavoriteEntry<'track'>[] =
    reads?.track.entries ?? localTrackRows.rows;
  const albumEntries: readonly AccountFavoriteEntry<'album'>[] =
    reads?.album.entries ?? localAlbums.rows;
  const artistEntries: readonly AccountFavoriteEntry<'artist'>[] =
    reads?.artist.entries ?? localArtists.rows;
  const playlistEntries: readonly AccountFavoriteEntry<'playlist'>[] =
    reads?.playlist.entries ?? localPlaylists.rows;
  // 封面墙一次只画一类，账号视图也只算当前这一类
  const removed = (
    account ?? { albums: localAlbums, artists: localArtists, playlists: localPlaylists }[wall]
  ).removed;
  const read = reads?.[kind];
  // 账号收藏读失败时整页换成失败提示，读到一半的那几页不显示
  const phase = read ? (read.phase === 'failed' ? 'unavailable' : 'ready') : state.phase;
  const failure = read ? read.failure : state.failure;
  const snapshotPhase = read ? (read.phase === 'ready' ? 'ready' : 'loading') : localPhase;
  const tabCounts: Partial<Record<FavoriteKind, number>> = reads
    ? Object.fromEntries(
        FAVORITE_KINDS.flatMap((item) => {
          const { phase: reading, entries, total } = reads[item];
          // 平台报的总数含读不出的与重复的，资料库读全后写实际条数
          if (library && reading === 'ready') return [[item, entries.length]];
          return total === null ? [] : [[item, total]];
        }),
      )
    : state.phase === 'ready'
      ? counts
      : {};

  const collator = useMemo(
    () => new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }),
    [locale],
  );
  const downloaded = useAtomValueRawSync(downloadedPathsAtom);
  const downloadOn = useAtomValueRawSync(downloadEnabledAtom);
  const savedEntries = useMemo(
    () => trackEntries.filter((entry) => downloaded.has(sourceMark(entry.item.ref))),
    [trackEntries, downloaded],
  );
  const wantedTracks = shelved && downloadOn && onlyDownloaded ? savedEntries : trackEntries;
  const tracks = useMemo(
    () => trackRows(wantedTracks, query, trackSort, collator),
    [wantedTracks, query, trackSort, collator],
  );
  const trackItems = useMemo(() => tracks.map((entry) => entry.item), [tracks]);
  // 序号与收藏时间按曲目的身份查，曲目表的条目就是曲目本身，行组件的记忆化才管用
  const numbers = useMemo(
    () => new Map(tracks.map((entry, index) => [keyOfTrack(entry.item), String(index + 1)])),
    [tracks],
  );
  const addedAt = useMemo(
    () => new Map(tracks.map((entry) => [keyOfTrack(entry.item), entry.addedAt ?? undefined])),
    [tracks],
  );
  const albums = useMemo(
    () => wallRows(albumEntries, query, wallSort, collator, albumText, (album) => album.title),
    [albumEntries, query, wallSort, collator],
  );
  const artists = useMemo(
    () => wallRows(artistEntries, query, wallSort, collator, artistText, (artist) => artist.name),
    [artistEntries, query, wallSort, collator],
  );
  const playlists = useMemo(
    () => wallRows(playlistEntries, query, wallSort, collator, playlistText, (list) => list.title),
    [playlistEntries, query, wallSort, collator],
  );
  /** 资料库里各张专辑收了几首；歌曲没读全时为 null */
  const songsReady = library && reads?.track.phase === 'ready';
  const albumSongs = useMemo(() => {
    if (!songsReady) return null;
    const songs = new Map<string, number>();
    for (const { item } of trackEntries) {
      const id = item.album?.ref?.id;
      if (id) songs.set(id, (songs.get(id) ?? 0) + 1);
    }
    return songs;
  }, [songsReady, trackEntries]);
  // 播放全部不跟别的页签的查找走：在曲目页签里是显示的全部，别处是全部收藏的曲目；本页取消过、还留着的行不算
  const playAll = useMemo(
    () =>
      // 账号视图里取消的行也留在条目里，播放的就是显示的这些
      platform && tab === 'tracks'
        ? trackItems
        : trackRows(liveTracks, tab === 'tracks' ? query : '', trackSort, collator).map(
            (entry) => entry.item,
          ),
    [platform, tab, trackItems, liveTracks, query, trackSort, collator],
  );

  const start = (rows: readonly MusicTrack[], index: number) => {
    setNotice(null);
    void player.play(rows, index, FAVORITES_SOURCE).then((ok) => {
      if (!ok) setNotice('songs.playFailed');
    });
  };
  const queue = (rows: readonly MusicTrack[], next: boolean) =>
    void player.queue(rows, next).then((ok) => setNotice(ok ? null : 'online.queueFailed'));

  /** 有能下载的曲目时给出下载它们的函数 */
  const downloadOf = (rows: readonly MusicTrack[]) => {
    const wanted = rows.filter((track) => canDownload(track.ref));
    return wanted.length ? () => void downloads.download(wanted) : null;
  };
  const downloadPicked = downloadOf(picked);
  const downloadAll = tab === 'tracks' ? downloadOf(trackItems) : null;

  const removeFromLibrary = useAppleLibraryRemoval();
  const clearPicked = useCallback(() => {
    setPicked([]);
    setListKey((key) => key + 1);
  }, []);

  /** 本地视图的所选同属一个能写回的平台时，能再收进那个平台账号；已在账号里的跳过，本地那一份留着 */
  function saveToAccount(tracks: readonly MusicTrack[]) {
    const owner = tracks[0]?.ref.platform;
    if (
      !owner ||
      tracks.some((track) => track.ref.platform !== owner) ||
      !store.get(accountFavorites.writable(owner, 'track'))
    )
      return {};
    return {
      saveToAccount: {
        label:
          owner === 'am'
            ? t('appleFavorite.saveToAccount')
            : t('favorite.saveToAccount', { platform: platformName(t, owner) }),
        run: () => {
          for (const track of tracks)
            if (!store.get(accountFavorites.has(owner, 'track', track.ref.id)))
              void accountFavorites.set('track', track.ref, track, true);
          clearPicked();
        },
      },
    };
  }

  // 离开再回来：查找、排序与滚动位置都恢复
  usePageSnapshot(
    SLOT,
    {
      capture: () => ({ views, query, top: scroller?.scrollTop ?? 0 }),
      restore: (snapshot) => {
        setViews(snapshot.views);
        setQuery(snapshot.query);
        setRestoreTop(snapshot.top);
      },
    },
    state.phase !== 'loading' && (folderView || scroller !== null),
  );
  const rowsReady = phase === 'ready' && snapshotPhase === 'ready';
  useLayoutEffect(() => {
    if (restoreTop === null || !scroller || !rowsReady) return;
    scroller.scrollTop = restoreTop;
    setRestoreTop(null);
  }, [restoreTop, scroller, rowsReady]);

  const go = (next: FavoriteSource, nextTab: FavoriteTab) => {
    history.navigate({
      id: 'favorites',
      subject: favoritesSubject({ source: next, tab: nextTab }),
    });
    scroller?.scrollTo({ top: 0 });
  };
  const sortField = tab === 'tracks' ? trackSort.field : wallSort.field;
  const onSort = (field: string) => {
    if (tab === 'tracks') {
      const next = TRACK_SORT_FIELDS.find((value) => value === field);
      if (next) setTrackSort({ field: next, descending: firstDirection(next) });
      return;
    }
    const next = WALL_SORT_FIELDS.find((value) => value === field);
    if (next) setWallSort({ field: next, descending: firstDirection(next) });
  };
  const onDescending = (descending: boolean) => {
    if (tab === 'tracks') setTrackSort({ ...trackSort, descending });
    else setWallSort({ ...wallSort, descending });
  };

  // 曲目表列头的排序：点同一列反向，点别的列按那一列的缺省方向，点 # 回到缺省
  const headerSort: OnlineTrackSort = {
    column: trackSort.field,
    descending: trackSort.descending,
  };
  const onHeaderSort = (column: OnlineColumn) => {
    if (column === 'number') {
      setTrackSort(DEFAULT_SORT);
      return;
    }
    const next = TRACK_SORT_FIELDS.find((value) => value === column);
    if (!next) return;
    setTrackSort({
      field: next,
      descending: trackSort.field === next ? !trackSort.descending : firstDirection(next),
    });
  };

  const sortLabel = (value: TrackSortField | WallSortField, label: MessageKey) => ({
    value,
    label: t(value === 'added' ? text.added : label),
  });
  const sortOptions =
    tab === 'tracks'
      ? TRACK_SORT_FIELDS.filter((value) => platform === null || value !== 'platform').map(
          (value) => sortLabel(value, TRACK_SORT_LABELS[value]),
        )
      : WALL_SORT_FIELDS.filter((value) => !(nameOnly && value === 'added')).map((value) =>
          sortLabel(value, WALL_SORT_LABELS[value]),
        );
  const sort = tab === 'tracks' ? trackSort : wallSort;

  const shownCount = {
    overview: albums.length + playlists.length,
    tracks: tracks.length,
    albums: albums.length,
    artists: artists.length,
    playlists: playlists.length,
  }[tab];
  // 留着的行也算：最后一条取消后行还在，这一页不写「还没有收藏」
  const keptCount = {
    overview: albumEntries.length + playlistEntries.length,
    tracks: trackEntries.length,
    albums: albumEntries.length,
    artists: artistEntries.length,
    playlists: playlistEntries.length,
  }[tab];
  const retry = () => (account ? account.retry() : favorites.retry());
  // 给出的是上一次读到的条目、这次重读失败
  const stale = platform && read?.phase === 'ready' ? read.failure : null;
  const staleReason = stale && platform ? failureDetail(stale, t, platform) : undefined;
  const staleNotice = stale ? (
    <OnlineStaleNotice
      text={staleReason ? t(text.staleReason, { reason: staleReason }) : t(text.stale)}
      retry={retry}
    />
  ) : null;
  const songsOf = (album: MusicAlbum) => {
    const count = albumSongs?.get(album.ref.id);
    return count
      ? { aside: t(plural(count, 'album.menuTracksOne', 'album.menuTracks'), { count }) }
      : {};
  };
  const trackLayout = platform === null ? 'localFavorites' : shelved ? 'library' : 'favorites';
  const EmptyIcon = shelved ? Star48Regular : Heart48Regular;
  // 专辑与歌单的封面大小跟专辑页同一个偏好
  const coverShape = { ...STANDARD_GRID_SHAPE, size: tileSize };
  const spinner = (
    <div className={styles.status}>
      <Spinner aria-label={t('album.loading')} />
    </div>
  );
  let content: ReactNode;
  if (phase === 'loading') {
    content = spinner;
  } else if (phase === 'unavailable') {
    content = (
      <OnlineFailureView
        failure={failure}
        retry={retry}
        title={t(text.failed)}
        {...(platform ? { platform } : {})}
      />
    );
  } else if (overview && platform && reads) {
    content = (
      <LibraryHome
        platform={platform}
        reads={reads}
        counts={tabCounts}
        downloaded={downloadOn ? savedEntries.length : null}
        shape={coverShape}
        scroller={scroller}
        songsOf={songsOf}
        tileActions={tileActions}
        onOpen={(next, saved = false) => {
          changeView({ onlyFavorites: false, onlyDownloaded: saved });
          go(source, next);
        }}
      />
    );
  } else if (tabCounts[kind] === 0 && keptCount === 0) {
    content = <EmptyState data-online-empty icon={<EmptyIcon />} title={t(text.empty)} />;
  } else if (snapshotPhase === 'failed' && shownCount === 0) {
    content = <OnlineFailureView failure={null} retry={retry} title={t(text.failed)} />;
  } else if (snapshotPhase !== 'ready' && shownCount === 0) {
    content = spinner;
  } else if (shownCount === 0) {
    content = <EmptyState data-online-empty icon={<EmptyIcon />} title={t(text.noMatches)} />;
  } else if (tab === 'tracks') {
    content = (
      <SearchResultList
        key={listKey}
        items={trackItems}
        keyOf={keyOfTrack}
        cell={TRACK_CELL}
        playsOnEnter={playsOnEnter}
        renderItem={(track, props) => (
          <OnlineTrackRow
            {...props}
            track={track}
            layout={trackLayout}
            number={numbers.get(keyOfTrack(track)) ?? ''}
            playing={keyOfTrack(track) === playing}
            paused={paused}
            unblock={unblock}
            onPlayMv={playMv}
            added={addedAt.get(keyOfTrack(track))}
            favoritePlace={trackPlace}
          />
        )}
        label={t('favorites.tab.tracks')}
        view="favorites"
        scroller={scroller}
        active={active}
        onActive={setActive}
        onLand={preview}
        onActivate={(track) => {
          if (blocked(track)) openElsewhere(track);
          else start(trackItems, trackItems.indexOf(track));
        }}
        onMenu={(_, at, selected) => setTrackMenu({ at, tracks: selected })}
        onAll={async () => trackItems}
        onSelected={setPicked}
        locate={{ playing: playing ?? '', playingKeyOf: keyOfTrack }}
        header={
          <OnlineTrackHeader
            layout={trackLayout}
            sort={headerSort}
            orderLabel={t(text.added)}
            onSort={onHeaderSort}
          />
        }
      />
    );
  } else {
    content = (
      <FavoritesWall
        tab={wall}
        albums={albums}
        artists={artists}
        playlists={playlists}
        removed={removed}
        library={library}
        complete={snapshotPhase === 'ready'}
        shape={coverShape}
        scroller={scroller}
        songsOf={songsOf}
        tileActions={tileActions}
      />
    );
  }
  // 账号的条目要读网络：读到时换掉旋转图标，后台同步到新内容时第一项换了，两种都整块淡入。
  // 首页的几块各自淡入
  const head = overview ? '' : (read?.entries[0]?.item.ref.id ?? '');
  useChangeFade({ current: scroller }, content === spinner ? null : `content:${head}`);

  const sourceMenu =
    sources.length > 0 ? (
      <FavoritesSourceMenu
        sources={sources}
        selected={source}
        onChoose={(next) => {
          const [first] = tabsOf(sources.find((item) => item.platform === next) ?? null);
          go(next, lastTabOf(store.get(FAVORITES_VIEW_PREF.atom), next, first));
        }}
        onRefresh={
          platform
            ? async () => {
                // 条目重读失败时页内已有警告条，不再另出一条
                if (
                  !(await accountFavorites.refresh(platform, library)) &&
                  !store.get(accountFavorites.read(platform, kind, library)).failure
                )
                  setNotice(text.failed);
              }
            : undefined
        }
      />
    ) : undefined;
  if (platform && folderView)
    return (
      <FavoriteFolders
        key={platform}
        platform={platform}
        source={sourceMenu}
        entries={reads?.playlist.entries ?? []}
        loading={snapshotPhase !== 'ready'}
        syncing={syncing}
        failed={phase === 'unavailable'}
        failure={failure}
        retry={retry}
        notice={notice}
        onNotice={setNotice}
        staleNotice={staleNotice}
      />
    );

  return (
    // 资料库首页的主按钮与图标取「喜爱歌曲」的封面颜色，其余各类与别的来源用全局强调色
    <CoverTheme url={overview ? libraryLead(playlistEntries) : ''}>
      <section
        ref={measure}
        className={styles.root}
        aria-label={t('place.favorites')}
        data-page="favorites"
        data-tier={tier}
      >
        <FavoritesHeader
          tier={tier}
          tab={tab}
          tabs={tabs}
          onTab={(next) => go(source, next)}
          counts={tabCounts}
          source={sourceMenu}
          // 内容还没出来时有骨架屏或旋转图标，不另出进度条
          syncing={syncing && keptCount > 0}
          query={query}
          findLabel={t(text.find)}
          onQuery={setQuery}
          sortOptions={sortOptions}
          sortField={sortField}
          descending={sort.descending}
          onSort={onSort}
          onDescending={onDescending}
          {...(shelved
            ? {
                onlyFavorites: {
                  on: onlyFavorites,
                  toggle: () => changeView({ onlyFavorites: !onlyFavorites }),
                },
              }
            : {})}
          {...(shelved && downloadOn && tab === 'tracks'
            ? {
                onlyDownloaded: {
                  on: onlyDownloaded,
                  toggle: () => changeView({ onlyDownloaded: !onlyDownloaded }),
                },
              }
            : {})}
          playable={playAll.length > 0}
          onPlayAll={() => start(playAll, 0)}
          onShuffle={() => start(shuffled(playAll), 0)}
          onQueueAll={() => queue(playAll, false)}
          {...(downloadAll ? { onDownloadAll: downloadAll } : {})}
          selection={
            tab === 'tracks' && picked.length > 1
              ? {
                  count: picked.length,
                  onPlay: () => start(picked, 0),
                  onNext: () => queue(picked, true),
                  onEnqueue: () => queue(picked, false),
                  ...(downloadPicked ? { onDownload: downloadPicked } : {}),
                  ...(trackPlace === 'local'
                    ? {
                        onUnfavorite: () => {
                          void favorites.remove(
                            'track',
                            picked.map((track) => track.ref),
                          );
                          clearPicked();
                        },
                        ...saveToAccount(picked),
                      }
                    : trackPlace === 'account'
                      ? {
                          ...(platform === 'am'
                            ? { unfavoriteLabel: t('appleFavorite.removeSelected') }
                            : {}),
                          onUnfavorite: () => {
                            for (const track of picked)
                              if (
                                store.get(
                                  accountFavorites.has(track.ref.platform, 'track', track.ref.id),
                                )
                              )
                                void accountFavorites.set('track', track.ref, null, false);
                            clearPicked();
                          },
                        }
                      : {}),
                  ...(shelved && picked.some((track) => appleLibraryKindOf('track', track.ref))
                    ? {
                        onRemoveFromLibrary: () =>
                          removeFromLibrary(
                            'track',
                            picked.map((track) => track.ref.id),
                            clearPicked,
                          ),
                      }
                    : {}),
                  onClear: clearPicked,
                }
              : null
          }
        />
        {staleNotice && <div className={styles.notice}>{staleNotice}</div>}
        {notice && (
          <div className={styles.notice}>
            <OnlineNotice notice={notice} onDismiss={() => setNotice(null)} />
          </div>
        )}
        <div ref={setScroller} className={styles.scroller} data-favorites-scroller>
          {content}
        </div>
        <OnlineTrackMenu
          menu={trackMenu}
          onClose={() => setTrackMenu(null)}
          onPlay={(selected) => {
            const only = selected.length === 1 ? selected[0] : undefined;
            if (only) start(trackItems, trackItems.indexOf(only));
            else start(selected, 0);
          }}
          onQueued={(ok) => setNotice(ok ? null : 'online.queueFailed')}
          favoritePlace={trackPlace}
          library={shelved}
        />
        <OnlineObjectMenu
          menu={tileMenu}
          onClose={closeMenu}
          onFailed={setNotice}
          favoritePlace={tilePlace}
        />
      </section>
    </CoverTheme>
  );
}
