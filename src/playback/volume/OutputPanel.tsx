import {
  MenuDivider,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  type MenuProps,
} from '@fluentui/react-components';
import { ChevronRight12Regular } from '@fluentui/react-icons';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState, type ReactNode } from 'react';
import { openPreferences } from '../../host/preferences.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { Menu } from '../../motion/Surfaces.tsx';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { FormatBadge } from '../../track/FormatBadge.tsx';
import { kiloHertz, type FormatReading } from '../../track/trackFormat.ts';
import {
  audioSettingsAtom,
  audioSettingsKey,
  replayGainEnabledAtom,
  REPLAYGAIN_SOURCES,
} from '../audioSettings.ts';
import { nowPlayingAtom } from '../now-playing/nowPlaying.ts';
import { useQualityMenu } from '../now-playing/qualityMenu.ts';
import { SourceBadge } from '../now-playing/SourceBadge.tsx';
import { currentTrackAtom } from '../playback.ts';
import { trackKeyOf } from '../playbackContract.ts';
import type { GainMode, SignalPath } from '../signalPath.ts';
import { OutputDeviceList } from './OutputDeviceList.tsx';
import styles from './OutputPanel.module.css';
import { decibels, Facts, useSignalPath, type Fact } from './OutputReadout.tsx';

const GAIN_LABELS: Readonly<Record<GainMode, MessageKey>> = {
  off: 'player.replayGainOff',
  peak: 'settings.replayGainProcessingPeak',
  preamp: 'player.replayGainPreamp',
  track: 'settings.replayGainSourceTrack',
  album: 'settings.replayGainSourceAlbum',
  auto: 'settings.replayGainSourceAuto',
};
const SOURCES = REPLAYGAIN_SOURCES.filter((source) => source !== 'none');

const PICK = 'pick';
const OFF = 'off';
const CUSTOM = 'custom';

function OnlineBadge({ track }: { readonly track: Track }) {
  const menu = useQualityMenu(track);
  return menu && <SourceBadge track={track} menu={menu} size="small" showDetail={false} />;
}

function sourceFacts(track: Track, reading: FormatReading, channels: string): Fact[] {
  const facts: Fact[] = [];
  if (track.sampleRate > 0) facts.push([kiloHertz(track.sampleRate), 'kHz']);
  if (typeof reading !== 'string') {
    if (reading.lossless && reading.bits !== null) facts.push([String(reading.bits), 'bit']);
    else if (reading.lossless === false && track.bitrate > 0)
      facts.push([String(track.bitrate), 'kbps']);
  }
  if (track.channels > 0) facts.push([String(track.channels), channels]);
  return facts;
}

/** 音源：格式标记与规格 */
function Source() {
  const t = useAtomValueRawSync(translateAtom);
  const track = useAtomValueRawSync(currentTrackAtom);
  const { key, format } = useAtomValueRawSync(nowPlayingAtom);
  if (!track) return null;
  const reading = key === trackKeyOf(track) ? format : 'pending';
  return (
    <div className={styles.source} data-output-source>
      {trackOrigin(track.path) === 'online' ? (
        <OnlineBadge track={track} />
      ) : (
        <FormatBadge track={track} reading={reading} size="small" showDetail={false} />
      )}
      <span className={styles.facts}>
        <Facts facts={sourceFacts(track, reading, t('online.mix.channels'))} />
      </span>
    </div>
  );
}

interface StageProps {
  readonly name: string;
  readonly value: string;
  /** 这一项此刻在处理声音，值加重 */
  readonly active: boolean;
  readonly picked: string;
  readonly tip?: string | undefined;
  onPick(value: string): void;
  readonly children: ReactNode;
}

/** 一项处理：右边写当前的值，点开是它的选项 */
function Stage({ name, value, active, picked, tip, onPick, children }: StageProps) {
  const onCheckedValueChange: MenuProps['onCheckedValueChange'] = (_, data) => {
    const next = data.checkedItems[0];
    if (next !== undefined && next !== picked) onPick(next);
  };
  return (
    <Menu
      positioning={{ position: 'after', align: 'top' }}
      checkedValues={{ [PICK]: [picked] }}
      onCheckedValueChange={onCheckedValueChange}
    >
      <MenuTrigger disableButtonEnhancement>
        <button
          type="button"
          className={styles.stage}
          data-output-stage={name}
          data-tip={tip}
          aria-description={tip}
        >
          <span>{name}</span>
          <span className={styles.value} data-active={active || undefined}>
            {value}
          </span>
          <ChevronRight12Regular className={styles.chevron} aria-hidden />
        </button>
      </MenuTrigger>
      <MenuSurface>
        <MenuList aria-label={name}>{children}</MenuList>
      </MenuSurface>
    </Menu>
  );
}

function ReplayGainStage({ gain }: Pick<SignalPath, 'gain'>) {
  const t = useAtomValueRawSync(translateAtom);
  const { replayGain } = useAtomValueRawSync(audioSettingsAtom);
  const enabled = useAtomValueRawSync(replayGainEnabledAtom);
  const service = useService(audioSettingsKey);
  if (!replayGain) return null;
  const label = t(GAIN_LABELS[gain.mode]);
  const written = gain.db !== null && (gain.mode !== 'peak' || gain.db !== 0);
  return (
    <Stage
      name="ReplayGain"
      value={gain.mode !== 'off' && written ? `${label} ${decibels(gain.db ?? 0)} dB` : label}
      active={gain.mode !== 'off' && gain.db !== 0}
      picked={enabled ? replayGain.source : OFF}
      onPick={(value) => {
        const source = SOURCES.find((candidate) => candidate === value);
        void service.setReplayGainEnabled(source !== undefined, source);
      }}
    >
      <MenuItemRadio name={PICK} value={OFF}>
        {t('settings.replayGainSourceNone')}
      </MenuItemRadio>
      {SOURCES.map((source) => (
        <MenuItemRadio key={source} name={PICK} value={source}>
          {t(GAIN_LABELS[source])}
        </MenuItemRadio>
      ))}
    </Stage>
  );
}

function DspStage({ onOpenFailed }: { onOpenFailed(failed: boolean): void }) {
  const t = useAtomValueRawSync(translateAtom);
  const { presets, activePreset, dsps } = useAtomValueRawSync(audioSettingsAtom);
  const service = useService(audioSettingsKey);
  if (!dsps) return null;
  const preset = presets.find((candidate) => candidate.index === activePreset);
  const custom = !preset && dsps.length > 0;
  const none = t('settings.dspPresetNone');
  return (
    <Stage
      name="DSP"
      value={preset?.name ?? (custom ? t('settings.dspPresetCustom') : none)}
      active={dsps.length > 0}
      picked={preset ? String(preset.index) : custom ? CUSTOM : OFF}
      tip={dsps.join('\n') || undefined}
      onPick={(value) => void service.selectPreset(value === OFF ? null : Number(value))}
    >
      <MenuItemRadio name={PICK} value={OFF}>
        {none}
      </MenuItemRadio>
      {presets.map(({ index, name }) => (
        <MenuItemRadio key={index} name={PICK} value={String(index)}>
          {name}
        </MenuItemRadio>
      ))}
      {custom && (
        <>
          <MenuItemRadio name={PICK} value={CUSTOM}>
            {t('settings.dspPresetCustom')}
          </MenuItemRadio>
          <div className={styles.note}>{t('settings.dspPresetCustomDetail')}</div>
        </>
      )}
      <MenuDivider />
      <MenuItem onClick={() => void openPreferences('dsp').then((opened) => onOpenFailed(!opened))}>
        {t('settings.openPreferences')}
      </MenuItem>
    </Stage>
  );
}

export interface OutputPanelProps {
  /** 旁边没有音量条：音量不是 0 dB 时写在正在用的设备下面 */
  readonly volume?: boolean;
  onPicked(): void;
}

/**
 * 声音经过的几段，从上到下：音源、处理（ReplayGain 与 DSP）、输出设备。设备多时只滚设备一段。
 * 设备键的浮层与音量浮层展开后共用
 */
export function OutputPanel({ volume = false, onPicked }: OutputPanelProps) {
  const t = useAtomValueRawSync(translateAtom);
  const path = useSignalPath();
  const { failed } = useAtomValueRawSync(audioSettingsAtom);
  const service = useService(audioSettingsKey);
  const [openFailed, setOpenFailed] = useState(false);
  useEffect(() => service.refresh(), [service]);
  const problems: MessageKey[] = [
    ...(failed.includes('replayGain') ? (['settings.replayGainRejected'] as const) : []),
    ...(failed.includes('preset') ? (['settings.dspPresetRejected'] as const) : []),
    ...(openFailed ? (['settings.openFailed'] as const) : []),
  ];
  return (
    <div className={styles.root}>
      <Source />
      <ReplayGainStage gain={path.gain} />
      <DspStage onOpenFailed={setOpenFailed} />
      {problems.map((problem) => (
        <p key={problem} className={styles.error} role="alert">
          {t(problem)}
        </p>
      ))}
      <div className={styles.divider} aria-hidden />
      <OutputDeviceList path={path} volume={volume} onPicked={onPicked} />
    </div>
  );
}
