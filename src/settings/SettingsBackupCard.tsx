import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@fluentui/react-components';
import { ArrowSyncCircle20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { settingsBackupKey, type SettingsBackup } from './settingsBackup.ts';
import type { SettingsCardIds } from './SettingsCard.tsx';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { useHostAbsent } from './useHostAbsent.ts';

type Action = 'export' | 'import' | 'reset';

/** 一行说明行里写的结果 */
interface Outcome {
  readonly action: Action;
  readonly text: MessageKey;
  readonly count?: number;
  readonly error?: boolean;
}

const EXPORTED = {
  saved: { action: 'export', text: 'settings.backupExported' },
  partial: { action: 'export', text: 'settings.backupExportedPartial', error: true },
  failed: { action: 'export', text: 'settings.backupExportFailed', error: true },
} as const satisfies Record<string, Outcome>;
const UNOPENED = {
  unreadable: { action: 'import', text: 'settings.backupReadFailed', error: true },
  invalid: { action: 'import', text: 'settings.backupInvalid', error: true },
} as const satisfies Record<string, Outcome>;

/**
 * 备份与还原：导出、导入与全部恢复默认。后两项先确认，写成后重新载入页面，使各处读到新值；有收藏没能加入时
 * 先写出项数，由用户重新载入
 */
export function SettingsBackupCard() {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(settingsBackupKey);
  const absent = useHostAbsent();
  const controls = useViewControlStyles();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** 有一项正在进行，三个键都不可用 */
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState<Action | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  /** 确认框里的动作：带备份的是导入，null 是全部恢复默认。关闭后保留，退场时文字不变 */
  const [asked, setAsked] = useState<SettingsBackup | null>(null);
  const [confirming, setConfirming] = useState(false);

  const ask = (backup: SettingsBackup | null) => {
    setAsked(backup);
    setConfirming(true);
  };
  const run = async (work: () => Promise<Outcome | null>) => {
    setOutcome(null);
    setBusy(true);
    try {
      setOutcome(await work());
    } finally {
      setBusy(false);
      setWriting(null);
    }
  };
  const save = () =>
    run(async () => {
      const result = await service.save(t('settings.backupFile'));
      return result === 'canceled' ? null : EXPORTED[result];
    });
  const open = () =>
    run(async () => {
      const result = await service.open(t('settings.backupFile'));
      if (result === 'canceled') return null;
      if (typeof result === 'string') return UNOPENED[result];
      ask(result);
      return null;
    });
  const apply = () => {
    setConfirming(false);
    const action = asked ? 'import' : 'reset';
    setWriting(action);
    void run(async () => {
      const skipped = asked ? await service.restore(asked) : (await service.reset()) ? 0 : null;
      if (skipped === null) return { action, text: 'settings.backupWriteFailed', error: true };
      if (skipped === 0) {
        location.reload();
        return { action, text: 'settings.backupWriting' };
      }
      setIncomplete(true);
      return { action, text: 'settings.backupFavoritesSkipped', count: skipped, error: true };
    });
  };

  const describe = (action: Action) => {
    const shown =
      writing === action
        ? t('settings.backupWriting')
        : outcome?.action === action
          ? t(outcome.text, outcome.count === undefined ? undefined : { count: outcome.count })
          : undefined;
    return {
      description: absent
        ? t('settings.needsHost')
        : action !== 'export' && !service.writable
          ? t('saving.unavailable')
          : (shown ?? (action === 'export' ? t('settings.backupExportDetail') : undefined)),
      error: !absent && outcome?.action === action && outcome.error === true,
    };
  };
  const button =
    (action: Action, label: MessageKey, onClick: () => void) =>
    ({ labelId, descriptionId }: SettingsCardIds) => (
      <Button
        className={controls.field}
        aria-describedby={[labelId, descriptionId].filter(Boolean).join(' ')}
        disabled={absent || busy || (action !== 'export' && !service.writable)}
        onClick={onClick}
      >
        {t(label)}
      </Button>
    );

  return (
    <>
      <SettingsExpander icon={<ArrowSyncCircle20Regular />} title={t('settings.backup')}>
        <SettingsRow title={t('settings.backupExport')} {...describe('export')}>
          {button('export', 'settings.backupExportRun', () => void save())}
        </SettingsRow>
        <SettingsRow title={t('settings.backupImport')} {...describe('import')}>
          {incomplete
            ? button('import', 'settings.backupReload', () => location.reload())
            : button('import', 'settings.backupImportRun', () => void open())}
        </SettingsRow>
        <SettingsRow title={t('settings.resetAll')} {...describe('reset')}>
          {button('reset', 'settings.restore', () => ask(null))}
        </SettingsRow>
      </SettingsExpander>
      <Dialog
        open={confirming}
        modalType="alert"
        onOpenChange={(_, data) => {
          if (!data.open) setConfirming(false);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              {t(asked ? 'settings.backupImportTitle' : 'settings.resetAllTitle')}
            </DialogTitle>
            <DialogContent>
              {t(asked ? 'settings.backupImportMessage' : 'settings.resetAllMessage')}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={apply}>
                {t(asked ? 'settings.backupImportRun' : 'settings.restore')}
              </Button>
              <Button
                className={controls.field}
                data-dialog-focus
                onClick={() => setConfirming(false)}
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
