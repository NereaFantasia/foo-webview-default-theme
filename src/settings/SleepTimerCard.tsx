import { Switch } from '@fluentui/react-components';
import { Timer20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import {
  chooseSleepFinishTrack,
  SLEEP_FINISH_KEY,
  SLEEP_MINUTES,
  sleepEndTextAtom,
  sleepFinishTrackAtom,
  sleepTimerAtom,
  sleepTimerKey,
} from '../playback/sleepTimer.ts';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { LocalSaveNotice } from './SettingsSaveNotice.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';

/** 睡眠定时：选时长即开始计时，说明行写到什么时候停 */
export function SleepTimerCard() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const service = useService(sleepTimerKey);
  const timer = useAtomValueRawSync(sleepTimerAtom);
  const time = useAtomValueRawSync(sleepEndTextAtom);
  const finishTrack = useAtomValueRawSync(sleepFinishTrackAtom);
  return (
    <SettingsExpander
      icon={<Timer20Regular />}
      title={t('sleepTimer.title')}
      description={
        time && t(finishTrack ? 'sleepTimer.untilTrackEnd' : 'sleepTimer.until', { time })
      }
      feedback={<LocalSaveNotice keys={[SLEEP_FINISH_KEY]} />}
      field
      control={(ids) => (
        <SettingsSelect
          {...ids}
          options={[
            { value: 'off', label: t('sleepTimer.off') },
            ...SLEEP_MINUTES.map((minutes) => ({
              value: String(minutes),
              label: t('span.minutes', { count: minutes }),
            })),
          ]}
          value={timer ? String(timer.minutes) : 'off'}
          onChange={(value) =>
            service.set(SLEEP_MINUTES.find((minutes) => String(minutes) === value) ?? null)
          }
        />
      )}
    >
      <SettingsRow title={t('sleepTimer.finishTrack')}>
        {({ labelId, descriptionId }) => (
          <Switch
            checked={finishTrack}
            aria-labelledby={labelId}
            aria-describedby={descriptionId}
            onChange={(_, data) => chooseSleepFinishTrack(store, data.checked)}
          />
        )}
      </SettingsRow>
    </SettingsExpander>
  );
}
