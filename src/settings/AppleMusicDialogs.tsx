import {
  Body1,
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Field,
  Input,
  Spinner,
} from '@fluentui/react-components';
import { ShieldError16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { ReasonTooltip } from '../kit/ReasonTooltip.tsx';
import { useService } from '../kit/useService.ts';
import { Dialog, useDialogExit } from '../motion/Surfaces.tsx';
import {
  appleMusicKey,
  type AppleDeviceSlot,
  type AppleDeviceSlots,
} from '../playback/appleMusic.ts';
import { MusicClientError } from '../playback/musicClient.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import styles from './AppleMusicDialogs.module.css';
import { FACT_GAP } from '../kit/factGap.ts';

function signInErrorKey(error: unknown): MessageKey {
  if (error instanceof MusicClientError) {
    if (error.code === 'license-refused') return 'online.apple.deviceLimit';
    if (error.code === 'terms-required') return 'online.apple.termsRequired';
    if (error.code === 'settings-unavailable') return 'online.apple.vaultUnavailable';
    if (error.code === 'timeout') return 'online.apple.signInTimeout';
    if (error.code === 'authentication') return 'online.apple.invalidCredentials';
    if (error.code === 'rate-limited') return 'online.apple.signInRateLimited';
  }
  return 'online.apple.signInFailed';
}

/** 授权设备读取或移除失败的原因，`reauth` 是 Apple 要求重新登录 */
type SlotFailure = 'failed' | 'reauth';

const slotFailure = (error: unknown): SlotFailure =>
  error instanceof MusicClientError && error.code === 'reauth-required' ? 'reauth' : 'failed';

/** 原生 Apple ID 与密码登录对话框，按需切入 6 位双重认证步骤 */
export function AppleSignInDialog({
  onClose,
  onSignedIn,
}: {
  readonly onClose: () => void;
  readonly onSignedIn: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const apple = useService(appleMusicKey);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginId, setLoginId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const activeLoginId = useRef<string | null>(null);
  const codeInput = useRef<HTMLInputElement | null>(null);
  const exit = useDialogExit(onClose);

  useEffect(() => {
    if (loginId) codeInput.current?.focus();
  }, [loginId]);

  const dismiss = useCallback(() => {
    attempt.current?.abort();
    const pendingId = activeLoginId.current;
    activeLoginId.current = null;
    if (pendingId) void apple.loginCancel(pendingId);
    setPassword('');
    setCode('');
    exit.close();
  }, [apple, exit]);

  useEffect(
    () => () => {
      attempt.current?.abort();
      const pendingId = activeLoginId.current;
      activeLoginId.current = null;
      if (pendingId) void apple.loginCancel(pendingId);
    },
    [apple],
  );

  const normalizedCode = code.replace(/[\s-]/g, '');
  const codeReady = /^\d{6}$/.test(normalizedCode);

  const submitCredentials = async () => {
    if (busy || !username.trim() || !password) return;
    const controller = new AbortController();
    attempt.current?.abort();
    attempt.current = controller;
    setBusy(true);
    setErrorKey(null);
    try {
      const result = await apple.loginStart(username.trim(), password, controller.signal);
      if (controller.signal.aborted) return;
      if (result.status === 'signed-in') {
        setPassword('');
        activeLoginId.current = null;
        onSignedIn();
        exit.close();
        return;
      }
      if (result.status === 'needs-2fa') {
        setPassword('');
        setCode('');
        activeLoginId.current = result.loginId;
        setLoginId(result.loginId);
        return;
      }
      setErrorKey('online.apple.invalidCredentials');
    } catch (error) {
      if (!controller.signal.aborted) setErrorKey(signInErrorKey(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const endVerification = () => {
    activeLoginId.current = null;
    setLoginId(null);
    setCode('');
  };

  const submitCode = async () => {
    if (busy || !loginId || !codeReady) return;
    const controller = new AbortController();
    attempt.current?.abort();
    attempt.current = controller;
    setBusy(true);
    setErrorKey(null);
    try {
      const result = await apple.login2FA(loginId, normalizedCode, controller.signal);
      if (controller.signal.aborted) return;
      if (result.status === 'signed-in') {
        activeLoginId.current = null;
        setCode('');
        onSignedIn();
        exit.close();
        return;
      }
      if (result.status === 'invalid-2fa') {
        activeLoginId.current = result.loginId;
        setLoginId(result.loginId);
        setCode('');
        setErrorKey('online.apple.invalidTwoFactor');
        return;
      }
      endVerification();
      setErrorKey(
        result.status === 'session-expired'
          ? 'online.apple.sessionExpired'
          : 'online.apple.invalidCredentials',
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      // 登录库已结束这次双重认证，处理设备名额或服务条款后需重新登录
      if (
        error instanceof MusicClientError &&
        (error.code === 'license-refused' || error.code === 'terms-required')
      )
        endVerification();
      setErrorKey(signInErrorKey(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const inTwoFactor = loginId !== null;
  const canSubmit = inTwoFactor ? codeReady : Boolean(username.trim() && password);

  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, data) => !data.open && dismiss()}
    >
      <DialogSurface>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void (inTwoFactor ? submitCode() : submitCredentials());
          }}
        >
          <DialogBody>
            <DialogTitle>
              {t(inTwoFactor ? 'online.apple.twoFactorTitle' : 'online.apple.signInTitle')}
            </DialogTitle>
            <DialogContent className={styles.form}>
              {inTwoFactor ? (
                <>
                  <Body1>{t('online.apple.twoFactorPrompt')}</Body1>
                  <Field
                    label={t('online.apple.twoFactorCode')}
                    validationMessage={errorKey ? t(errorKey) : undefined}
                  >
                    <Input
                      ref={codeInput}
                      className={controls.field}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      value={code}
                      disabled={busy}
                      onChange={(_, data) => {
                        setCode(data.value);
                        setErrorKey(null);
                      }}
                    />
                  </Field>
                </>
              ) : (
                <>
                  <Field label={t('online.apple.appleId')}>
                    <Input
                      className={controls.field}
                      type="email"
                      autoComplete="username"
                      value={username}
                      disabled={busy}
                      onChange={(_, data) => {
                        setUsername(data.value);
                        setErrorKey(null);
                      }}
                    />
                  </Field>
                  <Field
                    label={t('online.apple.password')}
                    validationMessage={errorKey ? t(errorKey) : undefined}
                  >
                    <Input
                      className={controls.field}
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      disabled={busy}
                      onChange={(_, data) => {
                        setPassword(data.value);
                        setErrorKey(null);
                      }}
                    />
                  </Field>
                  <span className={styles.note}>
                    <ShieldError16Regular className={styles.noteIcon} aria-hidden />
                    <span>{t('online.apple.signInNote')}</span>
                  </span>
                </>
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                type="submit"
                disabled={!canSubmit}
                disabledFocusable={busy}
                icon={busy ? <Spinner size="tiny" /> : undefined}
              >
                {t(inTwoFactor ? 'online.apple.verify' : 'online.signIn')}
              </Button>
              <Button type="button" className={controls.field} onClick={dismiss}>
                {t('common.cancel')}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** 展示当前 Apple ID 已占用的授权设备名额并允许解绑未锁定的设备 */
export function AppleDeviceSlotsDialog({
  onClose,
  onCurrentRemoved,
  onSignIn,
}: {
  readonly onClose: () => void;
  readonly onCurrentRemoved: () => void;
  /** 本对话框收起后打开登录框 */
  readonly onSignIn: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const apple = useService(appleMusicKey);
  const signInNext = useRef(false);
  const exit = useDialogExit(() => {
    onClose();
    if (signInNext.current) onSignIn();
  });
  const [data, setData] = useState<AppleDeviceSlots | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<SlotFailure | null>(null);
  const [confirmGuid, setConfirmGuid] = useState<string | null>(null);
  const [removingGuid, setRemovingGuid] = useState<string | null>(null);
  const [removeFailure, setRemoveFailure] = useState<SlotFailure | null>(null);
  const loader = useRef<AbortController | null>(null);
  const needsSignIn = loadFailure === 'reauth' || removeFailure === 'reauth';
  const loadError =
    loadFailure &&
    t(loadFailure === 'reauth' ? 'online.apple.devicesReauth' : 'online.apple.devicesLoadFailed');
  const removeError =
    removeFailure &&
    t(
      removeFailure === 'reauth'
        ? 'online.apple.deviceRemoveReauth'
        : 'online.apple.deviceRemoveFailed',
    );

  const load = useCallback(() => {
    const controller = new AbortController();
    loader.current?.abort();
    loader.current = controller;
    setLoading(true);
    setLoadFailure(null);
    setRemoveFailure(null);
    apple
      .deviceSlots(controller.signal)
      .then(
        (next) => {
          if (controller.signal.aborted) return;
          setData(next);
          setConfirmGuid(null);
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setLoadFailure(slotFailure(error));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }, [apple]);

  useEffect(() => {
    load();
    return () => loader.current?.abort();
  }, [load]);

  const remove = async (slot: AppleDeviceSlot) => {
    const controller = new AbortController();
    loader.current?.abort();
    loader.current = controller;
    setRemovingGuid(slot.guid);
    setRemoveFailure(null);
    try {
      await apple.removeDeviceSlot(slot.guid, controller.signal);
      if (controller.signal.aborted) return;
      setConfirmGuid(null);
      if (slot.isCurrentDevice) onCurrentRemoved();
      load();
    } catch (error) {
      if (!controller.signal.aborted) setRemoveFailure(slotFailure(error));
    } finally {
      if (!controller.signal.aborted) setRemovingGuid(null);
    }
  };

  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, state) => !state.open && exit.close()}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('online.apple.devicesTitle')}</DialogTitle>
          <DialogContent className={styles.form}>
            {loading && !data ? (
              <div className={styles.loading}>
                <Spinner size="small" label={t('album.loading')} />
              </div>
            ) : loadError && !data ? (
              <span className={styles.error} role="status">
                {loadError}
              </span>
            ) : data ? (
              <>
                <span className={data.atLimit ? styles.summaryLimit : styles.summary}>
                  {t(data.atLimit ? 'online.apple.devicesAtLimit' : 'online.apple.devicesSummary', {
                    total: data.total,
                    limit: data.limit,
                  })}
                </span>
                {loadError && (
                  <span className={styles.error} role="status">
                    {loadError}
                  </span>
                )}
                {removeError && (
                  <span className={styles.error} role="status">
                    {removeError}
                  </span>
                )}
                {data.slots.length === 0 ? (
                  <div className={styles.empty}>{t('online.apple.devicesEmpty')}</div>
                ) : (
                  <div className={styles.list}>
                    {data.slots.map((slot) => {
                      const meta = [slot.productName, slot.registerDate]
                        .filter(Boolean)
                        .join(FACT_GAP);
                      const confirming = confirmGuid === slot.guid;
                      const removing = removingGuid === slot.guid;
                      const lockDays = /^\d+/.exec(slot.daysRemaining.trim())?.[0];
                      const lockReason = slot.removable
                        ? undefined
                        : lockDays
                          ? t('online.apple.deviceLockedDays', { days: lockDays })
                          : t('online.apple.deviceLocked');
                      return (
                        <div key={slot.guid} className={styles.row} data-apple-slot={slot.guid}>
                          <div className={styles.deviceInfo}>
                            <div className={styles.deviceNameRow}>
                              <span className={styles.deviceName}>
                                {slot.deviceName || t('online.apple.deviceUnnamed')}
                              </span>
                              {slot.isCurrentDevice && (
                                <span className={styles.currentTag}>
                                  {t('online.apple.deviceCurrent')}
                                </span>
                              )}
                            </div>
                            {meta && <span className={styles.deviceMeta}>{meta}</span>}
                          </div>
                          <div className={styles.rowActions}>
                            {confirming ? (
                              <>
                                <Button
                                  appearance="primary"
                                  size="small"
                                  disabledFocusable={removing}
                                  icon={removing ? <Spinner size="tiny" /> : undefined}
                                  onClick={() => void remove(slot)}
                                >
                                  {t('online.apple.deviceRemoveConfirm')}
                                </Button>
                                <Button
                                  type="button"
                                  className={controls.field}
                                  size="small"
                                  autoFocus
                                  disabled={removing}
                                  onClick={() => setConfirmGuid(null)}
                                >
                                  {t('common.cancel')}
                                </Button>
                              </>
                            ) : (
                              <ReasonTooltip reason={lockReason}>
                                <Button
                                  className={controls.field}
                                  size="small"
                                  disabledFocusable={!slot.removable || removingGuid !== null}
                                  onClick={() => {
                                    setRemoveFailure(null);
                                    setConfirmGuid(slot.guid);
                                  }}
                                >
                                  {t('online.apple.deviceRemove')}
                                </Button>
                              </ReasonTooltip>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : null}
          </DialogContent>
          <DialogActions>
            {needsSignIn ? (
              <Button
                className={controls.field}
                onClick={() => {
                  signInNext.current = true;
                  exit.close();
                }}
              >
                {t('info.signInAgain')}
              </Button>
            ) : (
              <Button
                className={controls.field}
                disabledFocusable={loading || removingGuid !== null}
                icon={loading && data ? <Spinner size="tiny" /> : undefined}
                onClick={load}
              >
                {t(loadFailure && !data ? 'album.retry' : 'online.apple.devicesRefresh')}
              </Button>
            )}
            <Button className={controls.field} onClick={exit.close}>
              {t('online.apple.devicesClose')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
