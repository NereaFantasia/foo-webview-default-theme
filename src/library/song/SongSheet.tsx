import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  makeStyles,
  mergeClasses,
} from '@fluentui/react-components';
import type { ReactElement, ReactNode } from 'react';
import type { Translate } from '../../i18n/translate.ts';
import { Dialog, useDialogExit } from '../../motion/Surfaces.tsx';
import { DialogSurface } from '../../theme/DialogSurface.tsx';

const useStyles = makeStyles({
  surface: { width: 'calc(100vw - 96px)', maxWidth: '1120px' },
  reading: { maxWidth: '640px' },
  // 长文在框里滚，上下都露出后面的页面
  readingBody: { maxHeight: 'min(72vh, 720px)' },
});

/** 内容多的对话框，右下角一个「关闭」。声谱图、版本对比与完整介绍共用 */
export function SongSheet({
  name,
  title,
  reading = false,
  tool,
  action,
  t,
  onClose,
  children,
}: {
  /** 写进 `data-song-sheet`，认是哪一个用 */
  readonly name: string;
  readonly title: ReactNode;
  /** 读长文用的窄栏；不给时按大图铺宽 */
  readonly reading?: boolean;
  /** 与标题同一行，靠右 */
  readonly tool?: ReactElement;
  /** 「关闭」左边的键 */
  readonly action?: ReactNode;
  readonly t: Translate;
  onClose(): void;
  readonly children: ReactNode;
}) {
  const classes = useStyles();
  const exit = useDialogExit(onClose);
  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, { open }) => {
        if (!open) exit.close();
      }}
    >
      <DialogSurface
        className={mergeClasses(classes.surface, reading && classes.reading)}
        data-song-sheet={name}
      >
        <DialogBody className={reading ? classes.readingBody : undefined}>
          <DialogTitle action={tool ?? null}>{title}</DialogTitle>
          <DialogContent>{children}</DialogContent>
          <DialogActions>
            {action}
            <Button appearance="primary" data-dialog-focus onClick={exit.close}>
              {t('common.dismiss')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
