import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@fluentui/react-components';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { accountFavoritesKey } from '../playback/accountFavorites.ts';
import { appleMusicKey } from '../playback/appleMusic.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { appleLibraryRemovalAtom, removeFromAppleLibrary } from './appleLibraryRemoval.ts';

/** 从 Apple 账号的资料库批量删除歌曲前的确认框，整页一份 */
export function AppleLibraryRemovalHost() {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const store = useStore();
  const { library } = useService(appleMusicKey);
  const account = useService(accountFavoritesKey);
  const request = useAtomValueRawSync(appleLibraryRemovalAtom);
  // 关闭后保留，退场时文字不变
  const [shown, setShown] = useState(request);
  if (request && request !== shown) setShown(request);
  const close = () => store.set(appleLibraryRemovalAtom, null);
  return (
    <Dialog
      open={request !== null}
      modalType="alert"
      onOpenChange={(_, data) => {
        if (!data.open) close();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {t('appleLibrary.removeTitle', { count: shown?.ids.length ?? 0 })}
          </DialogTitle>
          <DialogContent>{t('appleLibrary.removeMessage')}</DialogContent>
          <DialogActions>
            <Button
              appearance="primary"
              onClick={() => {
                close();
                if (!request) return;
                request.onConfirm?.();
                void removeFromAppleLibrary(store, library, account, 'track', request.ids);
              }}
            >
              {t('appleLibrary.remove')}
            </Button>
            <Button className={controls.field} data-dialog-focus onClick={close}>
              {t('common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
