import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Field,
  Input,
  Spinner,
} from '@fluentui/react-components';
import { Dialog, useDialogExit } from '../../../motion/Surfaces.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import type { MessageKey } from '../../../i18n/en.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { DialogSurface } from '../../../theme/DialogSurface.tsx';
import { useArtists } from '../artistsContext.ts';
import type { ArtistBasis } from '../artistPrefs.ts';
import { artistWritePlan, type ArtistWritePlan } from '../artistWrites.ts';

export function ArtistRenameDialog({
  names,
  target,
  basis,
  onClose,
}: {
  readonly names: readonly string[];
  readonly target: string;
  /** 打开对话框时确定。写标签会改变艺人清单，途中重算可能换成另一个字段 */
  readonly basis: ArtistBasis;
  readonly onClose: () => void;
}) {
  const services = useArtists();
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const writing = useAtomValueRawSync(services.writes.state);
  const [name, setName] = useState(target);
  const [plan, setPlan] = useState<ArtistWritePlan | null>(null);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  useEffect(() => {
    let active = true;
    void services.actions.tracksOf(names).then((tracks) => {
      if (!active) return;
      if (!tracks) setFailure('context.tracksFailed');
      else setPlan(artistWritePlan(tracks, names, basis));
    });
    return () => {
      active = false;
    };
  }, [services, names, basis]);
  const exit = useDialogExit(onClose);
  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, data) => {
        if (!data.open && !writing.busy) exit.close();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {t(names.length > 1 ? 'artists.mergeTitle' : 'artists.renameTitle')}
          </DialogTitle>
          <DialogContent>
            <Field label={t('artists.targetName')}>
              <Input
                className={controls.field}
                value={name}
                disabled={writing.busy}
                onChange={(_, data) => setName(data.value)}
              />
            </Field>
            {!plan && !failure && <Spinner size="small" label={t('album.loading')} />}
            {plan && (
              <p>
                {t('artists.writeSummary', {
                  total: plan.changes.length + plan.skipped.length,
                  changed: plan.changes.length,
                  skipped: plan.skipped.length,
                })}
              </p>
            )}
            {!!plan?.skipped.length && (
              <Button
                className={controls.field}
                disabled={writing.busy}
                onClick={() => {
                  void services.writes
                    .properties(plan.skipped)
                    .then((ok) => setFailure(ok ? null : 'artists.propertiesFailed'));
                }}
              >
                {t('artists.skippedProperties')}
              </Button>
            )}
            {writing.busy && <Spinner size="small" label={t('artists.writing')} />}
            {failure && <p role="alert">{t(failure)}</p>}
          </DialogContent>
          <DialogActions>
            <Button
              appearance="primary"
              disabled={writing.busy || !name.trim() || !plan?.changes.length}
              onClick={() => {
                if (plan) {
                  setFailure(null);
                  void services.writes.rename(plan, name).then((ok) => {
                    services.retry();
                    if (ok) exit.close();
                    else setFailure('artists.writeFailed');
                  });
                }
              }}
            >
              {t(names.length > 1 ? 'artists.merge' : 'artists.rename')}
            </Button>
            <Button className={controls.field} disabled={writing.busy} onClick={exit.close}>
              {t('artists.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
