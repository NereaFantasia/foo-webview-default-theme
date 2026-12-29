import { Play20Filled } from '@fluentui/react-icons';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { TileMotion } from '../../covers/MotionCover.tsx';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import type { MusicMotion } from '../../server/musicObjects.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { Marked } from '../../track/TitleMarks.tsx';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import { useSettledHover } from '../cover-tile/useHoverAfterScroll.ts';
import { useHomeServices } from './homeContext.ts';
import type { RailShape } from './homeRail.ts';
import styles from './HomeTallCard.module.css';

/** 竖卡在横排行里的尺寸 */
export const TALL_SHAPE: RailShape = { min: 168, max: 260, per: 5 };

/** 封面铺满卡片，圆角与描边都由卡片画 */
const BARE = { '--tile-radius': '0', '--tile-rim': 'none' };
/** 单张封面铺满方形封面区，边长由横排行的 `--rail-item` 给 */
const SINGLE = { ...BARE, '--tile-size': 'var(--rail-item)' } as CSSProperties;
/** 拼图的一格：封面区的四分之一 */
const QUARTER = { ...BARE, '--tile-size': 'calc(var(--rail-item) / 2)' } as CSSProperties;

/**
 * 首页的竖卡：方形封面在上，下面是封面翻转后模糊的倒影，倒影上写推荐语、标题与说明三行。
 * 有 3:4 的海报 `poster` 时改由它铺满整卡，字写在压暗的下缘；海报取不到时退回封面加倒影。
 * 动态图叠在它所属的那张静态图上播放，倒影不动。
 * `covers` 是封面元素，按 `--tile-size` 定边长（如 `AlbumTileArt`）；有四张以上时取前四张拼成 2 × 2，否则用第一张。
 * 整卡是打开对象的按钮；`onPlay` 给出时，悬停或焦点在卡内时出现并列的播放键
 */
export function HomeTallCard({
  item,
  name,
  covers,
  poster,
  posterMotion,
  coverMotion,
  caption,
  title,
  titleMark,
  detail,
  mark,
  onOpen,
  onPlay,
  onMenu,
}: {
  /** 页面快照按它认回焦点所在的卡，同一行里唯一 */
  readonly item: string;
  /** 对象名，作打开键与播放键的无障碍名称 */
  readonly name: string;
  readonly covers: readonly ReactNode[];
  readonly poster?: string | undefined;
  /** 海报的动态图 */
  readonly posterMotion?: MusicMotion | undefined;
  /** 单张封面的动态图 */
  readonly coverMotion?: MusicMotion | undefined;
  /** 推荐语；空串时不占行，说明改占两行 */
  readonly caption: string;
  readonly title: string;
  /** 标题后的标记 */
  readonly titleMark?: ReactNode;
  readonly detail: string;
  /** 封面右下角的标识，如所在平台；悬停时让给播放键 */
  readonly mark?: ReactNode;
  onOpen(): void;
  onPlay?: () => unknown;
  onMenu(at: TablePoint): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const busy = useAtomValueRawSync(useHomeServices().busy);
  const textId = useId();
  const { hovered, hoverProps } = useSettledHover();
  const [broken, setBroken] = useState<string | null>(null);
  const art =
    covers.length >= 4 ? (
      <div className={styles.mosaic}>
        {covers.slice(0, 4).map((cover, at) => (
          <div key={at} style={QUARTER}>
            {cover}
          </div>
        ))}
      </div>
    ) : (
      <div style={SINGLE}>{covers[0]}</div>
    );
  const menu = (event: MouseEvent) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    onMenu({ x: event.clientX || rect.left, y: event.clientY || rect.bottom });
  };
  return (
    <div
      className={styles.card}
      data-home-item={item}
      data-hovered={hovered || undefined}
      {...hoverProps}
      onContextMenu={menu}
    >
      <button
        type="button"
        className={styles.open}
        data-press="parent"
        data-press-menu
        aria-label={name}
        aria-describedby={textId}
        onClick={onOpen}
      />
      <div className={styles.face}>
        {poster && poster !== broken ? (
          <>
            <FadeImage
              className={styles.poster}
              src={onlineCoverUrl(poster, TALL_SHAPE.max * (globalThis.devicePixelRatio || 1))}
              alt=""
              draggable={false}
              onError={() => setBroken(poster)}
              data-home-poster
            />
            {posterMotion && <TileMotion motion={posterMotion} />}
          </>
        ) : (
          <>
            <div className={styles.mirror} aria-hidden>
              <div>{art}</div>
              <div className={styles.flipped}>{art}</div>
            </div>
            <div className={styles.soft} aria-hidden>
              {art}
            </div>
            <div className={styles.art} aria-hidden>
              {art}
              {coverMotion && <TileMotion motion={coverMotion} />}
            </div>
          </>
        )}
        <div className={styles.shade} aria-hidden />
      </div>
      <div className={styles.chin}>
        <div className={styles.text}>
          <div id={textId} className={styles.lines}>
            {caption && <span className={styles.caption}>{caption}</span>}
            <Marked mark={titleMark}>
              <span className={styles.title}>{title}</span>
            </Marked>
            {/* 没有说明时留一个空行，三行字在各卡里的位置一致 */}
            <span className={styles.detail} data-lines={caption ? undefined : 2}>
              {detail || ' '}
            </span>
          </div>
          {mark && <span className={styles.mark}>{mark}</span>}
          {onPlay && (
            <Tooltip content={t('home.playItem', { name })} relationship="label">
              <PrimaryPlayButton
                className={styles.play}
                shape="circular"
                icon={<Play20Filled />}
                disabled={busy}
                onClick={onPlay}
              />
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  );
}
