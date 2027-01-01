import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  makeStyles,
  mergeClasses,
  Spinner,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  CheckmarkCircle16Filled,
  Circle16Regular,
  Subtract16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useSetAtom, useStore } from 'jotai/react';
import { useEffect, useId, useLayoutEffect } from 'react';
import { windowShellKey } from '../host/windowShell.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { briefNoticeAtom } from '../kit/briefNotice.ts';
import { ProgressBar } from '../kit/ProgressBar.tsx';
import { useRetained } from '../kit/useRetained.ts';
import { useService } from '../kit/useService.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { mainHistoryAtom } from '../nav/navHistory.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { pluginUpdaterKey } from '../update/pluginUpdater.ts';
import { amountText } from '../update/progressText.ts';
import { leavable, type RelayStatus } from '../update/updateRelay.ts';
import { updaterKey } from '../update/updater.ts';
import { relayFraction, relaySteps } from './relaySteps.ts';
import styles from './UpdateRelay.module.css';

// 与 `CaptionButtons` 的键同宽，高度取标题栏的常规高度
const useStyles = makeStyles({
  minimize: { minWidth: '46px', width: '46px', height: '48px', borderRadius: '0' },
});

const STATE_ICONS = {
  done: <CheckmarkCircle16Filled className={styles.finished} />,
  active: <Spinner size="extra-tiny" aria-hidden />,
  waiting: <Circle16Regular className={styles.waiting} />,
} as const;

/**
 * 盖住整个窗口的更新进度。用原生的模态对话框：它画在浏览器的顶层，之后弹出的菜单、对话框与通知都在它
 * 下面，也接不到焦点与指针。窗口三键随之藏起，只留最小化；系统的关闭途径仍可用
 */
function RelayOverlay({ relay }: { readonly relay: Extract<RelayStatus, { phase: 'running' }> }) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const service = useService(pluginUpdaterKey);
  const component = useAtomValueRawSync(service.status);
  const theme = useAtomValueRawSync(useService(updaterKey).status);
  const windowShell = useService(windowShellKey);
  const controls = useViewControlStyles();
  const classes = useStyles();
  const store = useStore();
  const titleId = useId();
  const steps = relaySteps(t, relay, theme, component);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-update-relay', true);
    return () => root.removeAttribute('data-update-relay');
  }, []);
  useEffect(() => {
    windowShell.coverMaximizeButton(true);
    // 沉浸视图开着时也要求盖住，留给它自己撤
    return () =>
      windowShell.coverMaximizeButton(store.get(mainHistoryAtom).place.id === 'nowPlaying');
  }, [store, windowShell]);
  return (
    <dialog
      ref={(node) => {
        if (!node || node.open) return;
        node.showModal();
        // 缺省落在第一个键上，按一下空格就会最小化
        node.focus();
      }}
      className={styles.root}
      tabIndex={-1}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        // 不让 Esc 关掉，也不让页面的快捷键收到按键
        if (event.key === 'Escape') event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className={styles.minimize}>
        <Button
          appearance="subtle"
          className={mergeClasses(classes.minimize, controls.icon)}
          icon={<Subtract16Regular />}
          aria-label={t('window.minimize')}
          data-press="off"
          onClick={() => void windowShell.minimize()}
        />
      </div>
      <div className={styles.card}>
        <h2 id={titleId} className={styles.title}>
          {t('update.relayRunning', { version: relay.target })}
        </h2>
        {relay.done.length > 0 && (
          <p className={styles.history}>
            {t('update.relayFinished', {
              steps: relay.done
                .map(({ kind, version }) =>
                  t(kind === 'theme' ? 'update.partTheme' : 'update.partComponent', { version }),
                )
                .join(' → '),
            })}
          </p>
        )}
        <ProgressBar aria-labelledby={titleId} value={relayFraction(steps)} />
        <ol className={styles.steps}>
          {steps.map((step) => (
            <li
              key={step.id}
              data-state={step.state}
              aria-current={step.state === 'active' ? 'step' : undefined}
            >
              {STATE_ICONS[step.state]}
              <span>{step.label}</span>
              <span className={styles.amount}>
                {step.progress?.total ? amountText(locale, step.progress, !!step.bytes) : null}
              </span>
            </li>
          ))}
        </ol>
        <div className={styles.footer}>
          {leavable(relay.stage) ? (
            <Button className={controls.field} onClick={service.relay.leave}>
              {t('update.relayLater')}
            </Button>
          ) : (
            relay.stage === 'confirm' && <p role="status">{t('update.relayConfirming')}</p>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** 更新要重启几次时，第一次重启前征求同意 */
function RelayConsent() {
  const t = useAtomValueRawSync(translateAtom);
  const consent = useAtomValueRawSync(useService(updaterKey).consent);
  // 退场动画里标题保持不变
  const latest = useRetained(consent?.latest) ?? '';
  const controls = useViewControlStyles();
  return (
    <Dialog
      open={consent !== null}
      modalType="alert"
      onOpenChange={(_, data) => {
        if (!data.open) consent?.answer(false);
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('update.relayTitle', { version: latest })}</DialogTitle>
          <DialogContent>
            <p>{t('update.relayScope')}</p>
            <p>{t('update.relayRisk')}</p>
          </DialogContent>
          <DialogActions>
            <Button
              appearance="primary"
              icon={<ArrowClockwise16Regular />}
              onClick={() => consent?.answer(true)}
            >
              {t('update.relayStart')}
            </Button>
            <Button
              className={controls.field}
              data-dialog-focus
              onClick={() => consent?.answer(false)}
            >
              {t('common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** 要重启几次的更新：确认框、进行中的遮罩与结束后的提示 */
export function UpdateRelay() {
  const status = useAtomValueRawSync(useService(pluginUpdaterKey).relay.status);
  const setBrief = useSetAtom(briefNoticeAtom);
  useEffect(() => {
    if (status.phase === 'done')
      setBrief({ text: 'update.relayDone', params: { version: status.version } });
    else if (status.phase === 'stopped') setBrief({ text: 'update.relayStopped' });
  }, [status, setBrief]);
  return (
    <>
      <RelayConsent />
      {status.phase === 'running' && <RelayOverlay relay={status} />}
    </>
  );
}
