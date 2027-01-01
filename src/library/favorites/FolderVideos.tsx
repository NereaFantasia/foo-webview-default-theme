import { Button, Spinner } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowShuffle20Regular,
  Folder16Regular,
  MoreHorizontal20Regular,
  Play20Filled,
  Stack16Regular,
  Video16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useMemo, useState } from 'react';
import { windowReturnsAtom } from '../../host/windowActivity.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { Metadata, MetadataItem } from '../../kit/Metadata.tsx';
import { SortMenu } from '../../kit/SortMenu.tsx';
import { useService } from '../../kit/useService.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import { onlineListKey, onlineListsKey } from '../../playback/onlineLists.ts';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import type { MusicPlaylist, MusicTrack } from '../../server/musicObjects.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { FindBox } from '../../kit/FindBox.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { CoverGrid } from '../cover-tile/CoverGrid.tsx';
import { VIDEO_GRID_SHAPE } from '../cover-tile/VideoTile.tsx';
import { shuffled } from '../online/onlineListRows.ts';
import { OnlineFailureView } from '../online/OnlineListStatus.tsx';
import { useBlockedTrack, useUnblock } from '../search/online/OnlineItems.tsx';
import { OnlineMore } from '../search/online/OnlineMore.tsx';
import { OnlineObjectMenu, objectTargetOf } from '../search/online/OnlineObjectMenu.tsx';
import { onlineListSource, onlinePlayKey } from '../search/online/onlinePlay.ts';
import { OnlineTrackMenu } from '../search/online/OnlineTrackMenu.tsx';
import { OnlineVideoTrackTile } from '../search/online/OnlineVideoTiles.tsx';
import {
  VIDEO_SORT_FIELDS,
  videoRows,
  type FavoriteSort,
  type VideoSortField,
} from './favoritesRows.ts';
import styles from './FolderVideos.module.css';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';

const SORT_LABELS = {
  order: 'onlineList.order.playlist',
  title: 'table.title',
  duration: 'table.duration',
  plays: 'table.playCount',
  published: 'favorites.published',
} as const satisfies Record<VideoSortField, MessageKey>;
/** 换了字段：播放次数与发布时间缺省从多到少、新到旧，其余升序 */
const firstDirection = (field: VideoSortField) => field === 'plays' || field === 'published';

const COVER_HEIGHT = 64;
const NO_TRACKS: readonly MusicTrack[] = [];
const keyOfTrack = (track: MusicTrack) => track.ref.id;

/**
 * 一个收藏夹的视频：标题行写封面、名称、种类与视频数和 UP 主，右边是播放、随机播放与更多；下面查找与排序，
 * 再下面是视频卡。滚到底接着读下一页；查找与排序只作用于已读到的视频
 */
export function FolderVideos({
  folder,
  query,
  onQuery,
  sort,
  onSort,
  onNotice,
}: {
  readonly folder: MusicPlaylist;
  readonly query: string;
  onQuery(query: string): void;
  readonly sort: FavoriteSort<VideoSortField>;
  onSort(sort: FavoriteSort<VideoSortField>): void;
  onNotice(notice: MessageKey | null): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const controls = useViewControlStyles();
  const lists = useService(onlineListsKey);
  const player = useService(onlinePlayKey);
  const blocked = useBlockedTrack(useUnblock());
  const list = useMemo(() => ({ kind: 'playlist' as const, ref: folder.ref }), [folder.ref]);
  const state = useAtomValueRawSync(lists.lists).get(onlineListKey(list));
  const returns = useAtomValueRawSync(windowReturnsAtom);
  useEffect(() => lists.want(list, true), [lists, list, returns]);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [trackMenu, setTrackMenu] = useState<{
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
    readonly modal: true;
  } | null>(null);
  const [objectMenu, setObjectMenu] = useState<TablePoint | null>(null);

  const items = state?.items ?? NO_TRACKS;
  const collator = useMemo(
    () => new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }),
    [locale],
  );
  const rows = useMemo(
    () => videoRows(items, query, sort, collator),
    [items, query, sort, collator],
  );
  const start = (tracks: readonly MusicTrack[], index: number): unknown => {
    onNotice(null);
    const source = onlineListSource({ kind: 'playlist', ref: folder.ref, title: folder.title });
    return player.play(tracks, index, source).then((ok) => {
      if (!ok) onNotice('songs.playFailed');
    });
  };
  const activate = (track: MusicTrack) => {
    if (!blocked(track)) start(rows, rows.indexOf(track));
  };
  const playable = items.length > 0;

  const status =
    state?.phase === 'failed' ? (
      <OnlineFailureView
        failure={state.failure}
        retry={() => lists.retry(list)}
        title={t('onlineList.failed.playlist')}
        missing={t('onlineList.missing.playlist', {
          platform: platformName(t, folder.ref.platform),
        })}
        platform={folder.ref.platform}
      />
    ) : state?.phase !== 'ready' ? (
      <div className={styles.status}>
        <Spinner aria-label={t('album.loading')} />
      </div>
    ) : rows.length === 0 && query.trim() !== '' ? (
      <p className={styles.empty}>{t('favorites.noMatches')}</p>
    ) : null;

  return (
    <div
      ref={setScroller}
      className={styles.root}
      data-ready={state?.phase === 'ready' || undefined}
      data-favorites-folder-videos
    >
      <CoverGrid
        shape={VIDEO_GRID_SHAPE}
        keyOf={keyOfTrack}
        items={rows}
        scroller={scroller}
        label={folder.title}
        render={(track) => (
          <OnlineVideoTrackTile
            track={track}
            onPlay={() => activate(track)}
            onMenu={(at) => setTrackMenu({ at, tracks: [track], modal: true })}
          />
        )}
        header={() => (
          <>
            <header className={styles.intro}>
              <span className={styles.cover}>
                {folder.cover && (
                  <FadeImage
                    src={onlineCoverUrl(
                      folder.cover,
                      COVER_HEIGHT * (globalThis.devicePixelRatio || 1),
                    )}
                    alt=""
                  />
                )}
              </span>
              <div className={styles.summary}>
                <h2 className={styles.folderTitle}>{folder.title}</h2>
                <Metadata className={styles.meta}>
                  {folder.series ? (
                    <MetadataItem icon={<Stack16Regular />}>{t('favorites.series')}</MetadataItem>
                  ) : (
                    <MetadataItem icon={<Folder16Regular />}>{t('favorites.folder')}</MetadataItem>
                  )}
                  {folder.trackCount !== null && (
                    <MetadataItem icon={<Video16Regular />}>
                      {t(
                        plural(
                          folder.trackCount,
                          'favorites.videoCountOne',
                          'favorites.videoCount',
                        ),
                        {
                          count: folder.trackCount,
                        },
                      )}
                    </MetadataItem>
                  )}
                </Metadata>
                {folder.creator && <span className={styles.creator}>{folder.creator.name}</span>}
              </div>
              <div className={styles.actions}>
                <PrimaryPlayButton
                  raised
                  shape="circular"
                  icon={<Play20Filled />}
                  disabled={!playable}
                  onClick={() => start(items, 0)}
                >
                  {t('album.play')}
                </PrimaryPlayButton>
                <Button
                  appearance="subtle"
                  className={controls.icon}
                  icon={<ArrowShuffle20Regular />}
                  disabled={!playable}
                  onClick={() => start(shuffled(items), 0)}
                >
                  {t('album.shuffleAll')}
                </Button>
                <Tooltip content={t('common.more')} relationship="label">
                  <Button
                    appearance="subtle"
                    className={controls.icon}
                    icon={<MoreHorizontal20Regular />}
                    aria-label={t('common.more')}
                    onClick={(event) => {
                      const box = event.currentTarget.getBoundingClientRect();
                      setObjectMenu({ x: box.left, y: box.bottom });
                    }}
                  />
                </Tooltip>
              </div>
            </header>
            <div className={styles.tools}>
              <FindBox
                className={styles.search}
                value={query}
                label={t('favorites.find')}
                onText={onQuery}
              />
              <SortMenu
                groups={[
                  {
                    options: VIDEO_SORT_FIELDS.map((value) => ({
                      value,
                      label: t(SORT_LABELS[value]),
                    })),
                  },
                ]}
                field={sort.field}
                descending={sort.descending}
                onField={(field) => onSort({ field, descending: firstDirection(field) })}
                onDescending={(descending) => onSort({ ...sort, descending })}
                tool={{ labelled: true }}
              />
            </div>
            {status}
          </>
        )}
      />
      {state && (
        <OnlineMore
          more={state.cursor !== null}
          loadingMore={state.loadingMore}
          moreFailed={state.moreFailed}
          scroller={scroller}
          onMore={() => void lists.more(list)}
        />
      )}
      <OnlineTrackMenu
        menu={trackMenu}
        onClose={() => setTrackMenu(null)}
        onPlay={(picked) => {
          const only = picked.length === 1 ? picked[0] : undefined;
          if (only) start(rows, rows.indexOf(only));
          else start(picked, 0);
        }}
        onQueued={(ok) => onNotice(ok ? null : 'online.queueFailed')}
        onFailed={onNotice}
      />
      <OnlineObjectMenu
        menu={
          objectMenu
            ? { at: objectMenu, target: { ...objectTargetOf(folder), tracks: items } }
            : null
        }
        onClose={() => setObjectMenu(null)}
        onFailed={onNotice}
      />
    </div>
  );
}
