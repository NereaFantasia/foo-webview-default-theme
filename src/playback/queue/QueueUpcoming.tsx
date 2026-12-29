import { Button, mergeClasses } from '@fluentui/react-components';
import { MusicNote2Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { memo, useState, type ReactNode } from 'react';
import { trackAlbumKeyOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { OnlineListSubject } from '../../nav/places.ts';
import { autoplaySplitAtom, autoplayStartAtom } from '../autoplayTail.ts';
import { onlineCoverUrl } from '../onlineTracks.ts';
import { useListCover } from '../useListCover.ts';
import { currentTrackAtom } from '../playback.ts';
import { CoverImage } from '../../covers/CoverImage.tsx';
import { pluralAtom } from '../../i18n/plural.ts';
import { useService } from '../../kit/useService.ts';
import { InfinityIcon } from './QueueAutoplay.tsx';
import { queueKey } from './queueServices.ts';
import { upListAtom } from './upNext.ts';
import { UP_NEXT_PAGE_SIZE, type UpNextTrack } from './upNextModel.ts';
import { useQueueCover } from './useQueueCover.ts';
import { useUpNextSource, type UpNextSourceKind } from './useUpNextSource.ts';
import type { QueueList, QueueListRow } from './useQueueList.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { SPLIT_HEAD_HEIGHT, useQueueRowHeight } from './queueRowHeight.ts';
import { QueueTextRow } from './QueueTextRow.tsx';
import { rowOffset, rowSlot } from './rowOffset.ts';
import type { useQueueViewport } from './useQueueViewport.ts';
import listStyles from './QueueList.module.css';
import styles from './QueueUpcoming.module.css';

interface QueueUpcomingProps {
  readonly list: QueueList;
  readonly viewport: ReturnType<typeof useQueueViewport>;
  rowOf(row: QueueListRow): ReactNode;
  /** 节头右侧、来源缩略图左边的键 */
  readonly tools?: ReactNode;
}

/** 来源缩略图最大的边长（沉浸视图），按它向平台要图，单位 CSS 像素 */
const THUMB_MAX_PX = 48;

/** 「来自 {source}」按这个记号拆成来源名前后两段：来源名单独着色、可点 */
const SLOT = '\uE000';

function Tile({ track }: { readonly track: UpNextTrack }) {
  const url = useQueueCover(track.handle || track.path, false, undefined, trackAlbumKeyOf(track));
  return url ? <CoverImage fade src={url} alt="" draggable={false} /> : <span />;
}

/**
 * 专辑取第一首；播放列表取前四张不同专辑各一首，凑不满四张时只取第一首；种子电台取当前曲目，即先放的种子；
 * 其余地点不取，画图标
 */
function pickTiles(
  kind: UpNextSourceKind,
  rows: readonly QueueListRow[],
  current: UpNextTrack | null,
): readonly UpNextTrack[] {
  if (kind === 'other') return [];
  if (kind === 'seed') return current ? [current] : [];
  const albums = new Map<string, UpNextTrack>();
  for (const { track } of rows) {
    const key = trackAlbumKeyOf(track) ?? track.handle;
    if (!albums.has(key)) albums.set(key, track);
    if (albums.size === 4) break;
  }
  const picked = [...albums.values()];
  return kind === 'playlist' && picked.length === 4 ? picked : picked.slice(0, 1);
}

interface PickedTiles {
  readonly key: string;
  readonly tiles: readonly UpNextTrack[];
}

/**
 * 来源缩略图：每轮起播读到第一批曲目时定下画哪几张封面，之后播放推进、编辑「接下来」都不再换
 * 「接下来」刷新期间 `rows` 还是上一轮的，等读到新的一批再定
 */
const SourceThumb = memo(function SourceThumb({
  kind,
  sourceKey,
  rows,
  stale,
}: {
  readonly kind: UpNextSourceKind;
  readonly sourceKey: string;
  readonly rows: readonly QueueListRow[];
  readonly stale: boolean;
}) {
  const [picked, setPicked] = useState<PickedTiles | null>(null);
  const current = useAtomValueRawSync(currentTrackAtom);
  if (picked?.key !== sourceKey && !stale && rows.length > 0) {
    setPicked({ key: sourceKey, tiles: pickTiles(kind, rows, current) });
  }
  const tiles = picked?.key === sourceKey ? picked.tiles : [];
  return (
    <span className={styles.upThumb} data-tiles={tiles.length || undefined} aria-hidden>
      {tiles.length > 0 ? (
        tiles.map((track) => <Tile key={track.handle} track={track} />)
      ) : (
        <MusicNote2Regular />
      )}
    </span>
  );
});

/** 一张在线图铺满缩略图；还没有地址时只有底色 */
function OnlineThumb({
  url,
  round,
  onError,
}: {
  readonly url: string | undefined;
  readonly round?: boolean;
  onError?(): void;
}) {
  return (
    <span className={styles.upThumb} data-round={round || undefined} aria-hidden>
      {url && (
        <CoverImage
          fade
          src={onlineCoverUrl(url, THUMB_MAX_PX * window.devicePixelRatio)}
          alt=""
          draggable={false}
          onError={onError}
        />
      )}
    </span>
  );
}

/** 来源记下的封面，加载失败时画 `children` */
function SourceArtwork({ url, children }: { readonly url: string; readonly children: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  return failed === url ? children : <OnlineThumb url={url} onError={() => setFailed(url)} />;
}

/**
 * 在线歌单的封面或艺人的头像。读回之前只有底色；这张列表没有封面或读不到时画 `children`
 */
function OwnerThumb({
  list,
  children,
}: {
  readonly list: OnlineListSubject;
  readonly children: ReactNode;
}) {
  const url = useListCover(list);
  if (url === null) return children;
  return <OnlineThumb url={url} round={list.kind === 'artist'} />;
}

/**
 * 只列这一轮还剩的曲目，到末尾就停；循环列表走到末尾后回到开头由播放顺序（播放栏）反映，这里不画。
 * 推算不出下一首时列出整个队列，标题写「队列」
 * 自动播放接上的曲目在末尾另成一段，标题随列表滚动；前面没有别的曲目时，粘住的节头写「自动播放」，不写来源
 */
export function QueueUpcoming({ list, viewport, rowOf, tools }: QueueUpcomingProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const viewControls = useViewControlStyles();
  const rowHeight = useQueueRowHeight();
  const services = useService(queueKey);
  const upNext = useAtomValueRawSync(upListAtom);
  const from = useUpNextSource();
  const start = useAtomValueRawSync(autoplayStartAtom);
  const splitAt = useAtomValueRawSync(autoplaySplitAtom);
  const source = start === 0 ? null : from;
  const positions = new Set(viewport.visible.map((item) => list.queued.length + item.index + 1));
  const shownRows = list.upNext.filter((row) => positions.has(row.number));
  const fromLabel = source ? t('queue.from', { source: source.label }) : '';
  const countOf = (count: number) => t(plural(count, 'queue.countOne', 'queue.count'), { count });
  const [before = '', after = ''] = t('queue.from', { source: SLOT }).split(SLOT);
  const tiles = source && (
    <SourceThumb
      kind={source.kind}
      sourceKey={source.key}
      rows={list.upNext}
      stale={upNext.refreshing}
    />
  );
  return (
    <>
      {upNext.total > 0 && (
        <section
          className={`${listStyles.section} ${styles.section}`}
          data-queue-section="upnext"
          data-one-line={!source || undefined}
        >
          {/* 节头滚到顶后粘住，形态与静止时相同 */}
          <div className={styles.upHead} data-queue-head="upnext">
            <span className={styles.upHeadText}>
              <span className={styles.upHeadTitle}>
                {start === 0 && <InfinityIcon />}
                {t(upNext.whole ? 'queue.whole' : start === 0 ? 'queue.autoplay' : 'queue.upNext')}
                <span className={styles.upHeadCount}>{countOf(splitAt ?? upNext.total)}</span>
              </span>
              {source && (
                <span className={styles.upHeadSub} data-tip={fromLabel}>
                  {before}
                  <button
                    type="button"
                    className={styles.source}
                    data-press="off"
                    aria-label={fromLabel}
                    onClick={source.open}
                  >
                    {source.shortLabel}
                  </button>
                  {after}
                </span>
              )}
            </span>
            {tools}
            {source && (
              <button
                type="button"
                className={styles.upThumbButton}
                tabIndex={-1}
                aria-hidden
                onClick={source.open}
              >
                {source.online ? (
                  <OwnerThumb list={source.online}>{tiles}</OwnerThumb>
                ) : source.artwork ? (
                  <SourceArtwork url={source.artwork}>{tiles}</SourceArtwork>
                ) : (
                  tiles
                )}
              </button>
            )}
          </div>
          {/* 行在粘住的节头下沿淡出靠这一层的遮罩（见队列列表的样式） */}
          <div className={styles.upBody}>
            <div
              ref={viewport.element}
              className={listStyles.list}
              role="listbox"
              aria-label={t(upNext.whole ? 'queue.list' : 'queue.upNextList')}
              aria-multiselectable
              style={{ height: viewport.height }}
              inert={upNext.refreshing}
              aria-busy={upNext.refreshing}
              data-queue-virtual-list
              data-queue-racing={viewport.racing || undefined}
            >
              {splitAt !== null && (
                <div
                  className={mergeClasses(listStyles.virtualRow, listStyles.split)}
                  role="presentation"
                  data-queue-slot="autoplay"
                  style={{
                    height: SPLIT_HEAD_HEIGHT,
                    ...rowOffset(splitAt * rowHeight),
                    ...rowSlot(splitAt),
                  }}
                >
                  <div className={listStyles.head} data-queue-head="autoplay">
                    <span className={listStyles.label}>
                      <InfinityIcon />
                      {t('queue.autoplay')}
                      <span className={listStyles.count}>{countOf(upNext.total - splitAt)}</span>
                    </span>
                  </div>
                </div>
              )}
              {/* 行直接画在列表里，随滚动内容原生滚动；不套粘性视口与行带（见 `useQueueVirtualRows` 的 `sticky`） */}
              {viewport.visible.map((item) => {
                const row = shownRows.find(
                  (entry) => entry.number === list.queued.length + item.index + 1,
                );
                const failed = upNext.failedPages.has(Math.floor(item.index / UP_NEXT_PAGE_SIZE));
                return (
                  <div
                    key={row?.key ?? `pending:${upNext.version}:${item.index}`}
                    className={listStyles.virtualRow}
                    data-queue-slot={item.index}
                    style={{
                      height: rowHeight,
                      ...rowOffset(item.top),
                      ...rowSlot(item.index),
                    }}
                  >
                    {row && viewport.textOnly(item.index) ? (
                      <QueueTextRow
                        kind="upnext"
                        track={row.track}
                        selected={list.isSelected(row)}
                        playing={row.row !== null && row.row === upNext.whole?.playing}
                      />
                    ) : row ? (
                      rowOf(row)
                    ) : (
                      <div
                        className={listStyles.placeholder}
                        role="option"
                        aria-disabled
                        aria-selected={false}
                        aria-label={t('queue.loadingRows')}
                      >
                        <span className={listStyles.placeholderCover} aria-hidden />
                        {failed ? (
                          <Button
                            className={viewControls.icon}
                            appearance="subtle"
                            size="small"
                            onClick={() =>
                              void services.upNext.readRange(item.index, item.index, true)
                            }
                          >
                            {t('queue.retryRows')}
                          </Button>
                        ) : (
                          <span className={listStyles.placeholderText} aria-hidden>
                            <span />
                            <span />
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
