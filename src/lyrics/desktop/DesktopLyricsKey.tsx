import { mergeClasses, Button, makeStyles } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { LockClosed12Filled, Subtitles20Filled, Subtitles20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { windowShellAtom } from '../../host/windowShell.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { handOffPlayerFocus, PLAYER_KEY_ATTR } from '../../playback/controls/playerFocus.ts';
import { roleVar } from '../../theme/roles.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';
import { desktopLyricsKey } from './desktopLyrics.ts';
import styles from './DesktopLyricsKey.module.css';
import { DesktopLyricsMenu } from './DesktopLyricsMenu.tsx';

// 键 36 × 36 px、图标 20 px（标题栏）；`narrow` 的宽 28，与胶囊里的键同宽；`large` 是底部通栏与大档胶囊的键
const useStyles = makeStyles({
  key: {
    minWidth: '36px',
    width: '36px',
    height: '36px',
    padding: '0',
    color: roleVar('text-secondary'),
  },
  narrow: { minWidth: '28px', width: '28px' },
  on: { color: roleVar('accent'), ':hover': { color: roleVar('accent') } },
});

interface DesktopLyricsKeyProps {
  /** 宽 28，放进胶囊这类按 28 宽排键的地方 */
  readonly narrow?: boolean;
  /** 底部通栏与大档胶囊里的键：图标放大、颜色提亮（`usePlayerKeyStyles`） */
  readonly large?: boolean;
}

/**
 * 桌面歌词键：左键开关桌面歌词，右键打开桌面歌词菜单。开启时用选中底与实心图标，锁定时在图标右下角显示锁形角标。
 * 宿主窗口未连接时置灰
 */
export function DesktopLyricsKey({ narrow = false, large = false }: DesktopLyricsKeyProps) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(desktopLyricsKey);
  const { status: lyrics } = useAtomValueRawSync(service.state);
  const { locked } = useAtomValueRawSync(service.pref);
  const { status } = useAtomValueRawSync(windowShellAtom);
  const classes = useStyles();
  const keys = usePlayerKeyStyles();
  const open = lyrics !== 'closed';
  return (
    <span ref={handOffPlayerFocus} className={styles.slot}>
      <DesktopLyricsMenu openOnContext>
        <Tooltip content={t('desktopLyrics.title')} relationship="label">
          <Button
            appearance="subtle"
            className={mergeClasses(
              classes.key,
              narrow && classes.narrow,
              large && keys.large,
              viewControls.icon,
              open && classes.on,
            )}
            icon={
              <span className={styles['lyrics-icon']}>
                {open ? <Subtitles20Filled /> : <Subtitles20Regular />}
                {open && locked && <LockClosed12Filled className={styles['lyrics-lock']} />}
              </span>
            }
            aria-pressed={open}
            disabled={status !== 'connected'}
            onClick={service.toggle}
            {...{ [PLAYER_KEY_ATTR]: 'desktopLyrics' }}
          />
        </Tooltip>
      </DesktopLyricsMenu>
    </span>
  );
}
