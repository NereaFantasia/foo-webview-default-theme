import { mergeClasses, Button, makeStyles } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { MoreHorizontal20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useRef, useState } from 'react';
import { VideoEntryContext } from '../../nav/videoEntry.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { sidebarViewAtom } from '../../nav/sidebar/sidebarView.ts';
import { roleVar } from '../../theme/roles.ts';
import type { PlayerBarSize } from '../../theme/playerBarStyle.ts';
import { CapsuleVolume } from '../../playback/volume/CapsuleVolume.tsx';
import { NowPlayingTitle } from '../../playback/now-playing/NowPlayingTitle.tsx';
import { NowPlayingFavorite } from '../../playback/now-playing/NowPlayingFavorite.tsx';
import { NowPlayingMenu } from '../../playback/now-playing/NowPlayingMenu.tsx';
import { useNowPlayingMenu } from '../../playback/now-playing/useNowPlayingMenu.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { nowPlayingAtom } from '../../playback/now-playing/nowPlaying.ts';
import { NowPlayingEntry } from './now-playing/NowPlayingEntry.tsx';
import { NowPlayingRating } from '../../track/NowPlayingRating.tsx';
import { QualityButton } from '../../playback/now-playing/QualityButton.tsx';
import { currentTrackAtom } from '../../playback/playback.ts';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import styles from './PlayerCapsule.module.css';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import {
  handOffPlayerFocus,
  MORE_SURFACE_ATTRIBUTES,
  PLAYER_KEY_ATTR,
  PLAYER_MENU_SCOPE,
  QUALITY_FOCUS,
} from '../../playback/controls/playerFocus.ts';
import type { ScrubState } from '../../playback/now-playing/NowPlayingDisplay.tsx';
import { ScrubSeek } from './ScrubSeek.tsx';
import { FormatBadge } from '../../track/FormatBadge.tsx';
import { TrackByline } from '../../track/TrackByline.tsx';
import { useTextSwap } from '../../playback/now-playing/useTextSwap.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useCapsuleTint } from '../../theme/usePlayerTint.ts';

const useStyles = makeStyles({
  more: {
    minWidth: '28px',
    width: '28px',
    height: '36px',
    padding: '0',
    color: roleVar('text-secondary'),
  },
});

export interface CapsuleClassicProps {
  readonly size: Exclude<PlayerBarSize, 'large'>;
  readonly visible: boolean;
  /** 随视频画面上的控件闲置淡出，见 `capsuleIdleAtom` */
  readonly autoHidden: boolean;
  readonly attach: (node: HTMLDivElement | null) => (() => void) | undefined;
}

/**
 * 药丸形胶囊：内容卡窄于矩形版式的下限时各档都用它（矩形版式见 `CapsuleRect`、`CapsuleLcd`）。
 * 左端是圆形封面（按下进入沉浸视图），中间是曲名与艺人、专辑（`TrackByline`）两行。中档曲名后面是音质标记：
 * 本地曲目是格式标记（`FormatBadge`），在线曲目是音质键；署名后面是星级或收藏键。右边是播放控制组（含顺序键）与
 * 「音量、⋯」两组。中档宽 680（641–1007 宽 600），高 64；小档宽 480，高 56，封面 44，不放星级、音质标记与收藏键。
 * 卡片窄到放不下时撑满卡宽
 *
 * 贴底有一条细的进度线，可点击、可拖动，悬停时进入悬停态（`ScrubSeek`），封面以外的内容模糊变淡。
 * 窗口 ≤ 640 时胶囊撑满卡宽、左右各留 16，去掉音量键、星级、音质标记与收藏键，顺序键仍在。
 * 过长的曲名截断，右缘渐隐，定时滚动一遍，悬停显示全文。过长的署名艺人与专辑各自用省略号截断，名字始终可点，
 * 星级不让位。换曲时两行字先退场后进场（`useTextSwap`，悬停态里直接换），圆形封面转入（`NowPlayingCover`）
 */
export function CapsuleClassic({ size, visible, autoHidden, attach }: CapsuleClassicProps) {
  const viewControls = useViewControlStyles();
  const videoEntry = useContext(VideoEntryContext);
  const t = useAtomValueRawSync(translateAtom);
  const live = useAtomValueRawSync(currentTrackAtom);
  const { tier } = useAtomValueRawSync(sidebarViewAtom);
  const small = size === 'small';
  const compact = tier === 'hidden';
  const labels = !compact && !small;
  const display = useAtomValueRawSync(playerBarDisplayAtom);
  const classes = useStyles();
  const tint = useCapsuleTint();
  const [scrub, setScrub] = useState<ScrubState | undefined>(undefined);
  const text = useRef<HTMLDivElement>(null);
  const { format: liveFormat } = useAtomValueRawSync(nowPlayingAtom);
  // 格式标记与曲名同一行，退场期间也照上一首的写
  const { track, format } = useTextSwap(
    { track: live, format: liveFormat },
    [text],
    scrub !== 'on',
  );
  const menu = useNowPlayingMenu(track, PLAYER_MENU_SCOPE);
  return (
    <div
      ref={attach}
      className={mergeClasses(styles.root, tint.className)}
      role="group"
      aria-label={t('player.nowPlaying')}
      data-player-capsule
      data-visible={visible || undefined}
      data-auto-hidden={autoHidden || undefined}
      data-skin="classic"
      data-size={size}
      data-tier={tier}
      data-rating-host
      data-scrub={scrub}
      style={tint.style}
      {...menu.trigger}
    >
      <NowPlayingEntry size={small ? 44 : 48} shape="round" />
      <div ref={text} className={`${styles.text} ${styles.soft}`}>
        <div className={styles.titleRow}>
          <NowPlayingTitle className={styles.title} track={track} mv={labels} />
          {labels &&
            (track && trackOrigin(track.path) === 'online' ? (
              <QualityButton track={track} {...QUALITY_FOCUS} />
            ) : (
              track && <FormatBadge track={track} reading={format} size="small" />
            ))}
        </div>
        <div className={styles.subRow}>
          <TrackByline pointerOnly className={styles.byline} track={track} />
          {labels && (
            <span className={styles.marks}>
              {display.rating && <NowPlayingRating size="compact" track={track} />}
              <NowPlayingFavorite path={track?.path} />
            </span>
          )}
        </div>
      </div>
      <div className={`${styles.controls} ${styles.soft}`}>
        <PlaybackControls />
      </div>
      <div ref={handOffPlayerFocus} className={`${styles.tail} ${styles.soft}`}>
        {videoEntry}
        {/* 窄窗（compact）时音量键被单独卸下，焦点须随之交接 */}
        {!compact && (
          <span ref={handOffPlayerFocus} className={styles.slot}>
            <CapsuleVolume />
          </span>
        )}
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            appearance="subtle"
            className={mergeClasses(classes.more, viewControls.icon)}
            icon={<MoreHorizontal20Regular />}
            {...menu.more}
            {...{ [PLAYER_KEY_ATTR]: 'more' }}
          />
        </Tooltip>
      </div>
      <ScrubSeek form="capsule" size={size} onScrubChange={setScrub} />
      <NowPlayingMenu
        at={visible ? menu.at : null}
        surfaceAttributes={MORE_SURFACE_ATTRIBUTES}
        onClose={menu.close}
      />
    </div>
  );
}
