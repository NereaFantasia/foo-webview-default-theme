import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { useService } from '../../kit/useService.ts';
import { Dialog } from '../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';
import { downloadsKey } from './service.ts';

/** 一次下载太多首时的确认框，整页一份 */
export function DownloadConfirmHost() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const controls = useViewControlStyles();
  const downloads = useService(downloadsKey);
  const request = useAtomValueRawSync(downloads.request);
  // 关闭后保留，退场时文字不变
  const [shown, setShown] = useState(request);
  if (request && request !== shown) setShown(request);
  const skipped = shown?.skipped ?? 0;
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(_, data) => {
        if (!data.open) downloads.cancel();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {t('download.confirmTitle', { count: shown?.tracks.length ?? 0 })}
          </DialogTitle>
          {skipped > 0 && (
            <DialogContent>
              {t(plural(skipped, 'download.confirmSkippedOne', 'download.confirmSkipped'), {
                count: skipped,
              })}
            </DialogContent>
          )}
          <DialogActions>
            <Button appearance="primary" onClick={() => void downloads.confirm()}>
              {t('download.action')}
            </Button>
            <Button className={controls.field} onClick={downloads.cancel}>
              {t('common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
