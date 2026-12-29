import { mergeClasses, TableCell, TableRow } from '@fluentui/react-components';
import { Bone } from '../kit/Bone.tsx';
import { Tooltip } from '../kit/Tooltip.tsx';
import { ReOrderDotsVertical16Regular } from '@fluentui/react-icons';
import { memo, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import type { Translate } from '../i18n/translate.ts';
import { onlineKeyAt } from '../playback/onlineTracks.ts';
import type { TableServices } from './tableContext.ts';
import { CoverPlay } from '../track/CoverPlayKey.tsx';
import { TrackAlbum, TrackArtists, TrackTitle } from '../track/TrackCredits.tsx';
import { TrackPlayKey } from '../track/TrackPlayKey.tsx';
import type { TrackFieldValues } from '../track/trackFields.ts';
import {
  bitDepthText,
  bitrateText,
  dayText,
  discText,
  durationText,
  fileNameText,
  folderNameText,
  yearText,
} from './cellText.ts';
import { columnDef, type ColumnId } from './columns/columns.ts';
import { RatingCell } from './RatingCell.tsx';
import type { TableArtwork, TablePoint, TableRowItem, TableTrack } from './tableItems.ts';
import textStyles from './TrackTableRow.module.css';
import type { RowReorder } from './useRowReorder.ts';
import { useTrackTableStyles } from './useTrackTableStyles.ts';

/** 这一行与正在播放的关系：不是它、是它但暂停着、是它且正在出声 */
export type PlayingState = 'none' | 'paused' | 'active';

/** 不分列的表交给调用方画行内容时的状态与动作，起播、菜单与评分同分列的行 */
export interface TrackRowState {
  /** 序号格的字，见 `numberText` */
  readonly number: string;
  readonly playing: PlayingState;
  /** 选中了，或焦点停在这一行 */
  readonly active: boolean;
  readonly rating: number;
  readonly ratable: boolean;
  play(): void;
  menu(point: TablePoint): void;
  rate(value: number): void;
}

/** 画一行曲目的内容。必须是稳定的函数：行按属性判断是否跳过重新渲染 */
export type RenderTrack = (track: TableTrack, state: TrackRowState) => ReactNode;

/** 行的事件，由表格给一份不变的；下标是显示位 */
export interface RowHandlers {
  click(index: number, event: MouseEvent): void;
  play(index: number): void;
  menu(index: number, point: TablePoint): void;
  drag(index: number, event: DragEvent<HTMLElement>): void;
  rate(track: TableTrack, value: number): void;
}

export interface TrackTableRowProps {
  readonly id: string;
  readonly index: number;
  /** 读屏的行号与层级，见 `ariaRowsOf` */
  readonly rowIndex: number;
  readonly level: number;
  readonly item: TableRowItem;
  /** 在行带里的纵坐标，CSS 像素 */
  readonly top: number;
  readonly cells: readonly ColumnId[];
  /** 第一格在列头里是第几列，从 1 数：有封面列时它占了列头的第 1 列，行里的格子从第 2 列起 */
  readonly firstColumn: number;
  readonly selected: boolean;
  readonly focused: boolean;
  /** 能用鼠标拖起；曲目还没取到时不能 */
  readonly draggable?: boolean;
  readonly playing: PlayingState;
  readonly PlayingMark: TableServices['PlayingMark'];
  readonly rating: number;
  readonly ratable: boolean;
  /** 按标签现算的列（作曲、注释等）的值；还没取到时缺 */
  readonly fields?: TrackFieldValues | undefined;
  /** 序号格的写法：只写曲号，或「碟.曲」 */
  readonly numberText: (track: TableTrack) => string;
  readonly artwork: TableArtwork | undefined;
  /** 缩略图边长，CSS 像素 */
  readonly artSize: number;
  readonly handlers: RowHandlers;
  /** 不传则没有手柄 */
  readonly reorder?: RowReorder | undefined;
  /** 给了时整行一格、由它画内容，`cells` 不用；正在播放的样子也由它画 */
  readonly render?: RenderTrack | undefined;
  readonly t: Translate;
}

/**
 * 曲名、艺人、专辑格里的名字可点。不进 Tab 次序：键盘走行，跳转用菜单里的「转到」；带修饰键的单击照常交给行
 * 去改选中
 */
function content(id: ColumnId, track: TableTrack, props: TrackTableRowProps): ReactNode {
  const { playing, t, PlayingMark } = props;
  const text = (value: string, extra?: string) => (
    <span className={extra ? `${textStyles.text} ${extra}` : textStyles.text} data-tip={value}>
      {value}
    </span>
  );
  switch (id) {
    case 'cover':
      return null;
    case 'art': {
      const art = props.artwork?.(track, props.artSize);
      return art ? (
        <CoverPlay
          playing={playing}
          opens={onlineKeyAt(track.path)}
          onPlay={() => props.handlers.play(props.index)}
        >
          {art}
        </CoverPlay>
      ) : null;
    }
    case 'status':
      // 序号列不在时，正在播放的记号挪到这一格
      if (playing !== 'none' && !props.cells.includes('number')) {
        return <PlayingMark active={playing === 'active'} label={t('table.nowPlaying')} />;
      }
      return null;
    case 'number':
      return playing === 'none' ? (
        props.numberText(track)
      ) : (
        <PlayingMark active={playing === 'active'} label={t('table.nowPlaying')} />
      );
    case 'title':
      return (
        <TrackTitle
          track={track}
          className={`${textStyles.text} ${textStyles.title}`}
          tabIndex={-1}
        />
      );
    case 'artist':
      return (
        <TrackArtists
          track={track}
          className={`${textStyles.text} ${textStyles.secondary}`}
          tabIndex={-1}
        />
      );
    case 'album':
      return (
        <TrackAlbum
          track={track}
          className={`${textStyles.text} ${textStyles.secondary}`}
          tabIndex={-1}
        />
      );
    case 'rating':
      return props.ratable ? (
        <RatingCell
          value={props.rating}
          label={t('table.rating')}
          onRate={(value) => props.handlers.rate(track, value)}
        />
      ) : null;
    case 'duration':
      return durationText(track.duration);
    case 'albumArtist':
      return text(track.albumArtist ?? '', textStyles.secondary);
    case 'year':
      return yearText(track.date);
    case 'genre':
      return text(track.genre ?? '', textStyles.secondary);
    case 'added':
      return dayText(track.added);
    case 'playCount':
      return track.playCount === undefined ? '' : String(track.playCount);
    case 'lastPlayed':
      return dayText(track.lastPlayed);
    case 'codec':
      return text(track.codec ?? '', textStyles.secondary);
    case 'bitrate':
      return bitrateText(track.bitrate);
    case 'sampleRate':
      return track.sampleRate && track.sampleRate > 0
        ? `${track.sampleRate.toLocaleString()} Hz`
        : '';
    case 'channels':
      return track.channels && track.channels > 0 ? String(track.channels) : '';
    case 'fileSize':
      return track.fileSize !== undefined && track.fileSize >= 0
        ? `${(track.fileSize / 1024 / 1024).toFixed(1)} MiB`
        : '';
    case 'path':
      return text(track.absolutePath || track.path, textStyles.secondary);
    case 'disc':
      return discText(track);
    case 'fileName':
      return text(fileNameText(track.absolutePath || track.path), textStyles.secondary);
    case 'folder':
      return text(folderNameText(track.absolutePath || track.path), textStyles.secondary);
    case 'composer':
    case 'performer':
    case 'comment':
    case 'tagType':
      return text(props.fields?.[id] ?? '', textStyles.secondary);
    case 'bitDepth':
      return bitDepthText(props.fields?.bitDepth);
    case 'lastModified':
    case 'firstPlayed':
      return dayText(props.fields?.[id]);
  }
}

const stop = (event: MouseEvent) => event.stopPropagation();

/**
 * 序号格或状态格的内容与拖动手柄：悬停这一行时内容换成手柄。在手柄上单击不改变选中，双击不开始播放；
 * 置灰的手柄留在原位，但不能拖动
 */
function ReorderSlot(props: {
  readonly reorder: RowReorder;
  readonly index: number;
  readonly children: ReactNode;
}) {
  const { reorder, index } = props;
  return (
    <span className={textStyles.slot} data-slot={reorder.column}>
      <span className={textStyles.value}>{props.children}</span>
      <Tooltip content={reorder.label} relationship="description">
        <span
          className={textStyles.handle}
          data-disabled={!reorder.enabled || undefined}
          data-table-handle
          onPointerDown={(event) => reorder.down(event, index)}
          onClick={stop}
          onDoubleClick={stop}
        >
          <ReOrderDotsVertical16Regular />
        </span>
      </Tooltip>
    </span>
  );
}

/**
 * 表格里的一行曲目：Fluent 的 `TableRow` 与 `TableCell`，各格按列模型给的列排进行的栅格。还没取到曲目时
 * 画骨架。正在播放的那一行在序号格画记号、文字取品牌色；选中使用底色与侧边指示器，不与播放记号混在一起
 */
export const TrackTableRow = memo(function TrackTableRow(props: TrackTableRowProps) {
  const styles = useTrackTableStyles();
  const { id, index, item, top, cells, selected, focused, playing, handlers } = props;
  const track = item.track;
  // 缩略图列藏着时播放键放进序号格或状态格；拖动手柄占着的那一格不放
  const keyColumn = cells.includes('art')
    ? undefined
    : (['number', 'status'] as const).find(
        (column) => cells.includes(column) && column !== props.reorder?.column,
      );
  return (
    <TableRow
      id={id}
      data-table-item-key={item.key}
      data-play-row
      data-press-menu
      className={mergeClasses(
        styles.row,
        selected && styles.selected,
        playing !== 'none' && !props.render && styles.playing,
      )}
      style={{ transform: `translateY(${top}px)` }}
      aria-rowindex={props.rowIndex}
      aria-level={props.level}
      aria-selected={selected}
      aria-busy={track === undefined || undefined}
      data-row-focus={focused || undefined}
      draggable={(props.draggable && track !== undefined) || undefined}
      onDragStart={(event) => handlers.drag(index, event)}
      onClick={(event) => handlers.click(index, event)}
      onDoubleClick={() => handlers.play(index)}
      onContextMenu={(event) => {
        event.preventDefault();
        handlers.menu(index, { x: event.clientX, y: event.clientY });
      }}
    >
      {props.render && (
        <TableCell role="gridcell" className={mergeClasses(styles.cell, styles.wholeCell)}>
          {track ? (
            props.render(track, {
              number: props.numberText(track),
              playing,
              active: selected || focused,
              rating: props.rating,
              ratable: props.ratable,
              play: () => handlers.play(index),
              menu: (point) => handlers.menu(index, point),
              rate: (value) => handlers.rate(track, value),
            })
          ) : (
            <Bone flat still width="70%" height="12px" />
          )}
        </TableCell>
      )}
      {cells.map((column, at) => (
        <TableCell
          key={column}
          role="gridcell"
          aria-colindex={props.firstColumn + at}
          data-column-id={column}
          className={mergeClasses(styles.cell, columnDef(column).numeric && styles.numeric)}
        >
          {track ? (
            props.reorder && column === props.reorder.column ? (
              <ReorderSlot reorder={props.reorder} index={index}>
                {content(column, track, props)}
              </ReorderSlot>
            ) : column === keyColumn ? (
              <span className={textStyles.slot} data-slot={column}>
                <span className={textStyles.value}>{content(column, track, props)}</span>
                <TrackPlayKey
                  className={textStyles.playKey}
                  playing={playing}
                  opens={onlineKeyAt(track.path)}
                  onPlay={() => handlers.play(index)}
                  stopClick
                />
              </span>
            ) : (
              content(column, track, props)
            )
          ) : (
            <Bone flat still width="70%" height="12px" />
          )}
        </TableCell>
      ))}
    </TableRow>
  );
});
