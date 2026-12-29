import { MenuSurface } from '../theme/MenuSurface.tsx';
import { Menu } from '../motion/Surfaces.tsx';
import {
  Button,
  MenuTrigger,
  MenuList,
  MenuItemRadio,
  MenuItem,
  MenuDivider,
  mergeClasses,
} from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import {
  ArrowExpand20Regular,
  ArrowMinimize20Regular,
  FullScreenMaximize16Regular,
  FullScreenMaximize20Regular,
  Next16Filled,
  Next20Filled,
  Previous16Filled,
  Previous20Filled,
  Play20Filled,
  Pause20Filled,
  Rewind16Regular,
  Rewind20Regular,
  FastForward16Regular,
  FastForward20Regular,
  ResizeVideo20Regular,
  MoreHorizontal20Regular,
} from '@fluentui/react-icons';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, type ReactElement, type ReactNode } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useCapsuleBarStyles } from '../theme/capsuleMaterial.ts';
import { MENU_SURFACE_MOTION } from '../motion/MenuMotion.tsx';
import { FULLSCREEN_KEYS } from '../nav/fullscreenCommand.ts';
import { VIDEO_KEYS, VIDEO_SEEK_SECONDS } from '../nav/videoKeys.ts';
import { PLAY_PAUSE_KEYS } from '../playback/playPauseCommand.ts';
import type { VideoBindings } from './videoContext.ts';
import { ChapterButton, ChapterSubmenu, type VideoChapters } from './VideoChapters.tsx';
import { SubtitleButton, SubtitleSubmenu } from './subtitles/SubtitleMenu.tsx';
import { keyHint } from '../nav/commandRegistry.ts';
import { FrameItems, TimeToolItems, type VideoTools } from './VideoTools.tsx';
import { VideoOsdContext } from './VideoOsd.tsx';
import { SyncSubmenu, type AvSync } from './VideoSync.tsx';
import { QualityButton, QualitySubmenu } from './VideoQuality.tsx';
import { StatsItem, statsMenuProps, type VideoStatsToggle } from './VideoStats.tsx';
import styles from './VideoControls.module.css';

export type VideoFit = 'contain' | 'cover' | 'fill' | 'original';
export const VIDEO_FITS: readonly VideoFit[] = ['contain', 'cover', 'fill', 'original'];

function FitItems({ onFit }: { readonly onFit: (fit: VideoFit) => void }) {
  const t = useAtomValueRawSync(translateAtom);
  return VIDEO_FITS.map((value) => (
    <MenuItemRadio key={value} name="fit" value={value} onClick={() => onFit(value)}>
      {t(`video.${value}`)}
    </MenuItemRadio>
  ));
}

/** 「画面适配」子菜单，「视频选项」与画面的右键菜单共用 */
export function FitSubmenu({
  fit,
  onFit,
  disabled,
}: {
  readonly fit: VideoFit;
  readonly onFit: (fit: VideoFit) => void;
  readonly disabled: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <Menu checkedValues={{ fit: [fit] }} surfaceMotion={MENU_SURFACE_MOTION}>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={<ResizeVideo20Regular />} disabled={disabled}>
          {t('video.fit')}
        </MenuItem>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>
          <FitItems onFit={onFit} />
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 只有图标的键，提示与无障碍名称都是 `label` */
export function Key({
  label,
  keys,
  icon,
  onClick,
  disabled = false,
  className,
}: {
  readonly label: string;
  /** 快捷键，写在提示里 */
  readonly keys?: string | undefined;
  readonly icon: ReactElement;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  const controls = useViewControlStyles();
  return (
    <span className={className}>
      <Tooltip content={label} keys={keys} relationship="label">
        <Button
          icon={icon}
          aria-label={label}
          appearance="subtle"
          className={controls.icon}
          onClick={onClick}
          disabled={disabled}
        />
      </Tooltip>
    </span>
  );
}

/** 「画面适配」键与它的单选菜单 */
export function FitButton({
  fit,
  onFit,
  disabled,
}: {
  readonly fit: VideoFit;
  readonly onFit: (fit: VideoFit) => void;
  readonly disabled: boolean;
}) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  return (
    <Menu checkedValues={{ fit: [fit] }} surfaceMotion={MENU_SURFACE_MOTION}>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={t('video.fit')} relationship="label">
          <Button
            appearance="subtle"
            className={controls.icon}
            icon={<ResizeVideo20Regular />}
            aria-label={t('video.fit')}
            disabled={disabled}
          />
        </Tooltip>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>
          <FitItems onFit={onFit} />
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 「视频选项」键，菜单条目由使用方给出 */
export function MoreMenu({
  stats,
  children,
}: {
  readonly stats: VideoStatsToggle;
  readonly children: ReactNode;
}) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  return (
    <Menu {...statsMenuProps(stats)} origin="trigger">
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            appearance="subtle"
            className={controls.icon}
            icon={<MoreHorizontal20Regular />}
            aria-label={t('common.more')}
          />
        </Tooltip>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>{children}</MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 画面上控件要用的状态与操作，全窗口的控制条与内嵌时的工具条共用 */
export interface VideoControlsProps {
  readonly bindings: VideoBindings;
  readonly chapters: VideoChapters;
  readonly tools: VideoTools;
  readonly sync: AvSync;
  readonly stats: VideoStatsToggle;
  readonly available: boolean;
  readonly fit: VideoFit;
  readonly onFit: (fit: VideoFit) => void;
  readonly onExpand: () => void;
  readonly onFullscreen: () => void;
}

/**
 * 全窗口与全屏时画面上的控制条：进度条、播放控制、音量与视频工具。
 * 内嵌时播放控制在全局播放栏里，画面上只有可挪动的工具条（`VideoToolbar`）
 */
export function VideoControls({
  bindings,
  chapters,
  tools,
  sync,
  stats,
  available,
  fit,
  onFit,
  onExpand,
  onFullscreen,
}: VideoControlsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const playback = useAtomValueRawSync(bindings.playback);
  const surface = useCapsuleBarStyles();
  const notify = useContext(VideoOsdContext);
  return (
    <div className={mergeClasses(styles.root, surface.bar, surface.edge)} data-video-controls>
      <div className={styles.seek}>{bindings.seekBar(chapters.seek)}</div>
      <div className={styles.row}>
        <span className={styles.secondary}>
          <FitButton fit={fit} onFit={onFit} disabled={!available} />
          {bindings.audioStream}
          <SubtitleButton subtitles={bindings.subtitles} />
          <ChapterButton chapters={chapters} />
          <QualityButton service={bindings.service} disabled={!available} />
        </span>
        <div className={styles.transport}>
          <Key
            className={styles.secondary}
            label={t('player.previous')}
            keys={keyHint(VIDEO_KEYS.previous)}
            icon={<Previous20Filled />}
            onClick={bindings.previous}
            disabled={!playback.connected}
          />
          <Key
            className={styles.secondary}
            label={t('video.back')}
            keys={keyHint(VIDEO_KEYS.back)}
            icon={<Rewind20Regular />}
            onClick={() => chapters.seekBy(-VIDEO_SEEK_SECONDS)}
            disabled={!playback.canSeek}
          />
          <Key
            className={styles.play}
            label={t(playback.playing ? 'player.pause' : 'player.play')}
            keys={keyHint(PLAY_PAUSE_KEYS)}
            icon={playback.playing ? <Pause20Filled /> : <Play20Filled />}
            onClick={bindings.toggle}
            disabled={!playback.connected}
          />
          <Key
            className={styles.secondary}
            label={t('video.forward')}
            keys={keyHint(VIDEO_KEYS.forward)}
            icon={<FastForward20Regular />}
            onClick={() => chapters.seekBy(VIDEO_SEEK_SECONDS)}
            disabled={!playback.canSeek}
          />
          <Key
            className={styles.secondary}
            label={t('player.next')}
            keys={keyHint(VIDEO_KEYS.next)}
            icon={<Next20Filled />}
            onClick={bindings.next}
            disabled={!playback.connected}
          />
        </div>
        <div className={styles.tools}>
          <div className={styles.volume}>{bindings.volume}</div>
          <Key
            className={styles.window}
            label={t(bindings.expanded ? 'video.collapse' : 'video.expand')}
            keys={keyHint(VIDEO_KEYS.window)}
            icon={bindings.expanded ? <ArrowMinimize20Regular /> : <ArrowExpand20Regular />}
            onClick={onExpand}
            disabled={!available && !bindings.expanded}
          />
          <Key
            className={styles.secondary}
            label={t('video.fullscreen')}
            keys={keyHint(FULLSCREEN_KEYS)}
            icon={<FullScreenMaximize20Regular />}
            onClick={onFullscreen}
            disabled={!available}
          />
          <span className={styles.more}>
            <MoreMenu stats={stats}>
              <MenuItem
                icon={<Previous16Filled />}
                secondaryContent={keyHint(VIDEO_KEYS.previous)}
                onClick={bindings.previous}
                disabled={!playback.connected}
              >
                {t('player.previous')}
              </MenuItem>
              <MenuItem
                icon={<Next16Filled />}
                secondaryContent={keyHint(VIDEO_KEYS.next)}
                onClick={bindings.next}
                disabled={!playback.connected}
              >
                {t('player.next')}
              </MenuItem>
              <MenuItem
                icon={<Rewind16Regular />}
                secondaryContent={keyHint(VIDEO_KEYS.back)}
                onClick={() => {
                  chapters.seekBy(-VIDEO_SEEK_SECONDS);
                  notify({ key: 'video.back' });
                }}
                disabled={!playback.canSeek}
              >
                {t('video.back')}
              </MenuItem>
              <MenuItem
                icon={<FastForward16Regular />}
                secondaryContent={keyHint(VIDEO_KEYS.forward)}
                onClick={() => {
                  chapters.seekBy(VIDEO_SEEK_SECONDS);
                  notify({ key: 'video.forward' });
                }}
                disabled={!playback.canSeek}
              >
                {t('video.forward')}
              </MenuItem>
              <ChapterSubmenu chapters={chapters} />
              <TimeToolItems tools={tools} available={available} canSeek={playback.canSeek} />
              <MenuDivider />
              <FitSubmenu fit={fit} onFit={onFit} disabled={!available} />
              <QualitySubmenu service={bindings.service} disabled={!available} />
              {bindings.audioStreamItem}
              <SubtitleSubmenu subtitles={bindings.subtitles} />
              <SyncSubmenu sync={sync} disabled={!available} />
              <StatsItem />
              <FrameItems tools={tools} available={available} />
              <MenuItem
                icon={<FullScreenMaximize16Regular />}
                secondaryContent={keyHint(FULLSCREEN_KEYS)}
                onClick={onFullscreen}
                disabled={!available}
              >
                {t('video.fullscreen')}
              </MenuItem>
            </MoreMenu>
          </span>
        </div>
      </div>
    </div>
  );
}
