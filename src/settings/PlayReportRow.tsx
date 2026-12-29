import { Switch } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { playReportsKey } from '../playback/playReports.ts';
import type { MusicPlatform } from '../server/musicObjects.ts';
import { SettingsRow } from './SettingsRow.tsx';

/** 账号卡里的播放记录同步，平台能上报播放时放在登录后的展开区里 */
export function PlayReportRow({ platform }: { readonly platform: MusicPlatform }) {
  const t = useAtomValueRawSync(translateAtom);
  const reports = useService(playReportsKey);
  const enabled = useAtomValueRawSync(reports.enabled(platform));
  return (
    <SettingsRow title={t('settings.playReport')}>
      {({ labelId }) => (
        <Switch
          checked={enabled}
          aria-labelledby={labelId}
          onChange={(_, data) => reports.setEnabled(platform, data.checked)}
        />
      )}
    </SettingsRow>
  );
}
