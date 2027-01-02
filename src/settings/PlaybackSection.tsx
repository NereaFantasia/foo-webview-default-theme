import { Button, Switch } from '@fluentui/react-components';
import { Merge20Regular, Open16Regular, Speaker220Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useId, useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { audioSettingsKey } from '../playback/audioSettings.ts';
import { favorablePlatformsAtom } from '../playback/musicStatus.ts';
import {
  chooseForcedMix,
  forcedMixAtom,
  forcedMixOffered,
} from '../playback/song-transition/forcedMix.ts';
import {
  chooseSongTransitions,
  SONG_TRANSITIONS_KEY,
  songTransitionsAtom,
  songTransitionsBlockTextAtom,
  songTransitionsSupportedAtom,
} from '../playback/song-transition/songTransitions.ts';
import {
  chooseVolumeScale,
  VOLUME_SCALES,
  VOLUME_SCALE_STORAGE_KEY,
  volumeScaleAtom,
  type VolumeScale,
} from '../playback/volumeScale.ts';
import { componentOf } from '../server/ncmComponent.ts';
import { guideUrl } from './about.ts';
import {
  DspPresetCard,
  OutputBufferCard,
  OutputDeviceCard,
  ReplayGainExpander,
} from './AudioCards.tsx';
import { openExternal } from './hostActions.ts';
import { ComponentRow, DownloadTerms, UninstallDialog } from './MusicComponentsCard.tsx';
import { SettingsCard } from './SettingsCard.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSubheading } from './SettingsSubheading.tsx';
import { LocalSaveNotice } from './SettingsSaveNotice.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { SleepTimerCard } from './SleepTimerCard.tsx';
import { useMusicComponents } from './useMusicComponents.ts';

const SCALE_LABELS: Readonly<Record<VolumeScale, MessageKey>> = {
  perceptual: 'settings.volumeScalePerceptual',
  db: 'settings.volumeScaleDb',
};

/** 音量条的刻度。只改条上的位置怎么换算，不动 foobar2000 的音量 */
function VolumeScaleCard() {
  const t = useAtomValueRawSync(translateAtom);
  const scale = useAtomValueRawSync(volumeScaleAtom);
  const store = useStore();
  return (
    <SettingsCard
      icon={<Speaker220Regular />}
      title={t('settings.volumeScale')}
      field
      feedback={<LocalSaveNotice keys={[VOLUME_SCALE_STORAGE_KEY]} />}
    >
      {(ids) => (
        <SettingsSelect
          {...ids}
          options={VOLUME_SCALES.map((value) => ({ value, label: t(SCALE_LABELS[value]) }))}
          value={scale}
          onChange={(value) => chooseVolumeScale(store, value)}
        />
      )}
    </SettingsCard>
  );
}

/** 智能过渡的找拍模块。没装时，打开智能过渡、后端又有这个模块可下载才出现 */
function BeatsModuleRow({ wanted }: { readonly wanted: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const { components, install, refresh } = useMusicComponents(true);
  const [uninstalling, setUninstalling] = useState(false);
  const termsId = useId();
  const name = t('online.componentBeats');
  const component = componentOf(components ?? [], 'beats');
  const offered = component.phase === 'installed' ? null : component.package;
  if (component.phase !== 'installed' && !(wanted && offered)) return null;
  return (
    <>
      <ComponentRow
        name={name}
        about={t('songTransitions.beatsAbout')}
        component={component}
        termsId={offered ? termsId : undefined}
        install={() => install('beats')}
        uninstall={() => setUninstalling(true)}
      />
      {offered && <DownloadTerms id={termsId} modules={[{ name, licenses: offered.licenses }]} />}
      {uninstalling && (
        <UninstallDialog
          component="beats"
          onSettled={refresh}
          onClose={() => setUninstalling(false)}
        />
      )}
    </>
  );
}

/** 打开使用教程里列出不会过渡的情况的那一节 */
function LimitsRow() {
  const t = useAtomValueRawSync(translateAtom);
  const { base } = useAtomValueRawSync(localeAtom);
  const [failed, setFailed] = useState(false);
  const url = guideUrl(base, t('songTransitions.guideHeading'));
  return (
    <SettingsRow
      title={t('songTransitions.limits')}
      description={failed ? t('settings.openFailed') : undefined}
      error={failed}
    >
      {({ labelId, descriptionId }) => (
        <Button
          appearance="subtle"
          icon={<Open16Regular />}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          onClick={() => void openExternal(url).then((done) => setFailed(!done))}
        />
      )}
    </SettingsRow>
  );
}

/** 不合适的歌也叠。只在提供它的构建里、智能过渡打开时出现 */
function ForcedMixRow() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const forced = useAtomValueRawSync(forcedMixAtom);
  return (
    <SettingsRow title={t('songTransitions.forced')} description={t('songTransitions.forcedAbout')}>
      {({ labelId, descriptionId }) => (
        <Switch
          checked={forced}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          onChange={(_, data) => chooseForcedMix(store, data.checked)}
        />
      )}
    </SettingsRow>
  );
}

/** 智能过渡。组件不支持时不出现；说明行写开着而不生效的原因，没有时写会发给 Apple 的信息 */
function SongTransitionsCard() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const supported = useAtomValueRawSync(songTransitionsSupportedAtom);
  const enabled = useAtomValueRawSync(songTransitionsAtom);
  const blocked = useAtomValueRawSync(songTransitionsBlockTextAtom);
  const asksApple = useAtomValueRawSync(favorablePlatformsAtom).has('am');
  if (!supported) return null;
  return (
    <SettingsCard
      icon={<Merge20Regular />}
      title={t('songTransitions.title')}
      description={blocked || (asksApple ? t('songTransitions.asksApple') : undefined)}
      feedback={<LocalSaveNotice keys={[SONG_TRANSITIONS_KEY]} />}
      footer={
        <>
          <BeatsModuleRow wanted={enabled} />
          {enabled && <LimitsRow />}
          {enabled && forcedMixOffered() && <ForcedMixRow />}
        </>
      }
    >
      {({ labelId, descriptionId }) => (
        <Switch
          checked={enabled}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          onChange={(_, data) => chooseSongTransitions(store, data.checked)}
        />
      )}
    </SettingsCard>
  );
}

/**
 * 「播放」一组：声音相关的设置与睡眠定时。输出设备、ReplayGain、DSP 预设与输出缓冲是 foobar2000 自己的设置，改了
 * 即时生效；音量刻度只改音量条上的换算
 */
export function PlaybackSection() {
  const t = useAtomValueRawSync(translateAtom);
  const audio = useService(audioSettingsKey);
  // 输出缓冲宿主不发变更事件：每次打开这一区现读一次
  useEffect(() => audio.refresh(), [audio]);
  return (
    <>
      <SettingsSubheading>{t('settings.subOutput')}</SettingsSubheading>
      <OutputDeviceCard />
      <OutputBufferCard />
      <DspPresetCard />
      <SongTransitionsCard />
      <SettingsSubheading>{t('settings.subVolume')}</SettingsSubheading>
      <ReplayGainExpander />
      <VolumeScaleCard />
      <SettingsSubheading>{t('settings.subTimer')}</SettingsSubheading>
      <SleepTimerCard />
    </>
  );
}
