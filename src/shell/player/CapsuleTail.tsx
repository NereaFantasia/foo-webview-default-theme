import { useContext, type ReactNode } from 'react';
import { VideoEntryContext } from '../../nav/videoEntry.ts';
import { LargePlayerKeysContext } from '../../theme/playerKeyStyles.ts';
import { useVolumeControl } from '../../playback/volume/useVolumeControl.ts';
import { VolumeSlider } from '../../playback/volume/VolumeSlider.tsx';
import styles from './CapsuleTail.module.css';
import { handOffPlayerFocus, VOLUME_SLIDER_FOCUS } from '../../playback/controls/playerFocus.ts';
import { DesktopLyricsKey } from '../../lyrics/desktop/DesktopLyricsKey.tsx';
import { OutputDeviceButton } from '../../playback/volume/OutputDeviceButton.tsx';

/**
 * 矩形胶囊右边的工具：输出设备、音量条、视频入口与桌面歌词键，各档一样。`children` 排在最后：经典大档放 ⋯，
 * LCD 样式的 ⋯ 在显示屏里
 */
export function CapsuleTail({
  children,
  large,
}: {
  readonly children?: ReactNode;
  /** 经典大档：键与图标放大，分成「输出设备与音量」「视频、桌面歌词与 ⋯」两簇 */
  readonly large?: boolean;
}) {
  const videoEntry = useContext(VideoEntryContext);
  const { sender, scale } = useVolumeControl();
  return (
    <div ref={handOffPlayerFocus} className={styles.tail} data-large={large || undefined}>
      <div className={styles.cluster}>
        <span ref={handOffPlayerFocus} className={styles.slot}>
          <OutputDeviceButton large={large} />
        </span>
        <div ref={handOffPlayerFocus} className={styles.volume}>
          <VolumeSlider
            sender={sender}
            scale={scale}
            variant="bar"
            large={large}
            keyAttributes={VOLUME_SLIDER_FOCUS}
          />
        </div>
      </div>
      <div className={styles.cluster}>
        <LargePlayerKeysContext value={Boolean(large)}>{videoEntry}</LargePlayerKeysContext>
        <DesktopLyricsKey large={large} />
        {children}
      </div>
    </div>
  );
}
