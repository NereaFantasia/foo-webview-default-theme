import { MoreHorizontal16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import type { ObjectRef } from '../../nav/objectRef.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { PlayingState } from '../../table/TrackTableRow.tsx';
import { PlayingMark } from '../../track/PlayingMark.tsx';
import { TrackPlayKey } from '../../track/TrackPlayKey.tsx';
import styles from './DetailTrackLine.module.css';

/** 行高，CSS 像素；写不写艺人都是这么高 */
export const DETAIL_TRACK_HEIGHT = 48;
/** 带封面的行高，CSS 像素 */
export const DETAIL_TRACK_HEIGHT_COVER = 56;
/** 行里封面的边长，CSS 像素 */
export const DETAIL_TRACK_COVER = 40;

export interface DetailTrackLineProps {
  readonly number: string;
  /** 平台标的热门曲目：序号左边加一枚圆点 */
  readonly popular?: boolean | undefined;
  /** 边长为 `DETAIL_TRACK_COVER` 的封面；专辑页的各首封面相同，不给 */
  readonly cover?: ReactNode;
  readonly title: string;
  /** 点曲名去的地方；不给时曲名不可点 */
  readonly to?: ObjectRef | null | undefined;
  /** 曲名后面的标记 */
  readonly marks?: ReactNode;
  /** 标记后面的译名，见 `TrackSubtitle` */
  readonly subtitle?: ReactNode;
  /** 曲名下面的艺人署名，与页头写着的相同时不给 */
  readonly credit?: ReactNode;
  /** 专辑名那一列，内容区窄时收起；整张列表都没有专辑时不给 */
  readonly album?: ReactNode;
  /** 音质或评分，内容区窄时收起 */
  readonly extra?: ReactNode;
  /** 收藏键；没有收藏的列表不给，也就不留它的位置 */
  readonly favorite?: ReactNode;
  readonly duration: string;
  readonly playing: PlayingState;
  /** 在线曲目的 `onlineKey`，见 `TrackPlayKey` */
  readonly opens?: string;
  /** 这一行选中了，或键盘停在这一行：⋯ 常显 */
  readonly active: boolean;
  /** 放不了的曲目：文字变淡，不出播放键 */
  readonly dimmed?: boolean;
  /** 变淡的曲目在别的平台上有：字清楚一档，仍出播放键 */
  readonly reachable?: boolean;
  /** 没收进资料库的曲目：曲名用次要色，仍可播放 */
  readonly muted?: boolean;
  onPlay(): void;
  onMenu(at: TablePoint): void;
}

/**
 * 专辑页与在线歌单页一行曲目的内容，占满所在的行。只有曲名与专辑名伸缩，其余各格宽度固定，悬停时出现的
 * 键一直留着位置。行的底色、选中、键盘与右键由所在的列表管
 */
export function DetailTrackLine(props: DetailTrackLineProps) {
  const { playing, dimmed = false, reachable = false } = props;
  const t = useAtomValueRawSync(translateAtom);
  return (
    <div
      className={styles.line}
      data-detail-track-line
      data-active={props.active || undefined}
      data-playing={playing === 'none' ? undefined : playing}
      data-dimmed={dimmed || undefined}
      data-reachable={reachable || undefined}
      data-muted={props.muted || undefined}
    >
      <span className={styles.lead}>
        {props.popular && (
          <span
            className={styles.popular}
            role="img"
            aria-label={t('song.popular')}
            data-tip={t('song.popular')}
          />
        )}
        <span className={styles.number}>
          {playing === 'none' ? (
            props.number
          ) : (
            <PlayingMark active={playing === 'active'} label={t('table.nowPlaying')} />
          )}
        </span>
        {(!dimmed || reachable) && (
          <TrackPlayKey
            className={styles.playKey}
            playing={playing}
            opens={props.opens}
            onPlay={props.onPlay}
          />
        )}
      </span>
      {props.cover}
      <span className={styles.name}>
        <span className={styles.heading}>
          <span className={styles.title} data-tip={props.title} data-detail-track-title>
            {props.to ? (
              <ObjectLink to={props.to} tabIndex={-1}>
                {props.title}
              </ObjectLink>
            ) : (
              props.title
            )}
          </span>
          {props.marks}
          {props.subtitle}
        </span>
        {props.credit && <span className={styles.credit}>{props.credit}</span>}
      </span>
      {props.album !== undefined && <span className={styles.album}>{props.album}</span>}
      {props.extra && <span className={styles.extra}>{props.extra}</span>}
      {props.favorite && <span className={styles.favorite}>{props.favorite}</span>}
      <span className={styles.duration}>{props.duration}</span>
      <button
        type="button"
        tabIndex={-1}
        className={styles.more}
        aria-label={t('common.more')}
        data-tip={t('common.more')}
        data-track-more
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.preventDefault()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          const box = event.currentTarget.getBoundingClientRect();
          props.onMenu({ x: box.left, y: box.bottom });
        }}
      >
        <MoreHorizontal16Regular />
      </button>
    </div>
  );
}
