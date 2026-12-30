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
import { Dialog } from '../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';
import type { DownloadItem } from '../../track/download/records.ts';

interface TrashDialogProps {
  /** 要移入回收站的已完成记录；null 时对话框关着 */
  readonly items: readonly DownloadItem[] | null;
  readonly onClose: () => void;
  readonly onConfirm: (ids: readonly string[]) => void;
}

/** 把已下载的文件移入回收站前的确认框 */
export function TrashDialog({ items, onClose, onConfirm }: TrashDialogProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const controls = useViewControlStyles();
  // 关闭后保留，退场时文字不变
  const [shown, setShown] = useState(items);
  if (items && items !== shown) setShown(items);
  const count = shown?.length ?? 0;
  return (
    <Dialog
      open={items !== null}
      modalType="alert"
      onOpenChange={(_, data) => {
        if (!data.open) onClose();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {t(plural(count, 'download.trashTitleOne', 'download.trashTitle'), { count })}
          </DialogTitle>
          <DialogContent>{t('download.trashMessage')}</DialogContent>
          <DialogActions>
            <Button
              appearance="primary"
              onClick={() => {
                onClose();
                if (items) onConfirm(items.map(({ id }) => id));
              }}
            >
              {t('download.trashConfirm')}
            </Button>
            <Button className={controls.field} data-dialog-focus onClick={onClose}>
              {t('common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
