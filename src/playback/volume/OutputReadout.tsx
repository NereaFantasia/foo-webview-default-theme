import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { SlantTag } from '../../kit/SlantTag.tsx';
import { useService } from '../../kit/useService.ts';
import { kiloHertz } from '../../track/trackFormat.ts';
import type { OutputDevice } from '../outputDevices.ts';
import { signalPathAtom, signalReadingsKey, type SignalPath } from '../signalPath.ts';
import styles from './OutputReadout.module.css';

/** 声音经过的处理。用到它的组件在场期间读取送出的规格与增益 */
export function useSignalPath(): SignalPath {
  const readings = useService(signalReadingsKey);
  useEffect(() => readings.watch(), [readings]);
  return useAtomValueRawSync(signalPathAtom);
}

/** 分贝写到一位小数，去掉尾零，负号用减号 */
export function decibels(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded < 0 ? '−' : ''}${Math.abs(rounded)}`;
}

export type Fact = readonly [value: string, unit: string];

/** 一行规格，数值加重 */
export function Facts({ facts }: { readonly facts: readonly Fact[] }) {
  return facts.map(([value, unit]) => (
    <span key={unit}>
      <b>{value}</b> {unit}
    </span>
  ));
}

export interface OutputNameProps {
  readonly device: OutputDevice;
  /** 正在用的设备给出，名称下面写送往它的规格 */
  readonly path?: SignalPath | undefined;
  /** 音量不是 0 dB 时写在规格后面。旁边有音量条时不写 */
  readonly volume?: boolean;
}

/** 一个输出设备：名称，行尾标独占；正在用的另有一行规格，全程没有改动时后面是 Bit-Perfect */
export function OutputName({ device, path, volume = false }: OutputNameProps) {
  const t = useAtomValueRawSync(translateAtom);
  const facts: Fact[] = [];
  if (path) {
    const { rate, bits } = path.output;
    if (rate !== null) facts.push([kiloHertz(rate), 'kHz']);
    if (bits !== null) facts.push([String(bits), 'bit']);
  }
  const level = volume && path && path.volumeDb !== 0 ? path.volumeDb : null;
  const written = facts.length > 0 || level !== null || path?.output.dither;
  return (
    <span className={styles.root}>
      <span className={styles.name}>{device.label}</span>
      {device.exclusive && <span className={styles.mode}>{t('player.deviceExclusive')}</span>}
      {path && written && (
        <span className={styles.facts}>
          <Facts facts={facts} />
          {path.output.dither && <span>{t('player.dither')}</span>}
          {level !== null && (
            <span>
              {t('player.volume')} <b>{decibels(level)}</b> dB
            </span>
          )}
          {path.bitPerfect && (
            <SlantTag size="small" accent>
              {t('player.bitPerfect')}
            </SlantTag>
          )}
        </span>
      )}
    </span>
  );
}
