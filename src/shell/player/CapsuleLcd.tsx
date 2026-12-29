import { mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { sidebarViewAtom } from '../../nav/sidebar/sidebarView.ts';
import { SeekLyricsPopover } from '../../lyrics/SeekLyrics.tsx';
import { SeekBar, type SeekBarProps } from '../../playback/seek/SeekBar.tsx';
import { seekDecorAtom } from '../../playback/seek/seekDecor.ts';
import type { PlayerBarSize } from '../../theme/playerBarStyle.ts';
import { CapsuleTail } from './CapsuleTail.tsx';
import styles from './CapsuleLcd.module.css';
import { NowPlayingLcd } from './now-playing/NowPlayingLcd.tsx';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import { SEEK_FOCUS } from '../../playback/controls/playerFocus.ts';
import capsuleStyles from './PlayerCapsule.module.css';
import { useCapsuleTint } from '../../theme/usePlayerTint.ts';

export interface CapsuleLcdProps {
  readonly size: Exclude<PlayerBarSize, 'large'>;
  readonly visible: boolean;
  /** 随视频画面上的控件闲置淡出，见 `capsuleIdleAtom` */
  readonly autoHidden: boolean;
  readonly attach: (node: HTMLDivElement | null) => (() => void) | undefined;
}

/**
 * LCD 样式的胶囊，只有中、小档：矩形外框（圆角取浮层档，内边距 8），左边是播放控制组，中间一条显示屏
 * （`NowPlayingLcd`，圆角取控件档）落在外框正中，右边是工具（`CapsuleTail`），三列的版式同经典大档（`CapsuleRect`）。
 * 两档的按钮一样多：控制组五个键，键宽 28。显示屏自带 ⋯、星级与悬停寻轨态，栏上不再放这些
 *
 * - 中档高 72。独立进度线（`SeekBar`，无手柄、不写时间）骑在外框上沿；控制组、显示屏与工具同一行齐平，
 *   显示屏只高到容下曲名与署名两行（48），里面不画进度线
 * - 小档高 60，显示屏高 44，进度线留在显示屏里
 *
 * 内容卡窄于矩形版式的下限时主窗改用药丸（`CapsuleClassic`）
 */
export function CapsuleLcd({ size, visible, autoHidden, attach }: CapsuleLcdProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { tier } = useAtomValueRawSync(sidebarViewAtom);
  const medium = size === 'medium';
  const decor = useAtomValueRawSync(seekDecorAtom);
  const tint = useCapsuleTint();
  const preview: NonNullable<SeekBarProps['preview']> = (target) => (
    <SeekLyricsPopover target={target} />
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
      data-skin="lcd"
      data-size={size}
      data-tier={tier}
      style={tint.style}
    >
      {medium && (
        <div className={styles.topline}>
          <SeekBar interactive thickness={3} {...SEEK_FOCUS} {...(decor ?? { preview })} />
        </div>
      )}
      <div className={styles.side}>
        <PlaybackControls />
      </div>
      <NowPlayingLcd size={size} fill nested progress={!medium} />
      <CapsuleTail />
    </div>
  );
}
