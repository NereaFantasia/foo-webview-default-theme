import { Button } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { MoreHorizontal20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { DragEvent, ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { TitleMarks } from '../../track/TitleMarks.tsx';
import { PlayingMark } from '../../track/PlayingMark.tsx';
import { useTrackPlayKey, type TrackPlayKeyProps } from '../../track/TrackPlayKey.tsx';
import { RAIL_GAP, railLayout, type RailShape } from './homeRail.ts';
import { HomeRail } from './HomeRail.tsx';
import styles from './HomeTrackRow.module.css';

const COLUMN_SHAPE: RailShape = { min: 280, max: 380, per: 3 };
const COLUMN_ROWS = 4;

export function trackColumns(rowWidth: number): number {
  return railLayout(rowWidth, Infinity, COLUMN_SHAPE, RAIL_GAP).count;
}

/**
 * 曲目排成几列的横排行，列是翻页的单位。多于一屏时每列四行；一屏放得下时按放得下的列数均分，
 * 每列最多四行，列宽撑满整行，免得右边空出一截
 */
export function HomeTrackRail<T>({
  id,
  label,
  rowWidth,
  items,
  keyOf,
  render,
}: {
  readonly id: string;
  readonly label: string;
  readonly rowWidth: number;
  readonly items: readonly T[];
  keyOf(item: T): string;
  /** 第 `index` 首（在 `items` 里的位置）的一行 */
  render(item: T, index: number): ReactNode;
}) {
  const fit = trackColumns(rowWidth);
  const fits = items.length <= fit * COLUMN_ROWS;
  const rows = fits ? Math.max(1, Math.ceil(items.length / fit)) : COLUMN_ROWS;
  const columns: { readonly start: number; readonly items: readonly T[] }[] = [];
  for (let start = 0; start < items.length; start += rows)
    columns.push({ start, items: items.slice(start, start + rows) });
  return (
    <HomeRail
      id={id}
      label={label}
      rowWidth={rowWidth}
      shape={fits ? { ...COLUMN_SHAPE, max: Infinity, per: fit } : COLUMN_SHAPE}
      items={columns}
      keyOf={(column) => (column.items[0] === undefined ? '' : keyOf(column.items[0]))}
      render={(column) => column.items.map((item, at) => render(item, column.start + at))}
    />
  );
}

/**
 * 首页曲目列里的一行：点封面播放这一首，点标题进它的单曲页，副标题是艺人与一段短字。重听遗珠与新歌速递共用，
 * 封面、艺人的画法与各个动作由调用方给
 */
export function HomeTrackRow({
  id,
  title,
  art,
  artists,
  note,
  mark,
  disabled = false,
  badge,
  playing = 'none',
  onPlay,
  onOpen,
  onMenu,
  onDragStart,
}: {
  /** 页面快照按它认回焦点所在的条目，同一行里唯一 */
  readonly id: string;
  readonly title: string;
  /** 40 见方的封面 */
  readonly art: ReactNode;
  /** 艺人署名，套上给的类名才能在过长时省略 */
  readonly artists: (className: string) => ReactNode;
  /** 艺人后面的短字，如「去年听过」 */
  readonly note?: string;
  /** 艺人前面的标识，如所在平台 */
  readonly mark?: ReactNode;
  /** 正在执行别的播放命令，封面暂不可点 */
  readonly disabled?: boolean;
  /** 跟在曲名后面的小键，曲名再长也不被挤掉 */
  readonly badge?: ReactNode;
  /** 正在播放这一首时封面改为暂停或继续 */
  readonly playing?: TrackPlayKeyProps['playing'];
  onPlay(): void;
  /** 点标题的去处；没有时标题不可点 */
  readonly onOpen: (() => void) | undefined;
  onMenu(at: TablePoint): void;
  /** 给了才能拖起这一行 */
  onDragStart?(event: DragEvent<HTMLElement>): void;
}) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const key = useTrackPlayKey(playing, onPlay);
  return (
    <div
      className={styles.root}
      data-home-track={id}
      data-press-menu
      data-home-item={id}
      data-playing={playing !== 'none' || undefined}
      draggable={onDragStart !== undefined}
      onDragStart={onDragStart}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <button
        type="button"
        className={styles.art}
        disabled={disabled}
        aria-label={playing === 'none' ? t('home.playItem', { name: title }) : key.label}
        onClick={(event) => key.run(event.detail)}
      >
        {art}
        <span className={styles.play} aria-hidden>
          {key.icon}
        </span>
      </button>
      <div className={styles.text}>
        <span className={styles.heading}>
          <button
            type="button"
            className={styles.title}
            data-press="off"
            disabled={!onOpen}
            data-tip={title}
            onClick={onOpen}
          >
            {title}
          </button>
          <TitleMarks>
            {badge}
            {playing !== 'none' && (
              <PlayingMark active={playing === 'active'} label={t('table.nowPlaying')} />
            )}
          </TitleMarks>
        </span>
        <span className={styles.detail}>
          {mark && <span className={styles.mark}>{mark}</span>}
          {artists(styles.artists)}
          {note && <span className={styles.when}>{note}</span>}
        </span>
      </div>
      <span className={styles.more}>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            className={viewControls.icon}
            appearance="subtle"
            icon={<MoreHorizontal20Regular />}
            aria-label={t('common.more')}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              onMenu({ x: rect.left, y: rect.bottom });
            }}
          />
        </Tooltip>
      </span>
    </div>
  );
}
