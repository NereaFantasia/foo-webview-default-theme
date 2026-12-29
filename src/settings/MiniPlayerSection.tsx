import { Switch } from '@fluentui/react-components';
import {
  ChevronRight16Regular,
  Lightbulb20Regular,
  PictureInPicture20Regular,
  Pin20Regular,
  TextFontSize20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { ReactElement } from 'react';
import {
  chooseMiniPlayerOptions,
  MINI_PLAYER_OPTIONS_KEY,
  MINI_STARTS,
  miniPlayerOptionsAtom,
  type MiniStart,
} from '../host/miniPlayerPrefs.ts';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { SettingsCard } from './SettingsCard.tsx';
import { LocalSaveNotice } from './SettingsSaveNotice.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { SETTINGS_SUBPAGE_LABELS, settingsNavKey } from './settingsNav.ts';

const START_LABELS: Readonly<Record<MiniStart, MessageKey>> = {
  last: 'settings.miniStartLast',
  compact: 'settings.miniStartCompact',
  panel: 'mini.openPanel',
  cover: 'settings.miniStartCover',
};

function SwitchCard({
  name,
  title,
  icon,
}: {
  readonly name: 'pin' | 'glow';
  readonly title: string;
  readonly icon: ReactElement;
}) {
  const store = useStore();
  const options = useAtomValueRawSync(miniPlayerOptionsAtom);
  return (
    <SettingsCard
      icon={icon}
      title={title}
      feedback={<LocalSaveNotice keys={[MINI_PLAYER_OPTIONS_KEY]} />}
    >
      {({ labelId }) => (
        <Switch
          checked={options[name]}
          aria-labelledby={labelId}
          onChange={(_, data) => chooseMiniPlayerOptions(store, { [name]: data.checked })}
        />
      )}
    </SettingsCard>
  );
}

/** 「迷你播放器」分区。歌词的字号、译文与动效在「歌词」分区的子页里，这里只放一张去那里的卡 */
export function MiniPlayerSection() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const { start } = useAtomValueRawSync(miniPlayerOptionsAtom);
  const nav = useService(settingsNavKey);
  return (
    <>
      <SettingsCard
        icon={<PictureInPicture20Regular />}
        title={t('settings.miniStart')}
        field
        feedback={<LocalSaveNotice keys={[MINI_PLAYER_OPTIONS_KEY]} />}
      >
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={start}
            options={MINI_STARTS.map((value) => ({ value, label: t(START_LABELS[value]) }))}
            onChange={(next) => chooseMiniPlayerOptions(store, { start: next })}
          />
        )}
      </SettingsCard>
      <SwitchCard name="pin" title={t('settings.miniPin')} icon={<Pin20Regular />} />
      <SwitchCard name="glow" title={t('settings.playerSpectrum')} icon={<Lightbulb20Regular />} />
      <SettingsCard
        icon={<TextFontSize20Regular />}
        title={t(SETTINGS_SUBPAGE_LABELS.lyricsMini)}
        onClick={() => nav.open('lyricsMini')}
      >
        {() => <ChevronRight16Regular />}
      </SettingsCard>
    </>
  );
}
