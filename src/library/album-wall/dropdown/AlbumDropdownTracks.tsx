import { makeStyles, mergeClasses } from '@fluentui/react-components';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { Bone, boneOrder } from '../../../kit/Bone.tsx';
import { PlayingMark } from '../../../track/PlayingMark.tsx';
import { TrackArtists } from '../../../track/TrackCredits.tsx';
import { trackLinks } from '../../../track/trackLinks.ts';
import { ObjectLink } from '../../../nav/ObjectLink.tsx';
import { onlineTracksAtom } from '../../../playback/onlineTracks.ts';
import { trackKeyOf } from '../../../playback/playbackContract.ts';
import { playingAudibleAtom, playingTrackKeyAtom } from '../../../playback/playingTrack.ts';
import { durationText, trackNumberText } from '../../../table/cellText.ts';
import { RatingCell } from '../../../table/RatingCell.tsx';
import { TablePreviewContext } from '../../../table/tableContext.ts';
import { playerBarDisplayAtom } from '../../../theme/playerBarDisplay.ts';
import { ratingsVersionAtom, ratingsKey } from '../../../track/trackRatings.ts';
import { TrackPlayKey } from '../../../track/TrackPlayKey.tsx';
import { LIST_ROW_MOTION, LIST_ROW_SELECTED_MOTION } from '../../../motion/listRowMotion.ts';
import styles from './AlbumDropdownTracks.module.css';
import {
  DROPDOWN_METRICS,
  estimatedShapes,
  layoutTracks,
  trackColumnCount,
  trackShapes,
  trackUnits,
  type PlacedTrackItem,
  type TrackLayout,
} from '../albumDropdown.ts';
import type { MenuPoint } from '../../albumMenu.ts';
import { useRestoredTracks, useTracksMemory, type TracksMemory } from './useTracksMemory.ts';
import {
  albumGroupsAtom,
  albumKeyOf,
  trackCreditOf,
  trackPathOf,
  type Album,
} from '../../../host/libraryContract.ts';
import { useService } from '../../../kit/useService.ts';
import {
  activate,
  emptySelection,
  menuSelection,
  pruneSelection,
  selectAll,
  type Modifiers,
} from '../../../kit/keyedSelection.ts';

const useRowStyles = makeStyles({
  row: LIST_ROW_MOTION,
  selected: LIST_ROW_SELECTED_MOTION,
});

/** 首数超过它才只画滚动位置附近的项：再少时全画更省，也少一层行为 */
const WINDOW_FROM = 64;
/** 露出的范围上下各多画这么高，CSS 像素 */
const OVERSCAN = 8 * DROPDOWN_METRICS.rowHeight;
/** 滚过这么高才换一次窗口，CSS 像素 */
const WINDOW_STEP = 4 * DROPDOWN_METRICS.rowHeight;

export interface AlbumDropdownTracksProps {
  readonly album: Album;
  /** 与封面墙交接选中、滚动位置与焦点；正收起的与正被换下去的给 null */
  readonly memory: TracksMemory | null;
  /** 专辑所属曲目列表（未加载或加载失败时为 null） */
  readonly tracks: readonly LibraryTrack[] | null;
  readonly failed: boolean;
  /** 骨架屏占位渲染开关（展开过渡完成后才展示） */
  readonly skeleton: boolean;
  /** 曲目区的宽与最多露出的高，CSS 像素；排不下时曲目区自己滚动 */
  readonly width: number;
  readonly height: number;
  /** 起播指定索引曲目回调 */
  readonly onPlay: (index: number) => void;
  /** 呼出曲目快捷操作菜单回调 */
  readonly onMenu: (
    tracks: readonly LibraryTrack[],
    index: number,
    point: MenuPoint,
    ratingStamp: number,
  ) => void;
  /** 起拖选中的几首，`lead` 是按下的那一首；不给时行不可拖 */
  readonly onDrag?: (
    tracks: readonly LibraryTrack[],
    lead: LibraryTrack,
    event: DragEvent<HTMLElement>,
  ) => void;
}

/** 一栏多宽：栏宽在上下限之间平分曲目区，栏距固定 */
function columnWidth(width: number, columns: number): number {
  const { columnGap, columnMax } = DROPDOWN_METRICS;
  return Math.min(columnMax, (width - columnGap * (columns - 1)) / columns);
}

/** 一项在曲目区里的位置 */
function placeOf(item: { column: number; top: number }, column: number): CSSProperties {
  return {
    top: item.top,
    left: item.column * (column + DROPDOWN_METRICS.columnGap),
    width: column,
  };
}

/** 落在 `[from, to)` 这段高里的项；不开窗口时全要 */
function visibleIn(layout: TrackLayout, from: number, to: number): readonly PlacedTrackItem[] {
  return layout.items.filter(
    (item) => item.top + DROPDOWN_METRICS.rowHeight > from && item.top < to,
  );
}

/** 曲目区排好的样子：曲目到了按实际排，没到按专辑行记的首数与碟数估 */
function useTrackLayout(album: Album, tracks: readonly LibraryTrack[] | null, width: number) {
  return useMemo(() => {
    const shapes = tracks
      ? trackShapes(tracks)
      : estimatedShapes(album.trackCount, album.discCount);
    const units = trackUnits(shapes);
    return layoutTracks(units, trackColumnCount(width, units));
  }, [album, tracks, width]);
}

/**
 * 下拉面板的曲目区
 *
 * 曲目按单元排成几栏（作品组整组不拆，碟名作栏里的小标题），各项按排好的位置绝对定位；
 * 排不下时曲目区自己滚动，首数很多时只画滚动位置附近的项。
 * 支持单击选中、双击/回车起播、上下文菜单、起拖与多选组合键；选中的那一首同时交给右侧卡的信息页预览；
 * 悬停时序号切换为播放键，尾部时长切换为交互评分组件；正在播放项突出高亮
 */
export function AlbumDropdownTracks(props: AlbumDropdownTracksProps) {
  const { album, tracks, onPlay, onMenu } = props;
  const t = useAtomValueRawSync(translateAtom);
  const playingKey = useAtomValueRawSync(playingTrackKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const ratings = useService(ratingsKey);
  const preview = useContext(TablePreviewContext);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const groups = useAtomValueRawSync(albumGroupsAtom);
  const showRating = useAtomValueRawSync(playerBarDisplayAtom).rating;
  const classes = useRowStyles();
  useAtomValueRawSync(ratingsVersionAtom);
  // 评分代次时间戳：随曲目重取或组件挂载重新生成，避免过期状态覆盖
  const [stamp, setStamp] = useState(() => ratings.stamp());
  const [stamped, setStamped] = useState(tracks);
  if (stamped !== tracks) {
    setStamped(tracks);
    if (stamped !== null) setStamp(ratings.stamp());
  }
  // 针对复合容器曲目，按当前可见曲目注册并监听评分变更
  useEffect(() => (tracks ? ratings.watch(tracks, stamp) : undefined), [ratings, tracks, stamp]);
  const order = useMemo(() => tracks?.map(trackPathOf) ?? [], [tracks]);
  const restored = useRestoredTracks(props.memory, albumKeyOf(album));
  const [stored, setSelection] = useState(() => restored?.selection ?? emptySelection<string>());
  const [focus, setFocus] = useState(restored?.focus ?? null);
  // 曲目还没到时不剔：交还的选中要留到曲目来
  const selection = tracks ? pruneSelection(stored, order) : stored;
  if (selection !== stored) setSelection(selection);
  const selected = focus === null ? -1 : order.indexOf(focus);
  if (tracks && focus !== null && selected < 0) setFocus(null);
  const list = useRef<HTMLDivElement>(null);
  /** 曲目区滚到的高，按 `WINDOW_STEP` 取整；只在开窗口时更新 */
  const [top, setTop] = useState(() => {
    const y = restored?.scrollTop ?? 0;
    return y - (y % WINDOW_STEP);
  });
  useTracksMemory({
    memory: props.memory,
    key: albumKeyOf(album),
    restored,
    list,
    ready: tracks !== null,
    selection,
    focus,
  });
  const baseId = useId();
  const optionId = (index: number) => `${baseId}-${index}`;
  const layout = useTrackLayout(album, tracks, props.width);
  const column = columnWidth(props.width, layout.columns);
  const shown = Math.min(layout.height, props.height);
  const scrolls = layout.height > props.height;
  const fade = scrolls ? DROPDOWN_METRICS.tracksFade : 0;
  const box: CSSProperties & Record<`--${string}`, string> = {
    height: shown,
    '--row-inset': `${DROPDOWN_METRICS.rowInset}px`,
    '--tracks-fade': `${fade}px`,
  };

  if (!tracks) {
    if (props.failed) return <p className={styles.failed}>{t('album.menuTracksFailed')}</p>;
    if (!props.skeleton) return null;
    // 骨架屏只画露得出的那几行，不触发滚动
    const rows = visibleIn(layout, 0, shown).filter((item) => item.kind === 'track');
    return (
      <div className={styles.tracks} style={box} aria-hidden data-dropdown-skeleton>
        {rows.map((item) => (
          <div
            key={item.index}
            className={styles.track}
            style={{ ...placeOf(item, column), ...boneOrder(item.index % 8) }}
          >
            <Bone
              width={`${45 + ((item.index * 17) % 35)}%`}
              height="12px"
              style={{ gridColumn: '1 / -1' }}
            />
          </div>
        ))}
      </div>
    );
  }

  const land = (index: number, key: string) => {
    setFocus(key);
    const track = tracks[index];
    if (track) preview?.(track);
  };
  /** 右键与起拖作用的那几首：按下的在选中里时是整批，否则先只选中它 */
  const aim = (index: number) => {
    const key = order[index];
    if (key === undefined) return null;
    const picked = menuSelection(selection, order, key, index);
    setSelection(picked.selection);
    land(index, key);
    const wanted = new Set(picked.targets);
    return tracks.filter((track) => wanted.has(trackPathOf(track)));
  };
  const openMenu = (index: number, point: MenuPoint) => {
    const chosen = aim(index);
    if (chosen) onMenu(chosen, index, point, stamp);
  };
  const menuAt = (index: number) => {
    const rect = document.getElementById(optionId(index))?.getBoundingClientRect();
    openMenu(index, { x: rect?.left ?? 0, y: rect?.bottom ?? 0 });
  };
  const choose = (index: number, modifiers: Modifiers) => {
    const key = order[index];
    if (key === undefined) return;
    setSelection(activate(selection, order, key, modifiers, index));
    land(index, key);
  };
  const windowed = tracks.length > WINDOW_FROM;
  const { rowHeight } = DROPDOWN_METRICS;
  const move = (index: number, modifiers: Modifiers) => {
    const next = Math.max(0, Math.min(tracks.length - 1, index));
    choose(next, modifiers);
    const element = list.current;
    const y = layout.tracks[next]?.top;
    if (!element || y === undefined) return;
    // 只按上沿滚：几栏的行在同一个滚动区里，栏不同的行按各自的上沿露出。底边渐隐的那一截不算露出
    const bottom = element.clientHeight - fade;
    if (y < element.scrollTop) element.scrollTop = y;
    else if (y + rowHeight > element.scrollTop + bottom) element.scrollTop = y + rowHeight - bottom;
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.altKey || event.nativeEvent.isComposing) return;
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && !event.shiftKey && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelection(selectAll(order));
      if (selected < 0) setFocus(order[0] ?? null);
      return;
    }
    if (event.key === 'F10') {
      if (ctrl || !event.shiftKey || selected < 0) return;
      event.preventDefault();
      menuAt(selected);
      return;
    }
    const steps: Record<string, number> = {
      ArrowDown: selected + 1,
      ArrowUp: selected - 1,
      Home: 0,
      End: tracks.length - 1,
    };
    const step = steps[event.key];
    if (step !== undefined) {
      event.preventDefault();
      move(step, { ctrl, shift: event.shiftKey });
    } else if (event.key === 'Enter' && !ctrl && !event.shiftKey && selected >= 0) {
      event.preventDefault();
      onPlay(selected);
    }
  };
  const contextMenu = (index: number, event: MouseEvent) => {
    event.preventDefault();
    openMenu(index, { x: event.clientX, y: event.clientY });
  };
  const items = windowed
    ? visibleIn(layout, top - OVERSCAN, top + shown + WINDOW_STEP + OVERSCAN)
    : layout.items;
  const renderTrack = (item: Extract<PlacedTrackItem, { kind: 'track' }>) => {
    const { index } = item;
    const track = tracks[index];
    if (!track) return null;
    const playing = trackKeyOf(track) === playingKey;
    const ratable = showRating && ratings.canRate(track);
    const credit = trackCreditOf(track, album);
    const full = track.title || track.path;
    const work = item.movement ? full.indexOf(': ') : -1;
    const title = work > 0 ? full.slice(work + 2) : full;
    const picked = selection.selected.has(trackPathOf(track));
    return (
      <div
        key={`${track.path}|${track.subsong}`}
        id={optionId(index)}
        className={mergeClasses(styles.track, classes.row, picked && classes.selected)}
        style={placeOf(item, column)}
        role="option"
        aria-setsize={tracks.length}
        aria-posinset={index + 1}
        aria-selected={picked}
        aria-label={credit ? `${full} — ${credit}` : full}
        data-focused={index === selected || undefined}
        data-movement={item.movement || undefined}
        data-dropdown-track
        data-press-menu
        data-playing={playing || undefined}
        draggable={props.onDrag !== undefined}
        onDragStart={(event) => {
          const chosen = aim(index);
          if (chosen) props.onDrag?.(chosen, track, event);
        }}
        onClick={(event) => {
          if (event.detail < 2)
            choose(index, {
              ctrl: event.ctrlKey || event.metaKey,
              shift: event.shiftKey,
            });
        }}
        onDoubleClick={() => onPlay(index)}
        onContextMenu={(event) => contextMenu(index, event)}
      >
        <span className={styles.number}>
          <span className={styles.numberText}>
            {playing ? (
              <PlayingMark active={audible} label={t('table.nowPlaying')} />
            ) : (
              trackNumberText(track)
            )}
          </span>
          <TrackPlayKey
            className={styles.playKey}
            playing={playing ? (audible ? 'active' : 'paused') : 'none'}
            onPlay={() => onPlay(index)}
            data-dropdown-track-play
          />
        </span>
        <span className={styles.title} data-tip={credit ? `${full} — ${credit}` : full}>
          <ObjectLink to={trackLinks(track, online, groups).song?.ref ?? null} tabIndex={-1}>
            {title}
          </ObjectLink>
          {credit && <TrackArtists track={track} className={styles.credit} tabIndex={-1} />}
        </span>
        <span className={styles.end} data-ratable={ratable || undefined}>
          <span className={styles.duration}>{durationText(track.duration)}</span>
          {ratable && (
            <span className={styles.rating} data-dropdown-rating>
              <RatingCell
                value={ratings.ratingOf(track, stamp)}
                label={t('table.rating')}
                onRate={(value) => void ratings.setRating(track, value)}
              />
            </span>
          )}
        </span>
      </div>
    );
  };
  const workLength = (first: number, count: number) =>
    tracks.slice(first, first + count).reduce((sum, track) => sum + track.duration, 0);
  return (
    <div
      ref={list}
      className={styles.tracks}
      style={box}
      data-scrolls={scrolls || undefined}
      onScroll={
        windowed
          ? (event) => {
              const y = event.currentTarget.scrollTop;
              setTop(y - (y % WINDOW_STEP));
            }
          : undefined
      }
      role="listbox"
      aria-multiselectable
      tabIndex={0}
      aria-label={t('album.dropdownTracks', { album: album.name })}
      aria-activedescendant={selected >= 0 ? optionId(selected) : undefined}
      data-dropdown-tracks
      onKeyDown={keydown}
      onKeyUp={(event) => {
        // Menu 键松开时拦截合成 contextmenu，避免原生菜单叠加弹出
        if (event.key !== 'ContextMenu') return;
        event.preventDefault();
        if (selected >= 0) menuAt(selected);
      }}
    >
      <div className={styles.sheet} style={{ height: layout.height + fade }}>
        {items.map((item) => {
          if (item.kind === 'track') return renderTrack(item);
          if (item.kind === 'disc')
            return (
              <div
                key={`disc:${item.disc}`}
                className={styles.disc}
                style={placeOf(item, column)}
                aria-hidden
              >
                {t('album.dropdownDisc', { disc: item.disc })}
              </div>
            );
          return (
            <div
              key={`work:${item.first}`}
              className={styles.work}
              style={placeOf(item, column)}
              data-divided={item.divided || undefined}
              aria-hidden
            >
              <span className={styles.workName} data-tip={item.work}>
                {item.work}
              </span>
              <span className={styles.workSub}>
                {t('album.dropdownMovements', {
                  count: item.count,
                  duration: durationText(workLength(item.first, item.count)),
                })}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
