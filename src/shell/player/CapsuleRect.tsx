import { mergeClasses, Button } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { MoreHorizontal20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, useState } from 'react';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { sidebarViewAtom } from '../../nav/sidebar/sidebarView.ts';
import { SeekLyricsTakeover, TAKEOVER_OPEN_MS } from '../../lyrics/SeekLyrics.tsx';
import { nowPlayingAtom } from '../../playback/now-playing/nowPlaying.ts';
import { NowPlayingTitle } from '../../playback/now-playing/NowPlayingTitle.tsx';
import { NowPlayingFavorite } from '../../playback/now-playing/NowPlayingFavorite.tsx';
import { NowPlayingMenu } from '../../playback/now-playing/NowPlayingMenu.tsx';
import { QualityButton } from '../../playback/now-playing/QualityButton.tsx';
import { useNowPlayingMenu } from '../../playback/now-playing/useNowPlayingMenu.ts';
import { useTextSwap } from '../../playback/now-playing/useTextSwap.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { SeekBar, type SeekBarProps } from '../../playback/seek/SeekBar.tsx';
import { seekDecorAtom } from '../../playback/seek/seekDecor.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { progressStyleAtom } from '../../theme/playerBarStyle.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';
import { FormatBadge } from '../../track/FormatBadge.tsx';
import { NowPlayingRating } from '../../track/NowPlayingRating.tsx';
import { TrackByline } from '../../track/TrackByline.tsx';
import styles from './CapsuleRect.module.css';
import { PlayerBarLight } from '../../playback/beat-light/BeatLight.tsx';
import { NowPlayingEntry } from './now-playing/NowPlayingEntry.tsx';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import { CapsuleTail } from './CapsuleTail.tsx';
import {
  MORE_SURFACE_ATTRIBUTES,
  PLAYER_KEY_ATTR,
  PLAYER_MENU_SCOPE,
  QUALITY_FOCUS,
  SEEK_FOCUS,
} from '../../playback/controls/playerFocus.ts';
import capsuleStyles from './PlayerCapsule.module.css';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { useCapsuleTint } from '../../theme/usePlayerTint.ts';

/** 封面边长，CSS 像素；与 `PlayerCapsule.module.css` 里大档的 `--capsule-cover` 同值 */
const COVER = 84;

export interface CapsuleRectProps {
  readonly visible: boolean;
  /** 随视频画面上的控件闲置淡出，见 `capsuleIdleAtom` */
  readonly autoHidden: boolean;
  readonly attach: (node: HTMLDivElement | null) => (() => void) | undefined;
}

/**
 * 经典样式的大档胶囊：占满内容卡宽度的矩形，高 100，左右各留 64、卡底留 16。外圆角取浮层档，内边距 8，
 * 封面占满左边的整个高度，84 见方，圆角是外圆角减内边距，即控件档
 *
 * 封面右边分两行。上面一行是进度条（`SeekBar`，已播与总长并在右端，样式见 `progressStyleAtom`），从文字左缘起
 * 到右缘。下面一行分三列，播放控制落在内容卡的中轴上：左边是三行文字（曲名与星级、署名、格式或音质标记），
 * 中间是播放控制，右边是音量条、输出设备、桌面歌词与 ⋯。
 * 内容卡窄于矩形版式的下限时主窗改用药丸
 */
export function CapsuleRect({ visible, autoHidden, attach }: CapsuleRectProps) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const live = useAtomValueRawSync(currentTrackAtom);
  const { tier } = useAtomValueRawSync(sidebarViewAtom);
  const progress = useAtomValueRawSync(progressStyleAtom);
  const display = useAtomValueRawSync(playerBarDisplayAtom);
  const keys = usePlayerKeyStyles();
  const tint = useCapsuleTint();
  const text = useRef<HTMLDivElement>(null);
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const { format: liveFormat } = useAtomValueRawSync(nowPlayingAtom);
  // 格式标记与曲名同一组，退场期间也照上一首的写
  const { track, format } = useTextSwap({ track: live, format: liveFormat }, [text], true);
  const menu = useNowPlayingMenu(track, PLAYER_MENU_SCOPE);
  const decor = useAtomValueRawSync(seekDecorAtom);
  const preview: NonNullable<SeekBarProps['preview']> = (target) => (
    <SeekLyricsTakeover target={target} host={controls} />
  );
  return (
    <div
      ref={attach}
      className={mergeClasses(capsuleStyles.root, tint.className)}
      role="group"
      aria-label={t('player.nowPlaying')}
      data-player-capsule
      data-visible={visible || undefined}
      data-auto-hidden={autoHidden || undefined}
      data-rect
      data-skin="classic"
      data-size="large"
      data-tier={tier}
      data-rating-host
      style={tint.style}
      {...menu.trigger}
    >
      <PlayerBarLight />
      <div className={styles.cover}>
        <NowPlayingEntry size={COVER} shape="bar" />
      </div>
      <div className={styles.progress}>
        <SeekBar
          interactive
          thickness={progress === 'bar' ? 6 : 4}
          thumb={progress !== 'bar'}
          clock
          clockEdge="end"
          {...SEEK_FOCUS}
          {...(decor ?? { preview, previewDelay: TAKEOVER_OPEN_MS })}
        />
      </div>
      <div ref={text} className={styles.text}>
        <div className={styles.titleRow}>
          <NowPlayingTitle className={styles.title} track={track} />
          {display.rating && <NowPlayingRating size="compact" track={track} />}
          <NowPlayingFavorite path={track?.path} />
        </div>
        <TrackByline className={styles.byline} track={track} />
        <div className={styles.badgeRow}>
          {track && trackOrigin(track.path) === 'online' ? (
            <QualityButton track={track} {...QUALITY_FOCUS} />
          ) : (
            track && <FormatBadge track={track} reading={format} size="small" />
          )}
        </div>
      </div>
      <div ref={setControls} className={styles.center}>
        <PlaybackControls prominent />
      </div>
      <CapsuleTail large>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            appearance="subtle"
            className={mergeClasses(keys.large, viewControls.icon)}
            icon={<MoreHorizontal20Regular />}
            {...menu.more}
            {...{ [PLAYER_KEY_ATTR]: 'more' }}
          />
        </Tooltip>
      </CapsuleTail>
      <NowPlayingMenu
        at={visible ? menu.at : null}
        surfaceAttributes={MORE_SURFACE_ATTRIBUTES}
        onClose={menu.close}
      />
    </div>
  );
}
