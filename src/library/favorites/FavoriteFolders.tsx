import { Button, Spinner, Title2, useRestoreFocusTarget } from '@fluentui/react-components';
import { Heart48Regular, PanelLeft20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { createSnapshotSlot, historyAtom } from '../../nav/navHistory.ts';
import { PageEntryContext, usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import type { MusicClientFailureCode } from '../../playback/musicClient.ts';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import type { AccountFavoriteEntry } from '../../server/musicFavorites.ts';
import type { MusicPlatform, MusicPlaylist } from '../../server/musicObjects.ts';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { FindBox } from '../../kit/FindBox.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { OnlineFailureView, OnlineNotice } from '../online/OnlineListStatus.tsx';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { LibraryDrawer } from '../../nav/split-view/LibraryDrawer.tsx';
import { LibrarySplitHandle } from '../../nav/split-view/LibrarySplitHandle.tsx';
import { useLibrarySplit } from '../../nav/split-view/useLibrarySplit.ts';
import styles from './FavoriteFolders.module.css';
import type { FavoriteSort, VideoSortField } from './favoritesRows.ts';
import { FolderVideos } from './FolderVideos.tsx';
import { SyncBar } from './SyncBar.tsx';

interface FoldersSnapshot {
  readonly folder: string | null;
  readonly filter: string;
  readonly query: string;
  readonly sort: FavoriteSort<VideoSortField>;
}
const SLOT = createSnapshotSlot<FoldersSnapshot>();

const THUMB_HEIGHT = 36;
const ORDER: FavoriteSort<VideoSortField> = { field: 'order', descending: false };

type FolderEntry = AccountFavoriteEntry<'playlist'>;

/**
 * 曲目是视频的平台（如 B 站）的账号收藏：收藏夹列表在左，选中的收藏夹的视频在右，结构同流派页。
 * 窄窗时收藏夹列表收进抽屉。没选过时看第一个收藏夹
 */
export function FavoriteFolders({
  platform,
  source,
  entries,
  loading,
  syncing,
  failed,
  failure,
  retry,
  notice,
  onNotice,
  staleNotice,
}: {
  readonly platform: MusicPlatform;
  /** 标题后面的来源菜单 */
  readonly source: ReactNode;
  readonly entries: readonly FolderEntry[];
  /** 收藏夹列表还在分页读 */
  readonly loading: boolean;
  /** 这个平台有条目正在读，含后台重读 */
  readonly syncing: boolean;
  /** 收藏夹列表没读到；`failure` 是原因 */
  readonly failed: boolean;
  readonly failure: MusicClientFailureCode | null;
  retry(): void;
  readonly notice: MessageKey | null;
  onNotice(notice: MessageKey | null): void;
  /** 收藏夹列表是上一次读到的、这次重读失败时的警告条 */
  readonly staleNotice: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const split = useLibrarySplit('favorites', 300);
  const drawerTrigger = useRestoreFocusTarget();
  const pageEntry = useContext(PageEntryContext);
  const history = useAtomValueRawSync(historyAtom);
  const active = pageEntry === null || pageEntry === history.entry;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<FavoriteSort<VideoSortField>>(ORDER);
  const folder = (entries.find((entry) => entry.item.ref.id === picked) ?? entries[0])?.item;

  useEffect(() => {
    if (!split.compact) setDrawerOpen(false);
  }, [split.compact]);
  usePageSnapshot(
    SLOT,
    {
      capture: () => ({ folder: picked, filter, query, sort }),
      restore: (snapshot) => {
        setPicked(snapshot.folder);
        setFilter(snapshot.filter);
        setQuery(snapshot.query);
        setSort(snapshot.sort);
      },
    },
    true,
  );

  const pick = (id: string) => {
    if (id !== folder?.ref.id) setQuery('');
    setPicked(id);
    setDrawerOpen(false);
  };
  const nav = (
    <FolderNav
      entries={entries}
      filter={filter}
      onFilter={setFilter}
      selected={folder?.ref.id ?? null}
      onPick={pick}
    />
  );

  let body: ReactNode;
  if (failed)
    body = (
      <OnlineFailureView
        failure={failure}
        retry={retry}
        title={t('favorites.failed')}
        platform={platform}
      />
    );
  else if (entries.length === 0)
    body = loading ? (
      <div className={styles.status}>
        <Spinner aria-label={t('album.loading')} />
      </div>
    ) : (
      <EmptyState data-online-empty icon={<Heart48Regular />} title={t('favorites.empty')} />
    );
  else
    body = (
      <div className={styles.body}>
        {!split.compact && (
          <>
            <div className={styles.browser} style={{ width: split.size }}>
              {nav}
            </div>
            <LibrarySplitHandle split={split} label={t('favorites.foldersSplit')} />
          </>
        )}
        {folder && (
          <FolderVideos
            key={folder.ref.id}
            folder={folder}
            query={query}
            onQuery={setQuery}
            sort={sort}
            onSort={setSort}
            onNotice={onNotice}
          />
        )}
      </div>
    );

  return (
    <section
      ref={split.measure}
      className={styles.root}
      aria-label={t('place.favorites')}
      data-page="favorites"
      data-favorites-folders
    >
      <header className={styles.header}>
        {split.compact && entries.length > 0 && (
          <Button
            {...drawerTrigger}
            className={controls.icon}
            appearance="subtle"
            icon={<PanelLeft20Regular />}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            {t('favorites.folders')}
          </Button>
        )}
        <Title2 as="h1" className={styles.title}>
          {t('place.favorites')}
        </Title2>
        {source}
        <SyncBar busy={syncing && entries.length > 0} />
      </header>
      {staleNotice && <div className={styles.notice}>{staleNotice}</div>}
      {notice && (
        <div className={styles.notice}>
          <OnlineNotice notice={notice} onDismiss={() => onNotice(null)} />
        </div>
      )}
      {body}
      {split.compact && (
        <LibraryDrawer
          open={drawerOpen && active}
          title={t('favorites.folders')}
          closeLabel={t('favorites.closeFolders')}
          onOpenChange={setDrawerOpen}
        >
          {nav}
        </LibraryDrawer>
      )}
    </section>
  );
}

/** 收藏夹列表：先自建的、再收藏的，各自一节；筛选只看名称 */
function FolderNav({
  entries,
  filter,
  onFilter,
  selected,
  onPick,
}: {
  readonly entries: readonly FolderEntry[];
  readonly filter: string;
  onFilter(filter: string): void;
  readonly selected: string | null;
  onPick(id: string): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const words = filter.trim().toLocaleLowerCase();
  const shown = words
    ? entries.filter((entry) => entry.item.title.toLocaleLowerCase().includes(words))
    : entries;
  const section = (title: MessageKey, items: readonly FolderEntry[]) =>
    items.length > 0 && (
      <section aria-label={t(title)}>
        <h3 className={styles.section}>
          <span>{t(title)}</span>
          <span className={styles.sectionCount}>{number.format(items.length)}</span>
        </h3>
        <ul className={styles.rows}>
          {items.map(({ item }) => (
            <li key={item.ref.id}>
              <FolderRow
                folder={item}
                count={item.trackCount === null ? null : number.format(item.trackCount)}
                selected={item.ref.id === selected}
                onPick={onPick}
              />
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <nav className={styles.nav} aria-label={t('favorites.folders')}>
      <div className={styles.filter}>
        <FindBox
          className={styles.filterBox}
          value={filter}
          onText={onFilter}
          label={t('favorites.filterFolders')}
        />
      </div>
      <div className={styles.navScroll}>
        {section(
          'favorites.created',
          shown.filter((entry) => entry.created),
        )}
        {section(
          'favorites.collected',
          shown.filter((entry) => !entry.created),
        )}
        {shown.length === 0 && <p className={styles.empty}>{t('favorites.noMatches')}</p>}
      </div>
    </nav>
  );
}

function FolderRow({
  folder,
  count,
  selected,
  onPick,
}: {
  readonly folder: MusicPlaylist;
  readonly count: string | null;
  readonly selected: boolean;
  onPick(id: string): void;
}) {
  return (
    <button
      type="button"
      className={styles.row}
      aria-current={selected || undefined}
      data-favorites-folder={folder.ref.id}
      onClick={() => onPick(folder.ref.id)}
    >
      <span className={styles.thumb}>
        {folder.cover && (
          <FadeImage
            src={onlineCoverUrl(folder.cover, THUMB_HEIGHT * (globalThis.devicePixelRatio || 1))}
            alt=""
            loading="lazy"
          />
        )}
      </span>
      <span className={styles.name}>{folder.title}</span>
      {count !== null && <span className={styles.count}>{count}</span>}
    </button>
  );
}
