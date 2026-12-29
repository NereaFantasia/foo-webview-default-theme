import { Button } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { playbackMutedAtom } from '../../playback/playerAtoms.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { VOLUME_ICONS_BAR } from '../../playback/playerIcons.ts';
import { useVolumeControl } from '../../playback/volume/useVolumeControl.ts';
import { useVolumePreview, VOLUME_TIP_DELAY_MS } from '../../playback/volume/useVolumePreview.ts';

/**
 * 音量键：点一下切换静音；悬停提示写音量数值（0–100），滚轮直接调音量，提示跟着预览调到的值
 * （`useVolumePreview`）。迷你窗口里不另开滑条
 */
export function MiniVolume() {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const control = useVolumeControl();
  const muted = useAtomValueRawSync(playbackMutedAtom);
  const playback = useService(playbackKey);
  const { preview, show } = useVolumePreview();
  const [tip, setTip] = useState(false);
  const Icon = VOLUME_ICONS_BAR[control.level];
  return (
    <Tooltip
      content={String(preview ?? Math.round(control.position))}
      relationship="inaccessible"
      showDelay={VOLUME_TIP_DELAY_MS}
      visible={tip || preview !== null}
      onVisibleChange={(_, data) => setTip(data.visible)}
    >
      <Button
        appearance="subtle"
        className={viewControls.plain}
        icon={<Icon />}
        aria-label={muted ? t('player.unmute') : t('player.mute')}
        aria-pressed={muted}
        disabled={!control.connected}
        onClick={() => void playback.toggleMute()}
        onWheel={(event) => {
          const next = control.wheel(event);
          if (next !== null) show(next);
        }}
      />
    </Tooltip>
  );
}
