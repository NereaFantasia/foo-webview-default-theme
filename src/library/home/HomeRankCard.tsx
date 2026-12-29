import { Pause16Filled, Play16Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { MouseEvent, ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { KeySpinner } from '../../kit/KeySpinner.tsx';
import { onlineOpeningAtom } from '../../playback/onlineLaunch.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { SettledHover } from '../cover-tile/SettledHover.tsx';
import type { RailShape } from './homeRail.ts';
import { Marked } from '../../track/TitleMarks.tsx';
import styles from './HomeRankCard.module.css';

/** 榜单卡在横排行里的尺寸 */
export const RANK_CARD_SHAPE: RailShape = { min: 280, max: 360, per: 3 };

export interface RankEntry {
  readonly key: string;
  readonly title: string;
  /** 条目名后的标记 */
  readonly titleMark?: ReactNode;
  readonly detail: string;
  /** 封面，按给的边长（像素）画 */
  art(size: number): ReactNode;
  readonly play: () => void;
  /** 正在播放这一条时点它改为暂停或继续，曲名用强调色 */
  readonly playing?: 'none' | 'paused' | 'active';
  /** 在线曲目的 `onlineKey`，等它打开时播放图标换成转圈 */
  readonly opens?: string;
  readonly menu?: (at: TablePoint) => void;
  /** 右端：第一名的写在封面那一行末尾，其余几名的写在行尾 */
  readonly aside: ReactNode;
  /** 第一名右端的小字，如「第 1」「上榜 7 天」 */
  readonly caption?: string;
}

/**
 * 一张榜：榜名与右边的小字、规模，第一名放大，其下两名各一行。最常播放与在线榜单共用这副骨架，
 * 第一名右端、中间一段与每行的行尾由调用方给。点榜名或卡片空白处进这张榜的页面，点条目直接播放、暂停或继续
 */
export function HomeRankCard({
  id,
  name,
  titleMark,
  note,
  meta,
  label,
  round = false,
  disabled = false,
  entries,
  middle,
  mark,
  onOpen,
  onMenu,
}: {
  /** 页面快照按它认回焦点所在的卡，同一行里唯一 */
  readonly id: string;
  readonly name: string;
  /** 榜名后的标记 */
  readonly titleMark?: ReactNode;
  /** 榜名右边的小字，如「本机」「每周三更新」 */
  readonly note: ReactNode;
  readonly meta: string;
  /** 卡片的无障碍名称；缺省是榜名 */
  readonly label?: string;
  /** 条目是艺人，封面画成圆形 */
  readonly round?: boolean;
  /** 正在执行别的播放命令，条目暂不可点 */
  readonly disabled?: boolean;
  /** 按名次排，第一名在前；第一名以下只出两名 */
  readonly entries: readonly RankEntry[];
  /** 第一名与其余几名之间的一段 */
  readonly middle?: ReactNode;
  /** 榜名前的标识，如所在平台 */
  readonly mark?: ReactNode;
  onOpen(): void;
  /** 在卡片空白处右键；不给时不拦浏览器自己的菜单 */
  readonly onMenu?: (at: TablePoint) => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const playback = useService(playbackKey);
  const opening = useAtomValueRawSync(onlineOpeningAtom);
  const isOpening = (entry: RankEntry) => opening !== null && entry.opens === opening;
  const [first, ...rest] = entries;
  if (!first) return null;
  const contextMenu = (menu: ((at: TablePoint) => void) | undefined) => (event: MouseEvent) => {
    if (!menu) return;
    event.preventDefault();
    event.stopPropagation();
    menu({ x: event.clientX, y: event.clientY });
  };
  const current = (entry: RankEntry) => (entry.playing ?? 'none') !== 'none';
  const playLabel = (entry: RankEntry) => {
    if (!current(entry)) return t('home.playItem', { name: entry.title });
    return t(entry.playing === 'active' ? 'album.tilePause' : 'album.tileResume');
  };
  const activate = (entry: RankEntry) => {
    if (current(entry)) void playback.playOrPause();
    else entry.play();
  };
  const playIcon = (entry: RankEntry) =>
    isOpening(entry) ? (
      <KeySpinner />
    ) : entry.playing === 'active' ? (
      <Pause16Filled />
    ) : (
      <Play16Filled />
    );
  return (
    <article
      className={styles.card}
      data-home-item={id}
      data-round={round || undefined}
      aria-label={label ?? name}
      onClick={(event) => {
        if (event.target instanceof Element && !event.target.closest('button, a')) onOpen();
      }}
      onContextMenu={contextMenu(onMenu)}
    >
      <span className={styles.glow} aria-hidden>
        {first.art(56)}
      </span>
      <header className={styles.top}>
        {mark}
        <button type="button" className={styles.name} data-press="off" onClick={onOpen}>
          {name}
        </button>
        {titleMark}
        <span className={styles.note}>{note}</span>
      </header>
      <span className={styles.meta}>{meta}</span>
      <SettledHover className={styles.lead} onContextMenu={contextMenu(first.menu)}>
        <button
          type="button"
          className={styles.cover}
          data-press-menu
          disabled={disabled}
          aria-label={playLabel(first)}
          onClick={() => activate(first)}
        >
          {first.art(56)}
          <span className={styles.play} data-opening={isOpening(first) || undefined} aria-hidden>
            {playIcon(first)}
          </span>
        </button>
        <span className={styles.text}>
          <span
            className={styles.leadTitle}
            data-playing={current(first) || undefined}
            data-tip={first.title}
          >
            {first.title}
          </span>
          <span className={styles.detail}>{first.detail}</span>
        </span>
        <span className={styles.stat}>
          {first.aside}
          {first.caption && <span className={styles.caption}>{first.caption}</span>}
        </span>
      </SettledHover>
      {middle}
      <div className={styles.rest}>
        {rest.slice(0, 2).map((entry, index) => (
          <button
            key={entry.key}
            type="button"
            className={styles.entry}
            data-press-menu
            disabled={disabled}
            aria-label={playLabel(entry)}
            onClick={() => activate(entry)}
            onContextMenu={contextMenu(entry.menu)}
          >
            <span className={styles.rank}>{index + 2}</span>
            <span className={styles.thumb}>
              {entry.art(32)}
              <span
                className={styles.play}
                data-opening={isOpening(entry) || undefined}
                aria-hidden
              >
                {playIcon(entry)}
              </span>
            </span>
            <span className={styles.text}>
              <Marked mark={entry.titleMark}>
                <span className={styles.entryTitle} data-playing={current(entry) || undefined}>
                  {entry.title}
                </span>
              </Marked>
              <span className={styles.detail}>{entry.detail}</span>
            </span>
            {entry.aside}
          </button>
        ))}
      </div>
    </article>
  );
}
