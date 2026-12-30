import {
  Avatar,
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Spinner,
} from '@fluentui/react-components';
import { MusicNote220Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { fadeImageSlot } from '../kit/FadeImage.tsx';
import { useService } from '../kit/useService.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { appleMusicKey } from '../playback/appleMusic.ts';
import { musicStatusKey } from '../playback/musicStatus.ts';
import { statusSource } from '../server/musicProtocol.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { AppleDeviceSlotsDialog, AppleSignInDialog } from './AppleMusicDialogs.tsx';
import { FavoritePlaceRow } from './FavoritePlaceRow.tsx';
import { PlayReportRow } from './PlayReportRow.tsx';
import { SettingsExpander } from './SettingsExpander.tsx';
import styles from './AppleMusicCard.module.css';

/** Apple Music 账号卡：提供原生 Apple ID 登录、授权设备管理与退出登录，未装模块时不显示 */
export function AppleMusicCard() {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const apple = useService(appleMusicKey);
  const status = useService(musicStatusKey);
  const installed = useAtomValueRawSync(apple.installed);
  const account = useAtomValueRawSync(apple.account);
  const state = useAtomValueRawSync(status.state);
  const [signingIn, setSigningIn] = useState(false);
  const [managingDevices, setManagingDevices] = useState(false);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  useEffect(() => apple.refresh(), [apple, installed]);
  if (!installed || account.status === 'unknown') return null;

  const profile = account.status === 'signed-in' ? account.profile : null;
  const source = state.status === 'ready' ? statusSource(state.music, 'am') : undefined;
  const signOut = () => {
    setConfirmingSignOut(false);
    setLeaving(true);
    setSignOutFailed(false);
    apple
      .logout()
      .then(
        () => status.refresh(),
        () => setSignOutFailed(true),
      )
      .finally(() => setLeaving(false));
  };

  const description = signOutFailed
    ? t('online.signOutFailed')
    : profile
      ? t(
          profile.subscribed === null
            ? 'online.signedIn'
            : profile.subscribed
              ? 'online.apple.subscribed'
              : 'online.apple.unsubscribed',
        )
      : t(account.status === 'expired' ? 'online.apple.expired' : 'online.apple.accountDetail');

  return (
    <>
      <div className={styles.account} data-account="am">
        <SettingsExpander
          icon={
            profile?.avatar ? (
              <Avatar size={24} name={profile.name ?? ''} image={fadeImageSlot(profile.avatar)} />
            ) : (
              <MusicNote220Regular />
            )
          }
          title={profile?.name ?? t('online.apple.account')}
          name={t('online.apple.account')}
          description={description}
          error={signOutFailed || account.status === 'expired'}
          control={() =>
            profile ? (
              <div className={styles.actions}>
                <Button
                  className={controls.field}
                  disabled={leaving}
                  onClick={() => setManagingDevices(true)}
                >
                  {t('online.apple.devices')}
                </Button>
                <Button
                  className={controls.field}
                  disabledFocusable={leaving}
                  icon={leaving ? <Spinner size="tiny" /> : undefined}
                  onClick={() => setConfirmingSignOut(true)}
                >
                  {t('online.signOut')}
                </Button>
              </div>
            ) : (
              <Button
                className={controls.field}
                onClick={() => {
                  setSignOutFailed(false);
                  setSigningIn(true);
                }}
              >
                {t('online.signIn')}
              </Button>
            )
          }
        >
          {profile && source ? (
            <>
              {source.capabilities.favoriteWrites?.length ? (
                <FavoritePlaceRow platform="am" />
              ) : null}
              {source.capabilities.playReports ? <PlayReportRow platform="am" /> : null}
            </>
          ) : null}
        </SettingsExpander>
      </div>
      {signingIn && (
        <AppleSignInDialog
          onClose={() => setSigningIn(false)}
          onSignedIn={() => status.refresh()}
        />
      )}
      {managingDevices && profile && (
        <AppleDeviceSlotsDialog
          onClose={() => setManagingDevices(false)}
          onSignIn={() => setSigningIn(true)}
          onCurrentRemoved={() => {
            apple.refresh();
            status.refresh();
          }}
        />
      )}
      <Dialog
        open={confirmingSignOut}
        modalType="alert"
        onOpenChange={(_, data) => {
          if (!data.open) setConfirmingSignOut(false);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t('online.apple.signOutTitle')}</DialogTitle>
            <DialogContent>{t('online.apple.signOutMessage')}</DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={signOut}>
                {t('online.signOut')}
              </Button>
              <Button
                className={controls.field}
                data-dialog-focus
                onClick={() => setConfirmingSignOut(false)}
              >
                {t('common.cancel')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
