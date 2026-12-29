import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { SeekLyricsPopover } from '../../lyrics/SeekLyrics.tsx';
import { sidebarViewAtom } from '../../nav/sidebar/sidebarView.ts';
import { SeekBar, type SeekBarProps } from '../../playback/seek/SeekBar.tsx';
import { seekDecorAtom } from '../../playback/seek/seekDecor.ts';
import type { PlayerBarSize } from '../../theme/playerBarStyle.ts';
import { NowPlayingLcd } from './now-playing/NowPlayingLcd.tsx';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import { PlayerBarTail } from './PlayerBarTail.tsx';
import { handOffPlayerFocus, SEEK_FOCUS } from '../../playback/controls/playerFocus.ts';
import styles from './PlayerBarLcd.module.css';

export interface PlayerBarLcdProps {
  /** 档位：栏高 88、56，显示屏高 48、44；大档不用 LCD，按中档排。缺省中档 */
  readonly size?: PlayerBarSize;
}

/**
 * 底部通栏（LCD 样式，中、小档）：位于窗口最下方，直接放在窗口材质上。三列：左边播放控制组，正中是显示屏
 * （`NowPlayingLcd`，在窗口居中，星级在它里面），右边是工具（`PlayerBarTail`）。显示屏的宽度随两侧余下的空间，
 * 不超过档位的固定宽度。两档的按钮一样多：控制组五个键，键宽 28；工具是完整的一组
 *
 * 中档分两行：上面一行是贯穿全宽的独立进度条（无手柄，两端写已播与总长），下面一行是控制组、显示屏与工具，
 * 显示屏只高到容下曲名与署名两行，里面不画进度线。小档只有一行，进度线留在显示屏里。
 * 两档的显示屏都取主题色，与标题栏里的显示屏同一套样式
 *
 * 只用于窗口 ≥ 1008：更窄时两侧放不下控制与工具，主窗改用经典样式（`resolvePlayerLayout`）
 */
export function PlayerBarLcd({ size = 'medium' }: PlayerBarLcdProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { tier } = useAtomValueRawSync(sidebarViewAtom);
  const medium = size !== 'small';
  const decor = useAtomValueRawSync(seekDecorAtom);
  const preview: NonNullable<SeekBarProps['preview']> = (target) => (
    <SeekLyricsPopover target={target} />
  );
  return (
    <section
      ref={handOffPlayerFocus}
      className={styles.root}
      aria-label={t('player.bar')}
      data-player-bar
      data-skin="lcd"
      data-size={medium ? 'medium' : 'small'}
      data-tier={tier}
    >
      {medium && (
        <div className={styles.progress}>
          <SeekBar
            interactive
            thickness={4}
            thumb={false}
            clock
            {...SEEK_FOCUS}
            {...(decor ?? { preview })}
          />
        </div>
      )}
      <div className={styles.controls}>
        <PlaybackControls />
      </div>
      <NowPlayingLcd size={medium ? 'medium' : 'small'} fill progress={!medium} tinted />
      <PlayerBarTail tier={tier} />
    </section>
  );
}
