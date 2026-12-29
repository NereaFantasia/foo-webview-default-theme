import { useContext, type ReactNode } from 'react';
import { VideoEntryContext } from '../../nav/videoEntry.ts';
import { LargePlayerKeysContext } from '../../theme/playerKeyStyles.ts';
import type { SidebarTier } from '../../nav/sidebar/sidebarView.ts';
import { useVolumeControl } from '../../playback/volume/useVolumeControl.ts';
import { VolumeSlider } from '../../playback/volume/VolumeSlider.tsx';
import { handOffPlayerFocus, VOLUME_SLIDER_FOCUS } from '../../playback/controls/playerFocus.ts';
import styles from './PlayerBarTail.module.css';
import { DesktopLyricsKey } from '../../lyrics/desktop/DesktopLyricsKey.tsx';
import { ImmersiveKey, MiniKey } from './PlayerToolKeys.tsx';
import { CapsuleVolume } from '../../playback/volume/CapsuleVolume.tsx';
import { OutputDeviceButton } from '../../playback/volume/OutputDeviceButton.tsx';

export interface PlayerBarTailProps {
  readonly tier: SidebarTier;
  /** 紧凑档：音量只留键，输出设备、桌面歌词与迷你键不放 */
  readonly compact?: boolean;
  /** 排在音量键与沉浸键之间，如 ⋯ 键 */
  readonly children?: ReactNode;
  /** 经典样式：键与图标放大，宽窗里分成「输出设备与音量」「桌面歌词、迷你与沉浸」两簇 */
  readonly large?: boolean;
}

/**
 * 底部通栏右边的一组工具，经典与 LCD 两种样式共用。宽窗里依次是输出设备键、常驻的音量条、桌面歌词、迷你与
 * 沉浸键；窗宽 641–1007 去掉后三个键与输出设备键，音量条收进音量键（点开是朝上的浮层）；紧凑档在宽窗里只留
 * 音量键与沉浸键。被卸下的键持有焦点时，焦点转到同名的元素上
 */
export function PlayerBarTail({ tier, compact = false, children, large }: PlayerBarTailProps) {
  const videoEntry = useContext(VideoEntryContext);
  const { sender, scale } = useVolumeControl();
  const wide = tier === 'wide';
  const full = wide && !compact;
  return (
    <div ref={handOffPlayerFocus} className={styles.tail} data-large={large || undefined}>
      <div className={styles.cluster}>
        {full && (
          <span ref={handOffPlayerFocus} className={styles.slot}>
            <OutputDeviceButton large={large} />
          </span>
        )}
        {full ? (
          <div ref={handOffPlayerFocus} className={styles.volume}>
            <VolumeSlider
              sender={sender}
              scale={scale}
              variant="bar"
              large={large}
              keyAttributes={VOLUME_SLIDER_FOCUS}
            />
          </div>
        ) : (
          <span ref={handOffPlayerFocus} className={styles.slot}>
            <CapsuleVolume roomy large={large} />
          </span>
        )}
      </div>
      <div className={styles.cluster}>
        <LargePlayerKeysContext value={Boolean(large)}>{videoEntry}</LargePlayerKeysContext>
        {children}
        {full && (
          <>
            <DesktopLyricsKey large={large} />
            <MiniKey large={large} />
          </>
        )}
        {wide && <ImmersiveKey large={large} />}
      </div>
    </div>
  );
}
