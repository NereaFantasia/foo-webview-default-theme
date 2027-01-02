import { Button, makeStyles, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { MoreHorizontal20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, useState, type ReactNode } from 'react';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { TruncatedText } from '../../kit/TruncatedText.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { PlayerBarSize } from '../../theme/playerBarStyle.ts';
import { roleVar } from '../../theme/roles.ts';
import { usePlayerTint } from '../../theme/usePlayerTint.ts';
import { FormatBadge } from '../../track/FormatBadge.tsx';
import { NowPlayingRating } from '../../track/NowPlayingRating.tsx';
import { TrackByline } from '../../track/TrackByline.tsx';
import {
  handOffPlayerFocus,
  MORE_SURFACE_ATTRIBUTES,
  PLAYER_KEY_ATTR,
  PLAYER_MENU_SCOPE,
  QUALITY_FOCUS,
} from '../controls/playerFocus.ts';
import { currentTrackAtom, playbackAtom } from '../playback.ts';
import { clockText, endClockText } from '../seekDraft.ts';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import styles from './NowPlayingDisplay.module.css';
import { NowPlayingFavorite } from './NowPlayingFavorite.tsx';
import { NowPlayingMenu } from './NowPlayingMenu.tsx';
import { NowPlayingTitle } from './NowPlayingTitle.tsx';
import { displayTitle, nowPlayingAtom } from './nowPlaying.ts';
import { QualityButton } from './QualityButton.tsx';
import { useNowPlayingMenu } from './useNowPlayingMenu.ts';
import { TransitionLabel } from '../song-transition/TransitionLabel.tsx';
import { useTextSwap } from './useTextSwap.ts';

const useStyles = makeStyles({
  more: {
    minWidth: '28px',
    width: '28px',
    height: '36px',
    padding: '0',
    color: roleVar('text-secondary'),
  },
});

/** 进度线悬停态的进出：`on` 进来，`off` 收回；从没进过时不给。`on` 时封面以外的内容淡下去并模糊 */
export type ScrubState = 'on' | 'off';

export interface NowPlayingDisplayProps {
  /** 档位：大 640 × 56、中 540 × 52、小 420 × 44；大档第二行右端常驻已播与总长，小档不放星级与 MV 标记 */
  readonly size?: PlayerBarSize;
  /** 宽度由外面的列定，不取档位的固定宽度 */
  readonly fill?: boolean;
  /** 嵌在胶囊这类自带底的栏里：圆角取控件档，去掉阴影，底色改成淡的 */
  readonly nested?: boolean;
  /** 取主题色：底、文字、描边与上下沿光晕跟着封面的色相走（胶囊里的由胶囊根给） */
  readonly tinted?: boolean;
  /** 左端的封面，与显示屏齐高；不给时文字从左缘排起 */
  readonly cover?: ReactNode;
  /** 垫在文字下面的一层 */
  readonly underlay?: ReactNode;
  /**
   * 贴底的进度线，参数用来报回划动寻轨态。不给时旁边另有独立的进度条，中档只高到容下曲名与署名两行
   */
  readonly seek?: (onScrubChange: (state: ScrubState) => void) => ReactNode;
  /** 给出时曲名可点，点了调用它 */
  readonly onTitleClick?: () => void;
  /** 单击曲名去它的单曲页；给了它时 `onTitleClick` 不生效 */
  readonly linkTitle?: boolean;
}

/** 大档第二行右端的已播与总长（或剩余时间）；不知道总长（直播流）时不写 */
function LcdElapsed() {
  const { position, duration } = useAtomValueRawSync(playbackAtom);
  const { remaining } = useAtomValueRawSync(playerBarDisplayAtom);
  if (!(duration > 0)) return null;
  return (
    <span className={styles.elapsed} aria-hidden="true">
      {clockText(position)} / {endClockText(position, duration, remaining)}
    </span>
  );
}

/**
 * 正在播放的显示屏：第一行曲名与右上角的格式标记（在线曲目是音质键），第二行艺人与专辑（`TrackByline`）与右端星级
 * （在线曲目没有星级，换成收藏键），右端「⋯」与右键打开正在播放菜单。
 * 停止时曲名写「未在播放」；曲名超出时截断右缘并定时滚动，署名超出时省略号截断，星级与格式标记不让位。
 * 换曲时文字执行退出与进入过渡（`useTextSwap`），寻轨态下直接替换
 */
export function NowPlayingDisplay({
  size = 'medium',
  fill = false,
  nested = false,
  tinted = false,
  cover,
  underlay,
  seek,
  onTitleClick,
  linkTitle = false,
}: NowPlayingDisplayProps) {
  const t = useAtomValueRawSync(translateAtom);
  const slim = !seek && size === 'medium';
  const live = useAtomValueRawSync(currentTrackAtom);
  const { format: liveFormat } = useAtomValueRawSync(nowPlayingAtom);
  const classes = useStyles();
  const viewControls = useViewControlStyles();
  const tint = usePlayerTint();
  const display = useAtomValueRawSync(playerBarDisplayAtom);
  const [scrub, setScrub] = useState<ScrubState | undefined>(undefined);
  const titleRow = useRef<HTMLDivElement>(null);
  const subRow = useRef<HTMLDivElement>(null);
  // 格式标记与曲名同一行，退场期间也照上一首的写
  const { track, format } = useTextSwap(
    { track: live, format: liveFormat },
    [titleRow, subRow],
    scrub !== 'on',
  );
  const menu = useNowPlayingMenu(track, PLAYER_MENU_SCOPE);
  return (
    <div
      ref={handOffPlayerFocus}
      className={styles.root}
      role="group"
      aria-label={t('player.nowPlaying')}
      data-now-playing
      data-size={size}
      data-fill={fill || undefined}
      data-nested={nested || undefined}
      data-slim={slim || undefined}
      data-cover={cover ? true : undefined}
      data-rating-host
      data-scrub={scrub}
      style={tinted ? tint : undefined}
      {...menu.trigger}
    >
      {cover}
      {underlay}
      <div className={styles.main}>
        <div ref={titleRow} className={`${styles.titleRow} ${styles.soft}`}>
          {linkTitle ? (
            <NowPlayingTitle className={styles.title ?? ''} track={track} mv={size !== 'small'} />
          ) : (
            <TruncatedText
              scroll={display.marquee}
              className={styles.title}
              data-idle={!track || undefined}
              data-clickable={onTitleClick ? true : undefined}
              text={track ? displayTitle(track) : t('player.idle')}
              onClick={onTitleClick}
            />
          )}
          {track && trackOrigin(track.path) === 'online' ? (
            <QualityButton track={track} {...QUALITY_FOCUS} />
          ) : (
            track && <FormatBadge track={track} reading={format} size="small" />
          )}
        </div>
        <div ref={subRow} className={`${styles.subRow} ${styles.soft}`}>
          <TrackByline pointerOnly className={styles.byline} track={track} />
          {size !== 'small' && display.rating && <NowPlayingRating size="compact" track={track} />}
          <NowPlayingFavorite path={track?.path} />
          {size !== 'small' && <TransitionLabel />}
          {size === 'large' && <LcdElapsed />}
        </div>
      </div>
      {seek?.(setScrub)}
      <span className={`${styles.more} ${styles.soft}`}>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            appearance="subtle"
            className={mergeClasses(classes.more, viewControls.icon)}
            icon={<MoreHorizontal20Regular />}
            {...menu.more}
            {...{ [PLAYER_KEY_ATTR]: 'more' }}
          />
        </Tooltip>
      </span>
      <NowPlayingMenu
        at={menu.at}
        surfaceAttributes={MORE_SURFACE_ATTRIBUTES}
        onClose={menu.close}
      />
    </div>
  );
}
