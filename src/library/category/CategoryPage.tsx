import { Search48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useEffect, useMemo, useRef } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { useService } from '../../kit/useService.ts';
import {
  categorySubject,
  readCategorySubject,
  type CategorySubject,
  type PageProps,
} from '../../nav/places.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import type { RecordedSource } from '../../playback/playbackSource.ts';
import { shelfObject } from '../../server/musicPersonal.ts';
import { HomeBanners } from '../home/HomeBanners.tsx';
import { HomeContext, HomePageContext, useHomeServices } from '../home/homeContext.ts';
import { OnlineTrackRow } from '../home/HomeNewTracks.tsx';
import { HomeTileRow } from '../home/HomeOnlineTiles.tsx';
import { createHomeSlot, useHomeView, useRowWidth } from '../home/homePageView.ts';
import { TILE_SHAPE } from '../home/HomeRail.tsx';
import { HomeRow } from '../home/HomeRow.tsx';
import { renderShelfItem } from '../home/HomeShelves.tsx';
import { SkeletonRail, TileSkeleton } from '../home/HomeSkeleton.tsx';
import { LOADING } from '../home/onlineRead.ts';
import { OnlineFailureView } from '../online/OnlineListStatus.tsx';
import { musicCategoriesKey } from './musicCategories.ts';
import styles from '../home/HomePage.module.css';

const CATEGORY_SLOT = createHomeSlot('category');

/** 平台搜索页的一个类别：横幅，下面照平台的次序一组一行，标题用平台给的 */
export function CategoryPage({ place }: PageProps) {
  const home = useContext(HomeContext);
  const category = useMemo(() => readCategorySubject(place.subject ?? ''), [place.subject]);
  return home && category ? (
    <HomePageContext value="category">
      <Category key={place.subject} category={category} />
    </HomePageContext>
  ) : null;
}

function Category({ category }: { readonly category: CategorySubject }) {
  const t = useAtomValueRawSync(translateAtom);
  const { ref, title } = category;
  const notice = useAtomValueRawSync(useHomeServices().notice);
  const categories = useService(musicCategoriesKey);
  const connected = useAtomValueRawSync(useService(musicStatusKey).state).status !== 'failed';
  const read = useAtomValueRawSync(useMemo(() => categories.page(ref), [categories, ref]));
  const root = useRef<HTMLElement>(null);
  const head = useRef<HTMLElement>(null);
  const rowWidth = useRowWidth(head);
  useHomeView(CATEGORY_SLOT, root, { ready: read.status === 'ready', rowWidth });
  useEffect(() => categories.loadPage(ref), [categories, ref]);
  const playedFrom: RecordedSource = {
    kind: 'category',
    subject: categorySubject(category),
    name: title,
  };
  return (
    <section
      ref={root}
      className={styles.root}
      data-page="category"
      aria-label={title}
      data-page-scrolls-header
    >
      <header ref={head} className={styles.header}>
        <div className={styles.titles}>
          <h1>{title}</h1>
        </div>
      </header>
      {notice && <PageNotice intent="warning">{t(notice)}</PageNotice>}
      {read.status === 'failed' && (
        <OnlineFailureView
          failure={connected ? null : 'backend-unavailable'}
          title={t('search.categoryFailed')}
          retry={() => categories.loadPage(ref)}
        />
      )}
      {rowWidth > 0 && read.status === 'loading' && (
        <>
          <HomeBanners rowWidth={rowWidth} read={LOADING} />
          <HomeRow section="loading" title={title} hideTitle loading>
            <SkeletonRail
              id="loading"
              label={title}
              rowWidth={rowWidth}
              shape={TILE_SHAPE}
              items={TILE_SHAPE.per + 1}
            >
              <TileSkeleton />
            </SkeletonRail>
          </HomeRow>
        </>
      )}
      {rowWidth > 0 && read.status === 'ready' && (
        <>
          <HomeBanners rowWidth={rowWidth} read={{ status: 'ready', items: read.items.banners }} />
          {read.items.groups.map((group) =>
            group.kind === 'tracks' ? (
              <OnlineTrackRow
                key={group.id}
                section={group.id}
                title={group.title}
                rowWidth={rowWidth}
                tracks={group.tracks}
                loading={false}
                skeleton={0}
                playedFrom={playedFrom}
              />
            ) : (
              <HomeTileRow
                key={group.id}
                section={group.id}
                title={group.title}
                rowWidth={rowWidth}
                read={{ status: 'ready', items: group.items }}
                refOf={shelfObject}
                render={renderShelfItem}
              />
            ),
          )}
          {read.items.banners.length + read.items.groups.length === 0 && (
            <EmptyState icon={<Search48Regular />} title={t('search.categoryEmpty')} />
          )}
        </>
      )}
    </section>
  );
}
