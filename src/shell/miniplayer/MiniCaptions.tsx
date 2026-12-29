import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  ArrowMaximize16Regular,
  ArrowMinimize16Regular,
  CommentText16Filled,
  CommentText16Regular,
  Dismiss16Regular,
  FullScreenMaximize16Regular,
  FullScreenMinimize16Regular,
  History16Filled,
  History16Regular,
  MusicNote2Play20Filled,
  MusicNote2Play20Regular,
  Pin16Filled,
  Pin16Regular,
  Subtract16Regular,
  TextBulletList16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement } from 'react';
import {
  miniCoverFormAtom,
  miniPageAtom,
  miniPanelOriginAtom,
  type MiniPlayerForm,
} from '../../host/miniPlayerPrefs.ts';
import { miniWindowAtom, miniWindowKey } from '../../host/miniWindow.ts';
import { windowShellKey } from '../../host/windowShell.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { TRAY_KEY_STATES, TRAY_SURFACE } from '../../theme/keyTray.ts';
import { useMiniTint } from './MiniLight.tsx';
import styles from './MiniPlayer.module.css';

const useStyles = makeStyles({
  tray: {
    '@media (forced-colors: none)': { ...TRAY_SURFACE, backgroundColor: 'var(--caption-fill)' },
  },
  key: {
    minWidth: 'var(--caption-key, 28px)',
    width: 'var(--caption-key, 28px)',
    height: '24px',
    padding: '0',
    borderRadius: tokens.borderRadiusCircular,
    '& svg': { width: '16px', height: '16px' },
    '@media (forced-colors: none)': TRAY_KEY_STATES,
  },
});

function Caption({
  label,
  icon,
  onClick,
  disabled,
  pressed,
}: {
  readonly label: string;
  readonly icon: ReactElement;
  readonly onClick: () => void;
  readonly disabled: boolean;
  readonly pressed?: boolean;
}) {
  const classes = useStyles();
  const viewControls = useViewControlStyles();
  return (
    <Tooltip content={label} relationship="label">
      <Button
        appearance="subtle"
        className={mergeClasses(viewControls.icon, classes.key)}
        icon={icon}
        disabled={disabled}
        aria-pressed={pressed}
        onClick={onClick}
      />
    </Tooltip>
  );
}

/**
 * 右上角的窗口键，平时透明，指针在播放器上或焦点进来时浮现。细线左边切换形态：展开歌词与队列，换成上次用的封面态，
 * 封面态收起或展开控件，收起封面回到紧凑态，收起歌词与队列回到展开之前的形态；右边是置顶、最小化与关闭，关闭即回到完整界面
 */
export function MiniCaptions({ form }: { readonly form: MiniPlayerForm }) {
  const t = useAtomValueRawSync(translateAtom);
  const { pinned, busy } = useAtomValueRawSync(miniWindowAtom);
  const coverForm = useAtomValueRawSync(miniCoverFormAtom);
  const origin = useAtomValueRawSync(miniPanelOriginAtom);
  const mini = useService(miniWindowKey);
  const windowShell = useService(windowShellKey);
  const classes = useStyles();
  const tint = useMiniTint();
  const covered = form === 'framed' || form === 'bleed';
  return (
    <div
      className={mergeClasses(styles.captions, classes.tray)}
      style={tint}
      role="group"
      aria-label={t('mini.windowControls')}
    >
      {form !== 'panel' && (
        <Caption
          label={t('mini.openPanel')}
          icon={<TextBulletList16Regular />}
          disabled={busy}
          onClick={() => void mini.setForm('panel')}
        />
      )}
      {covered && (
        <Caption
          label={t(form === 'framed' ? 'mini.collapseControls' : 'mini.expandControls')}
          icon={
            form === 'framed' ? <FullScreenMinimize16Regular /> : <FullScreenMaximize16Regular />
          }
          disabled={busy}
          onClick={() => void mini.setForm(form === 'framed' ? 'bleed' : 'framed')}
        />
      )}
      {form === 'compact' && (
        <Caption
          label={t('mini.expandCover')}
          icon={<ArrowMaximize16Regular />}
          disabled={busy}
          onClick={() => void mini.setForm(coverForm)}
        />
      )}
      {form !== 'compact' && (
        <Caption
          label={t(covered ? 'mini.collapseCover' : 'mini.closePanel')}
          icon={<ArrowMinimize16Regular />}
          disabled={busy}
          onClick={() => void mini.setForm(covered ? 'compact' : origin)}
        />
      )}
      <span className={styles.split} aria-hidden />
      <Caption
        label={t(pinned ? 'mini.unpin' : 'mini.pin')}
        icon={pinned ? <Pin16Filled /> : <Pin16Regular />}
        disabled={busy}
        pressed={pinned}
        onClick={() => void mini.togglePin()}
      />
      <Caption
        label={t('window.minimize')}
        icon={<Subtract16Regular />}
        disabled={busy}
        onClick={() => void windowShell.minimize()}
      />
      <Caption
        label={t('mini.close')}
        icon={<Dismiss16Regular />}
        disabled={busy}
        onClick={() => void mini.leave()}
      />
    </div>
  );
}

const PAGES = [
  ['lyrics', 'rightCard.page.lyrics', <CommentText16Regular />, <CommentText16Filled />],
  ['queue', 'rightCard.page.queue', <MusicNote2Play20Regular />, <MusicNote2Play20Filled />],
  ['history', 'queue.review.title', <History16Regular />, <History16Filled />],
] as const;

/**
 * 展开后换页的三枚键，正显示的那一页亮着。与窗口键一样平时透明，单独成一组，浮在内容区下沿正中：
 * 列表与歌词在那里渐隐，不挡住节头
 */
export function MiniPageKeys() {
  const t = useAtomValueRawSync(translateAtom);
  const { busy } = useAtomValueRawSync(miniWindowAtom);
  const page = useAtomValueRawSync(miniPageAtom);
  const mini = useService(miniWindowKey);
  const classes = useStyles();
  const tint = useMiniTint();
  return (
    <div
      className={mergeClasses(styles.pages, classes.tray)}
      style={tint}
      role="group"
      aria-label={t('mini.openPanel')}
      data-mini-part="side"
    >
      {PAGES.map(([value, label, icon, filled]) => (
        <Caption
          key={value}
          label={t(label)}
          icon={page === value ? filled : icon}
          disabled={busy}
          pressed={page === value}
          onClick={() => mini.setPage(value)}
        />
      ))}
    </div>
  );
}
