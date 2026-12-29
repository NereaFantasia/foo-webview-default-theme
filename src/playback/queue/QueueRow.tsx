import {
  MoreHorizontal16Regular,
  MusicNote2Regular,
  Play16Filled,
  ReOrderDotsVertical16Regular,
} from '@fluentui/react-icons';
import { makeStyles, mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import {
  createContext,
  memo,
  useContext,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { trackAlbumKeyOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { CoverImage } from '../../covers/CoverImage.tsx';
import { KeySpinner } from '../../kit/KeySpinner.tsx';
import { useService } from '../../kit/useService.ts';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { PlayingMark } from '../../track/PlayingMark.tsx';
import { TrackPlayKey } from '../../track/TrackPlayKey.tsx';
import { onlineKeyAt, onlineRefOf } from '../onlineTracks.ts';
import { clockText } from '../seekDraft.ts';
import { QueueRating } from './QueueRating.tsx';
import styles from './QueueRow.module.css';
import { queueKey } from './queueServices.ts';
import { rowSlot } from './rowOffset.ts';
import type { UpNextTrack } from './upNext.ts';
import { useQueueCover } from './useQueueCover.ts';
import { TrackAlbum, TrackArtists } from '../../track/TrackCredits.tsx';
import { TrackMetadata } from '../../track/TrackMetadata.tsx';
import { useDisplayTrack } from '../../track/displayTrack.ts';
import { FavoriteGlyph } from '../../track/FavoriteGlyph.tsx';
import { useFavorite } from '../../track/useFavorite.ts';
import { useOpening } from '../../track/useOpening.ts';

/** 菜单与键盘开菜单的落点，视口坐标 */
export interface RowPoint {
  readonly x: number;
  readonly y: number;
}

export interface QueueRowProps {
  /**
   * `queued` 是插播队列那一段，`upnext` 是来源里接下来的，`earlier` 是正在播的这一首前面那几行，
   * `current` 是正在播的这一首：行尾是正在播放的记号，曲名取强调色
   */
  readonly kind: 'queued' | 'upnext' | 'earlier' | 'current' | 'review';
  readonly rowKey: string;
  readonly track: UpNextTrack;
  readonly selected: boolean;
  /** 键盘焦点停在这一行：它是列表里唯一能 Tab 进来的一行 */
  readonly current: boolean;
  /** 正被拖着：原位变淡 */
  readonly lifted: boolean;
  /** 能拖着调顺序：悬停时左边距里出现拖拽手柄 */
  readonly movable?: boolean;
  /** 整个队列里正在播放的那一行，画法同 `current` */
  readonly playing?: boolean;
  /** 不在虚拟行里的行（插播队列那一段）是这一段的第几行，拖动让位时用；虚拟行写在外层 */
  readonly slot?: number;
  /** 行尾写这个时刻，给历史页用；这时不画评分：收听记录里没有评分 */
  readonly time?: string;
  /**
   * 这一行在一组里的位置：`start` 是首行、`end` 是末行、`only` 兼有；中段不传。外框把行画成卡时，
   * 首尾行的外缘用大圆角（`--queue-edge-radius`），平铺的行不受影响
   */
  readonly edge?: 'start' | 'end' | 'only';
  onPointerDown(event: PointerEvent<HTMLDivElement>, key: string): void;
  onPlay(key: string): void;
  onMenu(key: string, at: RowPoint): void;
  onFocus(key: string): void;
}

/**
 * 为真时行尾常驻时长，左边再排两样：评过分的实心星（悬停时露出其余的空星、可以点），收藏了的在线曲目一颗心。
 * 曲名大一档。沉浸视图的队列页与历史页打开；缺省不画，右侧卡就是这样
 */
export const QueueStatusMarksContext = createContext(false);

const useMarkStyles = makeStyles({
  // 常驻的星与悬停时露出的空星都用次要色，不和标题抢视线；悬停前后星不变色
  rating: {
    '& .fui-RatingItem__selectedIcon': { color: 'var(--text-secondary)' },
    '& .fui-RatingItem__unselectedIcon': { color: 'var(--text-secondary)' },
  },
  // 不悬停、焦点不在行里：只露出评了的星
  resting: {
    '& .fui-RatingItem__unselectedIcon': { visibility: 'hidden' },
  },
});

/** 收藏了的在线曲目常驻的一颗心；本地曲目、没收藏、收藏还没读到时不画。收藏与取消在右键菜单与播放栏里 */
function FavoriteMark({ path }: { readonly path: string }) {
  const favorite = useFavorite('track', onlineRefOf(path), null);
  return favorite.available && favorite.on ? (
    <FavoriteGlyph favorite={favorite} size={16} className={styles.favoriteMark} />
  ) : null;
}

/** 拖拽手柄，悬停时出现在行的左边距里 */
function DragHandle() {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <span className={styles.handle} data-tip={t('queue.drag')} data-queue-handle>
      <ReOrderDotsVertical16Regular />
    </span>
  );
}

/** 正在播的这一首在行尾的记号：出声时跳动，暂停时静止 */
function NowPlayingMark() {
  const t = useAtomValueRawSync(translateAtom);
  const playing = useAtomValueRawSync(useService(queueKey).deps.playing);
  return (
    <PlayingMark className={styles.playingMark} active={playing} label={t('table.nowPlaying')} />
  );
}

/** 正在播的这一行封面上的键：暂停或继续 */
function NowPlayingKey() {
  const playing = useAtomValueRawSync(useService(queueKey).deps.playing);
  return (
    <TrackPlayKey
      className={styles.play}
      data-press="parent"
      playing={playing ? 'active' : 'paused'}
      onPlay={() => {}}
      stopClick
      onPointerDown={(event) => event.stopPropagation()}
    />
  );
}

/** 沉浸视图行尾的时长；还不知道时为空 */
export const durationText = (track: Pick<UpNextTrack, 'duration'>) =>
  track.duration > 0 ? clockText(track.duration) : '';

/** 封面；没有地址或加载出错时画占位图标 */
function RowCover({ url }: { readonly url: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = url && failed !== url ? url : null;
  return shown ? (
    <CoverImage
      fade
      src={shown}
      alt=""
      draggable={false}
      loading="lazy"
      onError={() => setFailed(shown)}
    />
  ) : (
    <MusicNote2Regular />
  );
}

/**
 * 队列页的一行。能拖的行悬停时在左边距里出拖拽手柄；封面悬停时压暗、出播放键；标题行右端悬停时出五颗星，
 * 标题在星前截断；副标题写艺人与专辑，名字可点；行尾悬停时出 ⋯。单击选中，
 * 双击与封面上的播放键立即播放；正在播的这一行，封面上的键改为暂停或继续
 *
 * 行里的键都不进 Tab 顺序：键盘用户在行上按 Enter 播放、按菜单键开菜单，菜单里有同样的几样
 *
 * 虚拟滚动每次提交都会重排整屏的行，行用 `memo` 挡住没变的：使用方的四个回调要给引用不变的（`useStableCallback`），
 * 曲目对象在已读的页里本来就是同一个
 */
export const QueueRow = memo(function QueueRow(props: QueueRowProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { kind, rowKey } = props;
  const { track, title } = useDisplayTrack(props.track);
  const coverElement = useRef<HTMLSpanElement>(null);
  const cover = useQueueCover(
    track.handle || track.path,
    false,
    coverElement,
    trackAlbumKeyOf(track),
  );
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const marks = useContext(QueueStatusMarksContext);
  const showRating = useAtomValueRawSync(playerBarDisplayAtom).rating;
  const markStyles = useMarkStyles();
  const resting = !(hovered || focused);
  const playing = kind === 'current' || props.playing;
  const opening = useOpening(onlineKeyAt(track.path));
  const menuAt = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    props.onMenu(rowKey, { x: event.clientX, y: event.clientY });
  };
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  return (
    <div
      id={`queue-row-${rowKey}`}
      className={styles.row}
      role="option"
      aria-selected={props.selected}
      tabIndex={props.current ? 0 : -1}
      data-queue-row={rowKey}
      data-press-menu
      data-kind={kind}
      data-playing={playing || undefined}
      aria-current={playing || undefined}
      data-track-handle={track.handle}
      data-selected={props.selected || undefined}
      data-lifted={props.lifted || undefined}
      data-movable={props.movable || undefined}
      style={props.slot === undefined ? undefined : rowSlot(props.slot)}
      data-status-marks={marks || undefined}
      data-edge-start={props.edge === 'start' || props.edge === 'only' || undefined}
      data-edge-end={props.edge === 'end' || props.edge === 'only' || undefined}
      onPointerDown={(event) => props.onPointerDown(event, rowKey)}
      onDoubleClick={() => props.onPlay(rowKey)}
      onContextMenu={menuAt}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        ))
          setFocused(false);
      }}
      onFocus={(event) => {
        if (event.target === event.currentTarget) props.onFocus(rowKey);
      }}
    >
      {props.movable && <DragHandle />}
      <span ref={coverElement} className={styles.cover}>
        <RowCover url={cover} />
        {playing ? (
          <NowPlayingKey />
        ) : (
          <button
            type="button"
            className={styles.play}
            data-press="parent"
            tabIndex={-1}
            aria-label={t('queue.playTrack', { title })}
            onPointerDown={stop}
            onDoubleClick={stop}
            aria-busy={opening || undefined}
            data-opening={opening || undefined}
            onClick={(event) => {
              event.stopPropagation();
              if (!opening) props.onPlay(rowKey);
            }}
          >
            {opening ? <KeySpinner /> : <Play16Filled />}
          </button>
        )}
      </span>
      <span className={styles.identity}>
        <span className={styles.titleLine}>
          <span className={styles.title}>{title}</span>
          {!marks && props.time === undefined && showRating && !resting && (
            <span className={styles.rating}>
              <QueueRating track={track} />
            </span>
          )}
        </span>
        <TrackMetadata
          share
          className={styles.subtitle}
          artist={track.artist}
          album={track.album}
          artistContent={<TrackArtists track={track} tabIndex={-1} />}
          albumContent={<TrackAlbum track={track} tabIndex={-1} />}
        />
      </span>
      {marks ? (
        <span className={styles.trail}>
          {showRating && props.time === undefined && (
            <span className={styles.ratingSlot}>
              <QueueRating
                track={track}
                inert={resting}
                className={mergeClasses(markStyles.rating, resting && markStyles.resting)}
              />
            </span>
          )}
          <span className={styles.favoriteSlot}>
            <FavoriteMark path={track.path} />
          </span>
          <span className={styles.duration}>{props.time ?? durationText(track)}</span>
        </span>
      ) : playing ? (
        <span className={styles.duration}>
          <NowPlayingMark />
        </span>
      ) : (
        props.time !== undefined && <span className={styles.duration}>{props.time}</span>
      )}
      <span className={styles.tail}>
        <button
          type="button"
          className={styles.more}
          tabIndex={-1}
          aria-label={t('common.more')}
          data-tip={t('common.more')}
          onPointerDown={stop}
          onDoubleClick={stop}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            event.stopPropagation();
            props.onMenu(rowKey, { x: box.left, y: box.bottom });
          }}
        >
          <MoreHorizontal16Regular />
        </button>
      </span>
    </div>
  );
});

/** 拖动副本不包含按钮、焦点或列表身份，避免重复参与选择和命令 */
export function QueueRowPreview(props: { readonly track: UpNextTrack }) {
  const { track, title } = useDisplayTrack(props.track);
  const cover = useQueueCover(track.handle || track.path, false, undefined, trackAlbumKeyOf(track));
  const marks = useContext(QueueStatusMarksContext);
  return (
    <div className={styles.row} data-preview data-status-marks={marks || undefined}>
      <DragHandle />
      <span className={styles.cover}>
        <RowCover url={cover} />
      </span>
      <span className={styles.identity}>
        <span className={styles.titleLine}>
          <span className={styles.title}>{title}</span>
        </span>
        <TrackMetadata
          share
          className={styles.subtitle}
          artist={track.artist}
          album={track.album}
        />
      </span>
    </div>
  );
}
