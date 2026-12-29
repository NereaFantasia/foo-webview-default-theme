import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useContext, useEffect, useMemo, useRef } from 'react';
import { windowReturnsAtom } from '../../host/windowActivity.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { useService } from '../../kit/useService.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import { OnlineFailureView } from '../online/OnlineListStatus.tsx';
import { HomeBanners } from './HomeBanners.tsx';
import { HomeCharts } from './HomeCharts.tsx';
import { HomeContext, HomePageContext, useHomeServices } from './homeContext.ts';
import { HomeNewTracks } from './HomeNewTracks.tsx';
import { HomePlaylists, HomeReleases } from './HomeOnlineTiles.tsx';
import type { HomeOnlineService } from './homeOnline.ts';
import { createHomeSlot, useHomeView, useRowWidth } from './homePageView.ts';
import { HomeSourceMenu } from './HomeSourceMenu.tsx';
import { HomeBiliWeekly, HomeVideos } from './HomeVideos.tsx';
import { useHomeOnlineRows } from './useHomeOnlineRows.ts';
import styles from './HomePage.module.css';

const DISCOVER_SLOT = createHomeSlot('discover');

/** 一行也取不到 */
const nothingRead = (online: HomeOnlineService) =>
  atom((get) =>
    [
      get(online.banners),
      get(online.newTracks),
      get(online.newAlbums),
      get(online.charts),
      get(online.playlists),
      get(online.videos),
    ].every((row) => row.status === 'failed'),
  );

/** 发现页：平台对所有人相同的公共推荐，来源与首页共用同一个选择 */
export function DiscoverPage() {
  const home = useContext(HomeContext);
  return home ? (
    <HomePageContext value="discover">
      <DiscoverContent />
    </HomePageContext>
  ) : null;
}

function DiscoverContent() {
  const t = useAtomValueRawSync(translateAtom);
  const home = useHomeServices();
  const notice = useAtomValueRawSync(home.notice);
  const returns = useAtomValueRawSync(windowReturnsAtom);
  const source = useAtomValueRawSync(home.online.source);
  const available = useAtomValueRawSync(home.online.available);
  const banners = useAtomValueRawSync(home.online.banners);
  const service = useAtomValueRawSync(useService(musicStatusKey).state).status;
  const failed = useAtomValueRawSync(useMemo(() => nothingRead(home.online), [home]));
  const root = useRef<HTMLElement>(null);
  const head = useRef<HTMLElement>(null);
  const rowWidth = useRowWidth(head);
  const rows = useHomeOnlineRows();
  useHomeView(DISCOVER_SLOT, root, { ready: true, rowWidth });
  useEffect(() => home.online.activate('discover'), [home, returns]);
  const charts = (
    <HomeCharts
      key="charts"
      rowWidth={rowWidth}
      charts={rows.charts}
      loading={rows.chartsLoading}
    />
  );
  const playlists = <HomePlaylists key="playlists" rowWidth={rowWidth} />;
  return (
    <section
      ref={root}
      className={styles.root}
      data-page="discover"
      aria-label={t('place.discover')}
      data-page-scrolls-header
    >
      <header ref={head} className={styles.header}>
        <div className={styles.titles}>
          <h1>{t('place.discover')}</h1>
          <HomeSourceMenu />
        </div>
      </header>
      {notice && <PageNotice intent="warning">{t(notice)}</PageNotice>}
      {failed && service !== 'unknown' && (
        <OnlineFailureView
          failure={service === 'failed' ? 'backend-unavailable' : null}
          title={t('home.discoverFailed')}
          retry={() => home.online.activate('discover')}
        />
      )}
      {rowWidth > 0 && (
        <>
          {available && <HomeBanners rowWidth={rowWidth} read={banners} />}
          <HomeNewTracks
            rowWidth={rowWidth}
            tracks={rows.newTracks}
            loading={rows.newTracksLoading}
          />
          <HomeReleases rowWidth={rowWidth} />
          {/* Apple Music 的榜单也是封面图块，与新碟隔开一行歌单 */}
          {source === 'am' ? [playlists, charts] : source !== 'bl' && [charts, playlists]}
          <HomeVideos rowWidth={rowWidth} />
          {source === 'bl' && <HomeBiliWeekly />}
        </>
      )}
    </section>
  );
}
