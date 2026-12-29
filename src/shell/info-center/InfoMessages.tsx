import { Button, makeStyles, mergeClasses, Spinner, tokens } from '@fluentui/react-components';
import { ArrowCircleDown16Filled, ArrowSyncCircle16Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef } from 'react';
import {
  infoCenterKey,
  infoMessagesAtom,
  REMINDER_KINDS,
  type InfoMessage,
} from '../../host/infoCenter.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { focusLost } from '../../kit/focusLost.ts';
import { NoticeIcon } from '../../kit/NoticeIcon.tsx';
import { useService } from '../../kit/useService.ts';
import { useArrivalMotion } from '../../motion/useArrivalMotion.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { infoDetail, infoTitle } from './infoText.ts';
import styles from './InfoMessages.module.css';
import { useInfoActions } from './useInfoActions.ts';

const useStyles = makeStyles({
  action: { minWidth: 'auto' },
  // 没有底色的文字键：文字的右缘与行间细线的右端齐平，单独一个时左缘与说明齐平
  dismiss: {
    minWidth: 'auto',
    marginLeft: 'auto',
    marginRight: `calc(-1 * ${tokens.spacingHorizontalS})`,
    color: tokens.colorNeutralForeground2,
    ':first-child': { marginLeft: `calc(-1 * ${tokens.spacingHorizontalS})` },
  },
});

function MessageIcon({ kind, level, busy }: InfoMessage) {
  if (busy) return <Spinner size="extra-tiny" aria-hidden />;
  if (kind === 'updateReady') return <ArrowSyncCircle16Filled className={styles.accent} />;
  if (level === 'update') return <ArrowCircleDown16Filled className={styles.accent} />;
  return (
    <NoticeIcon intent={level === 'blocking' ? 'error' : level === 'warning' ? level : 'info'} />
  );
}

function MessageRow({
  message,
  actionsOf,
  close,
}: {
  readonly message: InfoMessage;
  readonly actionsOf: ReturnType<typeof useInfoActions>;
  readonly close: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(infoCenterKey);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const { kind, level, busy, failed } = message;
  const detail = infoDetail(t, message);
  const dismissible = REMINDER_KINDS.find((item) => item === kind);
  const actions = actionsOf(kind);
  return (
    <li className={styles.row} data-info-kind={kind} data-level={level} data-busy={busy}>
      <span className={styles.icon}>
        <MessageIcon {...message} />
      </span>
      <div className={styles.body}>
        <strong className={styles.title}>{infoTitle(t, message)}</strong>
        {detail && (
          <p className={styles.detail} data-failed={failed}>
            {detail}
          </p>
        )}
        {(actions.length > 0 || dismissible) && (
          <div className={styles.actions}>
            {actions.map(({ label, primary, leaves, run }) => (
              <Button
                key={label}
                size="small"
                appearance={primary ? 'primary' : 'secondary'}
                className={mergeClasses(!primary && controls.field, classes.action)}
                // 进行中仍能接焦点，刚按过的键不丢焦点
                disabledFocusable={busy && !leaves}
                onClick={() => {
                  if (leaves) close();
                  run();
                }}
              >
                {t(label)}
              </Button>
            ))}
            {dismissible && (
              <Button
                size="small"
                appearance="subtle"
                className={mergeClasses(controls.icon, classes.dismiss)}
                onClick={() => service.dismissReminder(dismissible)}
              >
                {t('info.dismiss')}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** 浮层里的内容。一条解决后随即去掉，下面的平移补上 */
export function InfoMessages({ close }: { readonly close: () => void }) {
  const t = useAtomValueRawSync(translateAtom);
  const messages = useAtomValueRawSync(infoMessagesAtom);
  const actionsOf = useInfoActions();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useArrivalMotion(list, 'li');
  // 焦点所在的那一条去掉后，焦点接到标题上，不掉出浮层
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (mounted.current && focusLost()) heading.current?.focus({ preventScroll: true });
    mounted.current = true;
  }, [messages]);
  return (
    <>
      <h2 ref={heading} tabIndex={-1} className={styles.heading}>
        {t('info.title')}
      </h2>
      <ul ref={list} className={styles.list} role="list">
        {messages.map((message) => (
          <MessageRow key={message.kind} message={message} actionsOf={actionsOf} close={close} />
        ))}
      </ul>
      {messages.length === 0 && <p className={styles.empty}>{t('info.empty')}</p>}
    </>
  );
}
