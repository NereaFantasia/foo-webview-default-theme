import { tokens } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { DESKTOP_LYRICS_SUNG_STEP } from '../../lyrics/desktop/desktopLyrics.ts';
import type {
  DesktopLyricsBackground,
  DesktopLyricsMode,
  DesktopLyricsPalette,
} from '../../lyrics/desktop/desktopLyricsPrefs.ts';
import { accentRampAtom } from '../../theme/accentState.ts';
import { darkTheme } from '../../theme/themes.ts';
import styles from './DesktopLyricsThumb.module.css';

/**
 * 桌面歌词的缩略图：单句一行字加译文，底板贴着文字；多行在当前行上下各有一行淡的，底板铺满
 *
 * 固定采用深色底，保证浅色的字在浅色主题下依然看得清
 */
export function DesktopLyricsThumb({
  mode,
  background,
  palette,
}: {
  readonly mode: DesktopLyricsMode;
  readonly background: DesktopLyricsBackground;
  readonly palette: DesktopLyricsPalette;
}) {
  const ramp = useAtomValueRawSync(accentRampAtom);
  const sung =
    palette === 'follow'
      ? ramp[DESKTOP_LYRICS_SUNG_STEP]
      : palette === 'custom'
        ? tokens.colorPalettePinkBorderActive
        : undefined;
  return (
    <span
      className={styles.root}
      style={{ backgroundColor: darkTheme.colorNeutralBackground4 }}
      data-mode={mode}
      data-background={background}
      data-palette={palette}
    >
      <span className={styles.window}>
        {mode === 'multi' && <span className={styles.rest}>By the long river</span>}
        <span className={styles.main}>
          <span style={sung ? { color: sung } : undefined}>Keep a lantern</span>{' '}
          <span className={styles.unsung}>burning</span>
        </span>
        <span className={styles.sub}>请在窗边留一盏灯</span>
        {mode === 'multi' && <span className={styles.rest}>Until the morning</span>}
      </span>
      {palette === 'custom' && <span className={styles.dot} />}
    </span>
  );
}
