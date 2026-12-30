import { ChevronDown12Regular, SpeakerBox16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useSurfaceFold } from '../../motion/useSurfaceFold.ts';
import { PLAYER_KEY_ATTR, VOLUME_SLIDER_FOCUS } from '../controls/playerFocus.ts';
import { outputDevicesAtom } from '../outputDevices.ts';
import { OutputPanel } from './OutputPanel.tsx';
import { OutputName, useSignalPath } from './OutputReadout.tsx';
import type { VolumeControl } from './useVolumeControl.ts';
import styles from './VolumeFlyout.module.css';
import { VolumeSlider } from './VolumeSlider.tsx';

/**
 * 音量浮层里的内容：上面是音量，下面先只写正在用的设备，点它在原地换成音源、处理与全部设备（`OutputPanel`）。
 * 每次打开都重新挂上，从收着开始。选了设备收回去，焦点回到设备那一行。浮层朝上长出后指针停在设备那一行，
 * 那里的滚轮也调音量
 */
export function VolumeFlyout({ control }: { readonly control: VolumeControl }) {
  const t = useAtomValueRawSync(translateAtom);
  const { current } = useAtomValueRawSync(outputDevicesAtom);
  const path = useSignalPath();
  const tip = current?.outputName
    ? t('player.deviceTip', { name: current.label, output: current.outputName })
    : undefined;
  const [expanded, setExpanded] = useState(false);
  const device = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const present = useSurfaceFold(expanded, frame, device);
  // 设备那一行展开后藏起，焦点交给正在用的设备
  useLayoutEffect(() => {
    if (!expanded) return;
    const panel = frame.current;
    const entry =
      panel?.querySelector<HTMLElement>('[data-output-device][tabindex="0"]') ??
      panel?.querySelector<HTMLElement>('button');
    entry?.focus({ preventScroll: true });
  }, [expanded]);
  return (
    <div className={styles.root}>
      <VolumeSlider
        className={styles.volume}
        sender={control.sender}
        scale={control.scale}
        variant="flyout"
        keyAttributes={VOLUME_SLIDER_FOCUS}
      />
      <div className={styles.divider} aria-hidden />
      <div className={styles.cell}>
        <button
          ref={device}
          type="button"
          className={styles.device}
          data-tip={tip}
          aria-description={tip}
          aria-expanded={expanded}
          {...{ [PLAYER_KEY_ATTR]: 'output' }}
          onClick={() => setExpanded(true)}
          onWheel={control.wheel}
        >
          <SpeakerBox16Regular className={styles.icon} aria-hidden />
          {current ? <OutputName device={current} path={path} /> : t('player.outputDevice')}
          <ChevronDown12Regular className={styles.chevron} aria-hidden />
        </button>
        {present && (
          <div ref={frame} className={styles.frame}>
            <OutputPanel onPicked={() => setExpanded(false)} />
          </div>
        )}
      </div>
    </div>
  );
}
