import { Switch } from '@fluentui/react-components';
import { CloudAdd20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { ELSEWHERE_HIDDEN, ELSEWHERE_SHOWN } from '../playback/elsewherePref.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import type { MusicPlatform } from '../server/musicObjects.ts';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';

/** 「显示其他平台的内容」卡：卡头是总开关，展开后逐个平台选。`platforms` 是能提供内容的平台 */
export function ElsewhereCard({ platforms }: { readonly platforms: readonly MusicPlatform[] }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const shown = useAtomValueRawSync(ELSEWHERE_SHOWN.atom);
  const hidden = useAtomValueRawSync(ELSEWHERE_HIDDEN.atom);
  return (
    <SettingsExpander
      icon={<CloudAdd20Regular />}
      title={t('online.elsewhereShow')}
      description={t('online.elsewhereShowDetail')}
      control={({ labelId, descriptionId }) => (
        <Switch
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          checked={shown}
          onChange={(_, data) => ELSEWHERE_SHOWN.set(store, data.checked)}
        />
      )}
    >
      {shown &&
        platforms.map((platform) => (
          <SettingsRow key={platform} title={platformName(t, platform)}>
            {({ labelId }) => (
              <Switch
                aria-labelledby={labelId}
                checked={!hidden.includes(platform)}
                onChange={(_, { checked }) =>
                  ELSEWHERE_HIDDEN.set(
                    store,
                    checked ? hidden.filter((item) => item !== platform) : [...hidden, platform],
                  )
                }
              />
            )}
          </SettingsRow>
        ))}
    </SettingsExpander>
  );
}
