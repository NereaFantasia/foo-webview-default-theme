import { mergeClasses, Button } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { MoreHorizontal20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { sidebarViewAtom } from '../../nav/sidebar/sidebarView.ts';
import { NowPlayingTitle } from '../../playback/now-playing/NowPlayingTitle.tsx';
import { NowPlayingFavorite } from '../../playback/now-playing/NowPlayingFavorite.tsx';
import { NowPlayingMenu } from '../../playback/now-playing/NowPlayingMenu.tsx';
import { useNowPlayingMenu } from '../../playback/now-playing/useNowPlayingMenu.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { nowPlayingAtom } from '../../playback/now-playing/nowPlaying.ts';
import { PlayerBarLight } from '../../playback/beat-light/BeatLight.tsx';
import { NowPlayingEntry } from './now-playing/NowPlayingEntry.tsx';
import { NowPlayingRating } from '../../track/NowPlayingRating.tsx';
import { QualityButton } from '../../playback/now-playing/QualityButton.tsx';
import { currentTrackAtom } from '../../playback/playback.ts';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import styles from './PlayerBar.module.css';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import {
  handOffPlayerFocus,
  MORE_SURFACE_ATTRIBUTES,
  PLAYER_KEY_ATTR,
  PLAYER_MENU_SCOPE,
  QUALITY_FOCUS,
  SEEK_FOCUS,
} from '../../playback/controls/playerFocus.ts';
import { PlayerBarTail } from './PlayerBarTail.tsx';
import { SeekBar, type SeekBarProps } from '../../playback/seek/SeekBar.tsx';
import { TransitionLabel } from '../../playback/song-transition/TransitionLabel.tsx';
import { seekDecorAtom } from '../../playback/seek/seekDecor.ts';
import { FormatBadge } from '../../track/FormatBadge.tsx';
import { TrackByline } from '../../track/TrackByline.tsx';
import { useTextSwap } from '../../playback/now-playing/useTextSwap.ts';
import {
  SeekLyricsPopover,
  SeekLyricsTakeover,
  TAKEOVER_OPEN_MS,
} from '../../lyrics/SeekLyrics.tsx';
import { progressStyleAtom, type PlayerBarSize } from '../../theme/playerBarStyle.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';

export interface PlayerBarProps {
  /** 档位：大是两行（上一行进度，下一行封面、控制与工具）；中、小是一行，进度线贴在顶沿。缺省大档 */
  readonly size?: PlayerBarSize;
}

/**
 * 底部通栏（经典样式）：位于窗口最下方、侧边栏与内容卡之下，与标题栏一样直接放在窗口材质上。
 * 大档高 88，宽窗里 96：上一行是已播时间、进度线与总长，下一行左边是封面、曲名与艺人、专辑（`TrackByline`）。
 * 宽窗里封面占满两行，进度条从曲名左缘起；窗口窄于 1008 时封面只占下一行，进度条横贯全宽。
 * 曲名后面是音质标记：本地曲目是格式标记（`FormatBadge`），在线曲目是音质键。署名后面是星级，没评分也常驻；
 * 在线曲目没有星级，那里放收藏键（`NowPlayingFavorite`）。文字这一列过窄时收起星级，从右键菜单评分。
 * 播放控制在正中，播放键在窗口居中。
 * 右边是输出设备、音量，以及桌面歌词、迷你、沉浸键（`PlayerBarTail`）。
 * 输出设备键点开设备列表，封面与沉浸键进入沉浸视图，迷你键把主窗口缩成迷你播放器。
 * 右侧卡的入口（歌词、队列）在标题栏，不在这一条上
 *
 * 中档高 72、小档高 56，都是一行，进度线（可点可拖）贴在顶沿。小档封面 40，不放星级与音质标记，
 * 右边只留音量、⋯ 与沉浸键。
 *
 * 按窗口宽度收键，各档共用。窗宽 641–1007 去掉桌面歌词、迷你与沉浸键、输出设备键，音量滑条收进音量键，点开
 * 是朝上的音量浮层。窗宽 ≤ 640 再去掉星级、音质标记与收藏键，控制组挪到右边（音质改从右键菜单切换），
 * 乱序键与循环键仍在。被卸下的键持有焦点时，焦点转到同名的元素上，没有同名元素就落在
 * 播放键上。没有当前曲目时整条不出现（主窗按它装卸），卸下时焦点在里面，就转交给标题栏的 ⋯。过长的文字
 * 截断，右缘渐隐，悬停显示全文。换曲时曲名与下面一行先退场后进场（`useTextSwap`），封面推入（`NowPlayingCover`）
 */
export function PlayerBar({ size = 'large' }: PlayerBarProps) {
  const t = useAtomValueRawSync(translateAtom);
  const live = useAtomValueRawSync(currentTrackAtom);
  const { tier } = useAtomValueRawSync(sidebarViewAtom);
  const progress = useAtomValueRawSync(progressStyleAtom);
  const display = useAtomValueRawSync(playerBarDisplayAtom);
  const keys = usePlayerKeyStyles();
  const viewControls = useViewControlStyles();
  const text = useRef<HTMLDivElement>(null);
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const { format: liveFormat } = useAtomValueRawSync(nowPlayingAtom);
  // 格式标记与曲名同一行，退场期间也照上一首的写
  const { track, format } = useTextSwap({ track: live, format: liveFormat }, [text], true);
  const menu = useNowPlayingMenu(track, PLAYER_MENU_SCOPE);
  const large = size === 'large';
  const small = size === 'small';
  // 宽窗里的大档封面占满两行，与 `PlayerBar.module.css` 的 `--bar-cover` 同值
  const coverSize = large && tier === 'wide' ? 64 : small ? 40 : 48;
  const labels = tier !== 'hidden' && !small;
  // 控制组在右边的最窄一档放不下歌词，仍用气泡；其余各档预览占用控制组所在的格子
  const takeover = tier !== 'hidden';
  const previewDelay = takeover ? TAKEOVER_OPEN_MS : undefined;
  const decor = useAtomValueRawSync(seekDecorAtom);
  const preview: NonNullable<SeekBarProps['preview']> = (target) =>
    takeover ? (
      <SeekLyricsTakeover target={target} host={controls} />
    ) : (
      <SeekLyricsPopover target={target} />
    );
  return (
    <section
      ref={handOffPlayerFocus}
      className={styles.root}
      aria-label={t('player.bar')}
      data-player-bar
      data-skin="classic"
      data-size={size}
      data-tier={tier}
    >
      {large && <PlayerBarLight />}
      {large ? (
        <div className={styles.progress}>
          <SeekBar
            interactive
            thickness={progress === 'bar' ? 6 : 4}
            thumb={progress !== 'bar'}
            clock
            clockEdge="sides"
            {...SEEK_FOCUS}
            {...(decor ?? { preview, previewDelay })}
          />
        </div>
      ) : (
        <div className={styles.topline}>
          <SeekBar
            interactive
            thickness={3}
            {...SEEK_FOCUS}
            {...(decor ?? { preview, previewDelay })}
          />
        </div>
      )}
      <div className={styles.main}>
        <div
          className={styles.now}
          role="group"
          aria-label={t('player.nowPlaying')}
          {...menu.trigger}
        >
          <NowPlayingEntry size={coverSize} shape="bar" />
          <div ref={text} className={styles.text}>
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
              <TrackByline className={styles.byline} track={track} />
              <span className={styles.marks}>
                {labels && display.rating && <NowPlayingRating size="small" track={track} />}
                {tier !== 'hidden' && <NowPlayingFavorite path={track?.path} />}
              </span>
              {large && labels && <TransitionLabel className={styles.transition} />}
            </div>
          </div>
        </div>
        <div ref={setControls} className={styles.controls}>
          <PlaybackControls prominent />
        </div>
        <PlayerBarTail tier={tier} compact={small} large>
          {small && (
            <span ref={handOffPlayerFocus} className={styles.slot}>
              <Tooltip content={t('common.more')} relationship="label">
                <Button
                  appearance="subtle"
                  className={mergeClasses(keys.large, viewControls.icon)}
                  icon={<MoreHorizontal20Regular />}
                  {...menu.more}
                  {...{ [PLAYER_KEY_ATTR]: 'more' }}
                />
              </Tooltip>
            </span>
          )}
        </PlayerBarTail>
      </div>
      <NowPlayingMenu
        at={menu.at}
        surfaceAttributes={MORE_SURFACE_ATTRIBUTES}
        onClose={menu.close}
      />
    </section>
  );
}
