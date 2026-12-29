import { MenuDivider, MenuItem, MenuList } from '@fluentui/react-components';
import {
  ArrowExpand20Regular,
  ArrowMinimize20Regular,
  FullScreenMaximize16Regular,
  Pause20Regular,
  Play20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { Menu } from '../motion/Surfaces.tsx';
import { MenuSurface } from '../theme/MenuSurface.tsx';
import type { VideoBindings } from './videoContext.ts';
import { ChapterSubmenu, type VideoChapters } from './VideoChapters.tsx';
import { FULLSCREEN_KEYS } from '../nav/fullscreenCommand.ts';
import { VIDEO_KEYS } from '../nav/videoKeys.ts';
import { PLAY_PAUSE_KEYS } from '../playback/playPauseCommand.ts';
import { keyHint } from '../nav/commandRegistry.ts';
import { useRetained } from '../kit/useRetained.ts';
import { FrameItems, TimeToolItems, type VideoTools } from './VideoTools.tsx';
import { SyncSubmenu, type AvSync } from './VideoSync.tsx';
import { QualitySubmenu } from './VideoQuality.tsx';
import { StatsItem, statsMenuProps, type VideoStatsToggle } from './VideoStats.tsx';
import { FitSubmenu, type VideoFit } from './VideoControls.tsx';
import { SubtitleSubmenu } from './subtitles/SubtitleMenu.tsx';

/** 菜单弹出的位置，视口坐标 */
export interface MenuPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * 画面上的右键菜单：播放、画面与声音、窗口三组命令，子菜单与「视频选项」共用。
 * 由调用方控制开合：右键在指针处打开，菜单键与 Shift+F10 在画面中央打开
 */
export function VideoMenu({
  at,
  onClose,
  bindings,
  chapters,
  tools,
  sync,
  stats,
  available,
  fit,
  onFit,
  onToggleWindow,
  onFullscreen,
}: {
  readonly at: MenuPoint | null;
  readonly onClose: () => void;
  readonly bindings: VideoBindings;
  readonly chapters: VideoChapters;
  readonly tools: VideoTools;
  readonly sync: AvSync;
  readonly stats: VideoStatsToggle;
  readonly available: boolean;
  readonly fit: VideoFit;
  readonly onFit: (fit: VideoFit) => void;
  readonly onToggleWindow: () => void;
  readonly onFullscreen: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const playback = useAtomValueRawSync(bindings.playback);
  // 关闭时落点先被清空，退场时按关闭前的落点画
  const shownAt = useRetained(at);
  return (
    // 画面上的右键菜单在深色局部之外，照整窗的主题画，与别处的右键菜单一致
    <Menu
      {...statsMenuProps(stats)}
      open={at !== null}
      onOpenChange={(_, data) => {
        if (!data.open) onClose();
      }}
      origin={shownAt ?? null}
    >
      <MenuSurface>
        <MenuList>
          <MenuItem
            icon={playback.playing ? <Pause20Regular /> : <Play20Regular />}
            secondaryContent={keyHint(PLAY_PAUSE_KEYS)}
            disabled={!playback.connected}
            onClick={bindings.toggle}
          >
            {t(playback.playing ? 'player.pause' : 'player.play')}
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
          <MenuDivider />
          <FrameItems tools={tools} available={available} />
          <MenuDivider />
          <MenuItem
            icon={bindings.expanded ? <ArrowMinimize20Regular /> : <ArrowExpand20Regular />}
            secondaryContent={keyHint(VIDEO_KEYS.window)}
            disabled={!available && !bindings.expanded}
            onClick={onToggleWindow}
          >
            {t(bindings.expanded ? 'video.collapse' : 'video.expand')}
          </MenuItem>
          <MenuItem
            icon={<FullScreenMaximize16Regular />}
            secondaryContent={keyHint(FULLSCREEN_KEYS)}
            disabled={!available}
            onClick={onFullscreen}
          >
            {t('video.fullscreen')}
          </MenuItem>
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}
