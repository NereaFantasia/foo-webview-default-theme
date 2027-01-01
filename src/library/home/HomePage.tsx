import { makeStyles, mergeClasses, Spinner, ToggleButton } from '@fluentui/react-components';
import { Edit20Regular, Library32Regular } from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom, type PrimitiveAtom } from 'jotai/vanilla';
import {
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Album } from '../../host/libraryContract.ts';
import { windowReturnsAtom } from '../../host/windowActivity.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { focusLost } from '../../kit/focusLost.ts';
import { useService } from '../../kit/useService.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { roleVar } from '../../theme/roles.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { AddFoldersAction } from '../AddFoldersAction.tsx';
import { albumListKey } from '../album-list/albumList.ts';
import { AlbumMenu } from '../AlbumMenu.tsx';
import { albumsAtom } from '../albums.ts';
import { albumsKey } from '../albumServices.ts';
import { libraryTracksAtom } from '../libraryTracks.ts';
import { TrackMenu } from '../TrackMenu.tsx';
import { HomeAdded } from './HomeAdded.tsx';
import { HomeCharts } from './HomeCharts.tsx';
import { HomeChannels } from './HomeChannels.tsx';
import { HomeContext, useHomeServices } from './homeContext.ts';
import { HomeForYou } from './HomeForYou.tsx';
import { HomeGems } from './HomeGems.tsx';
import { HomeDailyPicks, HomeOnThisDay } from './HomeLocalPicks.tsx';
import { HOME_TRACK_COUNT } from './homeModel.ts';
import { HomeMostPlayed } from './HomeMostPlayed.tsx';
import { HomeNcmSetup } from './HomeNcmSetup.tsx';
import { HomeBecause, HomeNewTracks, HomeStyle } from './HomeNewTracks.tsx';
import { HomeAlbumPicks, HomeArtistNew, HomeRadar } from './HomeOnlineTiles.tsx';
import { HomeOverview } from './HomeOverview.tsx';
import { useHomePageRows } from './homePageRows.ts';
import { createHomeSlot, useHomeView, useRowWidth } from './homePageView.ts';
import { HomeQuick } from './HomeQuick.tsx';
import { HomeRowMenu } from './HomeRowMenu.tsx';
import { HomeRecentPlayed, HomeShelves } from './HomeShelves.tsx';
import { HomeSourceMenu } from './HomeSourceMenu.tsx';
import {
  anyHomeSectionShown,
  HOME_ONLINE_SECTIONS,
  HOME_STATISTICS_SECTIONS,
  homeHiddenSectionsAtom,
  homeLayoutAtom,
  type HomeSection,
} from './homeSections.ts';
import { useHomeOnlineRows } from './useHomeOnlineRows.ts';
import styles from './HomePage.module.css';

const HOME_SLOT = createHomeSlot('home');

// `field` 的底色盖掉了 `ToggleButton` 自己的选中底，选中底叠在它上面
const useStyles = makeStyles({
  editing: {
    '@media (forced-colors: none)': {
      backgroundImage: `linear-gradient(${roleVar('bg-selected')}, ${roleVar('bg-selected')})`,
    },
  },
});

export function HomePage() {
  const home = useContext(HomeContext);
  return home ? <HomeContent /> : null;
}

type HomeMenuTarget =
  | { readonly kind: 'album'; readonly at: TablePoint; readonly owner: string }
  | { readonly kind: 'track'; readonly at: TablePoint };

function HomeMenus({ target }: { readonly target: PrimitiveAtom<HomeMenuTarget | null> }) {
  const current = useAtomValueRawSync(target);
  const store = useStore();
  const close = () => {
    // 退场期间可能已在另一个对象上打开菜单
    if (store.get(target) === current) store.set(target, null);
  };
  // 两个菜单随页面挂载。加载菜单内容后再挂载，严格模式下首次清理会取消刚发出的请求
  return (
    <>
      <AlbumMenu at={current?.kind === 'album' ? current.at : null} onClose={close} />
      <TrackMenu at={current?.kind === 'track' ? current.at : null} onClose={close} />
    </>
  );
}

function HomeContent() {
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const home = useHomeServices();
  const t = useAtomValueRawSync(translateAtom);
  const albums = useService(albumsKey);
  const albumList = useService(albumListKey);
  const store = useStore();
  const catalog = useAtomValueRawSync(albumsAtom);
  const feed = useAtomValueRawSync(home.feed.state);
  const returns = useAtomValueRawSync(windowReturnsAtom);
  const notice = useAtomValueRawSync(home.notice);
  const root = useRef<HTMLElement>(null);
  const head = useRef<HTMLElement>(null);
  const rowWidth = useRowWidth(head);
  const online = useHomeOnlineRows();
  const hidden = useAtomValueRawSync(homeHiddenSectionsAtom);
  const layout = useAtomValueRawSync(homeLayoutAtom);
  const statistics = anyHomeSectionShown(hidden, HOME_STATISTICS_SECTIONS);
  const added = !hidden.includes('added');
  const overviewShown = !hidden.includes('overview');
  const editing = useAtomValueRawSync(home.editing);
  const editKey = useRef<HTMLButtonElement>(null);
  useHomePageRows(root, editing, layout);
  // 面板关闭时焦点若在面板里，交回打开它的键
  useEffect(() => {
    if (!editing) return;
    const key = editKey.current;
    return () => {
      if (focusLost() || document.activeElement?.closest('[data-home-layout-panel]'))
        key?.focus({ preventScroll: true });
    };
  }, [editing]);
  const [now] = useState(() => Date.now());
  const [view, setView] = useHomeView(HOME_SLOT, root, {
    ready: catalog.status === 'ready',
    rowWidth,
  });
  // 每个首页实例独享菜单。只有菜单和触发它的专辑卡片需要随开关更新
  const [menu] = useState(() => {
    const target = atom<HomeMenuTarget | null>(null);
    const owner = atom((get) => {
      const current = get(target);
      return current?.kind === 'album' ? current.owner : undefined;
    });
    return { target, owner };
  });
  // 在设置里关掉的行不读它的数据
  useEffect(() => {
    if (statistics) home.feed.activate();
    if (added) home.recent.activate();
    if (overviewShown) home.overview.activate();
    home.online.activate('home');
  }, [home, statistics, added, overviewShown, returns]);
  // 页面在窗口里看得见时，各行的新内容留到离开首页或窗口隐藏时再换上
  useEffect(() => {
    let releases: (() => void)[] = [];
    const sync = () => {
      if (document.hidden) {
        releases.forEach((release) => release());
        releases = [];
      } else if (!releases.length)
        releases = [home.feed.hold(), home.recent.hold(), home.overview.hold()];
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      releases.forEach((release) => release());
    };
  }, [home]);
  const forgotten = feed.statistics.forgotten;
  useLayoutEffect(() => {
    if (feed.status === 'ready' && view.offset > 0 && view.offset >= forgotten.length)
      setView({ offset: 0 });
  }, [feed.status, forgotten.length, view.offset, setView]);
  const openAlbumMenu = (album: Album, at: TablePoint, owner: string) => {
    void albums.menu.prepare([album]);
    store.set(menu.target, { kind: 'album', at, owner });
  };
  const openTrackMenu = (track: LibraryTrack, at: TablePoint) => {
    void albumList.menu.prepare([track], track, store.get(libraryTracksAtom).stamp);
    store.set(menu.target, { kind: 'track', at });
  };
  const refresh = () => {
    void albums.browse.retry();
    if (statistics) void home.feed.refresh();
    if (added) void home.recent.refresh();
    if (overviewShown) void home.overview.refresh();
  };
  const retry = { label: t('album.retry'), run: refresh };
  const statsFailed = feed.status === 'failed' || feed.status === 'unavailable';
  // 各行的元素先备好，按设置里的次序放；元素不渲染就不取数，关掉的行只是不放
  const rows: Record<HomeSection, ReactNode> = {
    quick: <HomeQuick rowWidth={rowWidth} now={now} onMenu={openAlbumMenu} />,
    'recent-played': <HomeRecentPlayed rowWidth={rowWidth} />,
    added: (
      <HomeAdded rowWidth={rowWidth} now={now} onMenu={openAlbumMenu} menuOwner={menu.owner} />
    ),
    'new-tracks': (
      <HomeNewTracks
        rowWidth={rowWidth}
        tracks={online.newTracks}
        loading={online.newTracksLoading}
      />
    ),
    charts: (
      <HomeCharts rowWidth={rowWidth} charts={online.charts} loading={online.chartsLoading} />
    ),
    style: <HomeStyle rowWidth={rowWidth} />,
    because: <HomeBecause rowWidth={rowWidth} />,
    shelves: <HomeShelves rowWidth={rowWidth} />,
    radar: <HomeRadar rowWidth={rowWidth} />,
    'artist-new': <HomeArtistNew rowWidth={rowWidth} />,
    'for-you': <HomeForYou rowWidth={rowWidth} />,
    'album-picks': <HomeAlbumPicks rowWidth={rowWidth} />,
    gems: (
      <HomeGems
        rowWidth={rowWidth}
        now={now}
        offset={view.offset}
        onNext={() =>
          setView(({ offset }) => {
            const next = offset + HOME_TRACK_COUNT;
            return { offset: next < forgotten.length ? next : 0 };
          })
        }
        onMenu={(item, at) => openTrackMenu(item.track, at)}
      />
    ),
    'daily-picks': (
      <HomeDailyPicks rowWidth={rowWidth} onMenu={openAlbumMenu} menuOwner={menu.owner} />
    ),
    channels: <HomeChannels rowWidth={rowWidth} />,
    'most-played': (
      <HomeMostPlayed rowWidth={rowWidth} onAlbumMenu={openAlbumMenu} onTrackMenu={openTrackMenu} />
    ),
    'on-this-day': (
      <HomeOnThisDay rowWidth={rowWidth} now={now} onMenu={openAlbumMenu} menuOwner={menu.owner} />
    ),
    overview: <HomeOverview rowWidth={rowWidth} />,
  };
  return (
    <section
      ref={root}
      className={styles.root}
      data-page="home"
      aria-label={t('place.home')}
      data-page-scrolls-header
      data-editing={editing || undefined}
    >
      <header ref={head} className={styles.header}>
        <div className={styles.titles}>
          <h1>{t('place.home')}</h1>
          <HomeSourceMenu />
        </div>
        <ToggleButton
          ref={editKey}
          className={mergeClasses(viewControls.field, editing && classes.editing)}
          icon={<Edit20Regular />}
          checked={editing}
          onClick={() => home.edit(!editing)}
        >
          {t('home.edit')}
        </ToggleButton>
      </header>
      {notice && <PageNotice intent="warning">{t(notice)}</PageNotice>}
      {catalog.status === 'failed' && (
        <PageNotice intent="error" action={retry}>
          {t('album.readFailed')}
        </PageNotice>
      )}
      {catalog.status === 'ready' && (!catalog.enabled || !catalog.albums.length) && (
        <EmptyState
          icon={<Library32Regular />}
          title={t(catalog.enabled ? 'album.empty' : 'album.disabledTitle')}
          detail={catalog.enabled ? undefined : t('album.disabledDetail')}
        >
          <AddFoldersAction />
        </EmptyState>
      )}
      {catalog.truncated && <p>{t('album.truncated', { count: catalog.albums.length })}</p>}
      {catalog.status === 'loading' && <Spinner size="tiny" label={t('album.loading')} />}
      {anyHomeSectionShown(hidden, HOME_ONLINE_SECTIONS) && <HomeNcmSetup />}
      {rowWidth > 0 && (
        <>
          {statistics && feed.available !== false && (statsFailed || feed.unreadCount > 0) && (
            <PageNotice
              intent={statsFailed ? 'error' : 'warning'}
              action={retry}
              data-home-section="statistics"
            >
              {statsFailed
                ? t(
                    feed.failure === 'components'
                      ? 'home.statsProbeFailed'
                      : feed.failure === 'library'
                        ? 'home.statsLibraryFailed'
                        : feed.failure === 'albums'
                          ? 'album.readFailed'
                          : 'home.statsFailed',
                  )
                : t('home.statsPartial', { count: feed.unreadCount })}
            </PageNotice>
          )}
          {layout.map(({ id, shown }) => shown && <Fragment key={id}>{rows[id]}</Fragment>)}
        </>
      )}
      <HomeRowMenu root={root} />
      <HomeMenus target={menu.target} />
    </section>
  );
}
