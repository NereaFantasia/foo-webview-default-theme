import {
  Button,
  makeStyles,
  mergeClasses,
  PopoverTrigger,
  tokens,
} from '@fluentui/react-components';
import {
  Alert20Regular,
  ArrowCircleDown20Regular,
  ArrowSync20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef, useState } from 'react';
import {
  INFO_LEVELS,
  infoCenterKey,
  infoKeyAtom,
  infoMessagesAtom,
} from '../../host/infoCenter.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { usePresence } from '../../kit/usePresence.ts';
import { useRetained } from '../../kit/useRetained.ts';
import { useService } from '../../kit/useService.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { Popover } from '../../motion/Surfaces.tsx';
import { DURATION_MS } from '../../motion/timing.ts';
import { useKeyPop } from '../../motion/useKeyPop.ts';
import { BACK_BUTTON, BACK_KEYS } from '../../nav/navCommands.ts';
import { escapeOnOtherSurface } from '../../nav/surfaceFocus.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { PopoverSurface } from '../../theme/PopoverSurface.tsx';
import styles from './InfoCenterButton.module.css';
import { InfoMessages } from './InfoMessages.tsx';
import { infoKeyLabel } from './infoText.ts';

/** 浮层离窗口边至少这么远，CSS 像素 */
const EDGE = 8;
const TRAY_OFFSET = 6;

const useStyles = makeStyles({
  plain: { minWidth: '32px', width: '32px', height: '32px', padding: '0' },
  surface: {
    boxSizing: 'border-box',
    width: '360px',
    maxWidth: `calc(100vw - 2 * ${EDGE}px)`,
    maxHeight: 'calc(100dvh - 80px)',
    overflowY: 'auto',
    padding: '0',
    fontSize: tokens.fontSizeBase300,
  },
});

/**
 * 消息中心的入口，平时不显示，有消息才弹出；看过即可的消息看完就收起，要处理的一直留着。颜色与图标跟着最重要的
 * 那一条。`tray` 时是导航行里单独的圆键，整颗染色；否则是标题栏里的普通图标键，只有图标带颜色
 */
export function InfoCenterButton({
  tray = false,
  className,
}: {
  readonly tray?: boolean;
  readonly className?: string | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const messages = useAtomValueRawSync(infoMessagesAtom);
  const wanted = useAtomValueRawSync(infoKeyAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const service = useService(infoCenterKey);
  const classes = useStyles();
  const keys = useNavKeyStyles();
  const controls = useViewControlStyles();
  const root = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [returningFocus, setReturningFocus] = useState(false);
  const presence = usePresence(wanted || open || returningFocus, reduced ? 0 : DURATION_MS.fast);
  // 收起途中消息可能已经没有了，照最后那一条的样子淡出
  const top = useRetained(messages[0]);
  const level = top && !top.busy ? top.level : 'reminder';
  useKeyPop(root, presence.phase, INFO_LEVELS.indexOf(level));

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) return;
    service.markSeen();
    setReturningFocus(true);
  }
  // 收起浮层后焦点回到键上。键盘停在上面时先留着键，离开后再收；用鼠标的随即收走
  useEffect(() => {
    if (open || !returningFocus) return;
    const timer = setTimeout(() => {
      if (!root.current?.querySelector(':focus-visible')) setReturningFocus(false);
    }, DURATION_MS.fast);
    return () => clearTimeout(timer);
  }, [open, returningFocus]);
  useCommand({
    id: 'infoCenter.close',
    layer: 'overlay',
    keys: [{ key: 'Escape' }, ...BACK_KEYS],
    buttons: [BACK_BUTTON],
    enabled: (input) => open && !escapeOnOtherSurface(input, null),
    run: () => changeOpen(false),
  });
  if (!presence.mounted) return null;

  const label = infoKeyLabel(t, messages);
  let Icon = Alert20Regular;
  if (top?.level === 'update')
    Icon = top.kind === 'updateReady' ? ArrowSync20Regular : ArrowCircleDown20Regular;
  const key = (
    <Popover
      open={open}
      onOpenChange={(_, data) => changeOpen(data.open)}
      trapFocus
      positioning={{
        position: 'below',
        align: 'end',
        autoSize: 'height',
        overflowBoundaryPadding: EDGE,
        offset: { mainAxis: tray ? TRAY_OFFSET : 0 },
      }}
    >
      <PopoverTrigger disableButtonEnhancement>
        <Tooltip content={label} relationship="label">
          <Button
            appearance="subtle"
            className={mergeClasses(controls.icon, tray ? keys.round : classes.plain)}
            icon={<Icon className={styles.glyph} />}
            aria-label={label}
            aria-expanded={open}
            data-info-center-trigger
          />
        </Tooltip>
      </PopoverTrigger>
      <PopoverSurface className={classes.surface} aria-label={t('info.title')} data-info-center>
        <InfoMessages close={() => changeOpen(false)} />
      </PopoverSurface>
    </Popover>
  );
  return (
    <span
      ref={root}
      className={className ? `${styles.root} ${className}` : styles.root}
      data-info-level={level}
      onBlurCapture={(event) => {
        if (!open && !event.currentTarget.contains(event.relatedTarget)) setReturningFocus(false);
      }}
    >
      {tray ? (
        <NavKeyTray round>
          <span className={styles.wash} aria-hidden />
          {key}
        </NavKeyTray>
      ) : (
        key
      )}
    </span>
  );
}
