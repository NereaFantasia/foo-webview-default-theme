import { mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { DesktopLyricsKey } from '../../lyrics/desktop/DesktopLyricsKey.tsx';
import { SeekLyricsPopover } from '../../lyrics/SeekLyrics.tsx';
import { sidebarViewAtom } from '../../nav/sidebar/sidebarView.ts';
import { PlayerBarLight } from '../../playback/beat-light/BeatLight.tsx';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import { SEEK_FOCUS, VOLUME_SLIDER_FOCUS } from '../../playback/controls/playerFocus.ts';
import { NowPlayingDisplay } from '../../playback/now-playing/NowPlayingDisplay.tsx';
import { SeekBar, type SeekBarProps } from '../../playback/seek/SeekBar.tsx';
import { CapsuleVolume } from '../../playback/volume/CapsuleVolume.tsx';
import { OutputDeviceButton } from '../../playback/volume/OutputDeviceButton.tsx';
import { useVolumeControl } from '../../playback/volume/useVolumeControl.ts';
import { VolumeSlider } from '../../playback/volume/VolumeSlider.tsx';
import { useCapsuleBarStyles } from '../../theme/capsuleMaterial.ts';
import { useBarSurface } from '../scene/acrylic.ts';
import { sceneBrowsingAtom } from '../scene/sceneActions.ts';
import { useSceneActions } from '../scene/sceneContext.ts';
import styles from './CoverflowBar.module.css';

export interface CoverflowBarProps {
  /** 舞台正在退场：交还过渡名并当帧藏起 */
  readonly leaving: boolean;
}

const preview: NonNullable<SeekBarProps['preview']> = (target) => (
  <SeekLyricsPopover target={target} />
);

/**
 * Coverflow 舞台底部悬浮的播放栏，版式同主窗底栏 LCD 中档：上面一行进度，下面左边控制组、正中显示屏、右边工具。
 * 显示屏不放封面，正中那张就是。栏里始终是正在播放的曲目；封面流与它下面的曲目信息是浏览中选中的那一首。
 * 点显示屏里的曲名去正在播放这一首的单曲页，浏览别的曲目时改为回到正在播放。
 * 进出模式时进度行与控制组接过分栏预设的过渡名（`scene-progress`、`scene-transport`），从预设里的位置滑进栏里。
 * 窗宽分档沿用底栏：宽档右边是输出设备、音量条与桌面歌词；中档只留音量键；最窄一档显示屏挪到最左，控制组收紧
 */
export function CoverflowBar({ leaving }: CoverflowBarProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { tier } = useAtomValueRawSync(sidebarViewAtom);
  const browsing = useAtomValueRawSync(sceneBrowsingAtom);
  const actions = useSceneActions();
  const surface = useBarSurface();
  const { edge } = useCapsuleBarStyles();
  const { sender, scale } = useVolumeControl();
  const wide = tier === 'wide';
  return (
    <section
      className={mergeClasses(styles.bar, surface, edge)}
      aria-label={t('player.bar')}
      data-tier={tier}
      data-leaving={leaving || undefined}
    >
      <PlayerBarLight immersive />
      <div
        className={styles.progress}
        style={leaving ? undefined : { viewTransitionName: 'scene-progress' }}
      >
        <SeekBar
          interactive
          thickness={4}
          thumb={false}
          clock
          clockEdge="sides"
          {...SEEK_FOCUS}
          preview={preview}
        />
      </div>
      <div
        className={styles.controls}
        style={leaving ? undefined : { viewTransitionName: 'scene-transport' }}
      >
        <PlaybackControls />
      </div>
      <div className={styles.display}>
        <NowPlayingDisplay
          fill
          tinted
          linkTitle={!browsing}
          onTitleClick={browsing ? () => actions.browse(null) : undefined}
        />
      </div>
      <div className={styles.tools}>
        {wide ? (
          <>
            <div className={styles.cluster}>
              <OutputDeviceButton large />
              <VolumeSlider
                sender={sender}
                scale={scale}
                variant="bar"
                large
                keyAttributes={VOLUME_SLIDER_FOCUS}
              />
            </div>
            <DesktopLyricsKey large />
          </>
        ) : (
          <CapsuleVolume roomy large />
        )}
      </div>
    </section>
  );
}
