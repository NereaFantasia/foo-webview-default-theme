import { Button } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { SettingsRow } from './SettingsRow.tsx';

/** 卡里最后一行：把这张卡里的设置恢复默认 */
export function RestoreRow({ onRestore }: { readonly onRestore: () => void }) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  return (
    <SettingsRow title={t('settings.restoreDefaults')}>
      {({ labelId }) => (
        <Button className={controls.field} aria-describedby={labelId} onClick={onRestore}>
          {t('settings.restore')}
        </Button>
      )}
    </SettingsRow>
  );
}
