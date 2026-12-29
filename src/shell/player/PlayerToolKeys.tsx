import { mergeClasses, Button, makeStyles } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { PictureInPicture20Regular, Tv20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { miniWindowAtom, miniWindowKey } from '../../host/miniWindow.ts';
import { windowShellAtom } from '../../host/windowShell.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { roleVar } from '../../theme/roles.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';
import { handOffPlayerFocus, PLAYER_KEY_ATTR } from '../../playback/controls/playerFocus.ts';
import { useOpenNowPlaying } from './now-playing/useOpenNowPlaying.ts';
import styles from './PlayerToolKeys.module.css';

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
});

interface ToolKeyProps {
  /** 宽 28，放进胶囊这类按 28 宽排键的地方 */
  readonly narrow?: boolean;
  /** 底部通栏与大档胶囊里的键：图标放大、颜色提亮（`usePlayerKeyStyles`） */
  readonly large?: boolean;
}

/** 迷你播放器键：把主窗口缩成迷你播放器。宿主窗口未连接或正在切换时置灰 */
export function MiniKey({ narrow = false, large = false }: ToolKeyProps) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const mini = useService(miniWindowKey);
  const { busy } = useAtomValueRawSync(miniWindowAtom);
  const { status } = useAtomValueRawSync(windowShellAtom);
  const classes = useStyles();
  const keys = usePlayerKeyStyles();
  return (
    <span ref={handOffPlayerFocus} className={styles.slot}>
      <Tooltip content={t('player.miniPlayer')} relationship="label">
        <Button
          appearance="subtle"
          className={mergeClasses(
            classes.key,
            narrow && classes.narrow,
            large && keys.large,
            viewControls.icon,
          )}
          icon={<PictureInPicture20Regular />}
          disabled={busy || status !== 'connected'}
          onClick={() => void mini.enter()}
          {...{ [PLAYER_KEY_ATTR]: 'mini' }}
        />
      </Tooltip>
    </span>
  );
}

/** 沉浸键：与封面一样进入沉浸视图，未连接宿主时置灰 */
export function ImmersiveKey({ narrow = false, large = false }: ToolKeyProps) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const open = useOpenNowPlaying();
  const classes = useStyles();
  const keys = usePlayerKeyStyles();
  return (
    <span ref={handOffPlayerFocus} className={styles.slot}>
      <Tooltip content={t('player.immersive')} relationship="label">
        <Button
          appearance="subtle"
          className={mergeClasses(
            classes.key,
            narrow && classes.narrow,
            large && keys.large,
            viewControls.icon,
          )}
          icon={<Tv20Regular />}
          disabled={!open}
          onClick={open ?? undefined}
          {...{ [PLAYER_KEY_ATTR]: 'immersive' }}
        />
      </Tooltip>
    </span>
  );
}
