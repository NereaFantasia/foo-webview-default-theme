import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { Next24Filled, Pause24Filled, Play24Filled, Previous24Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { playbackConnectedAtom } from '../../playback/playerAtoms.ts';
import { playingAudibleAtom } from '../../playback/playingTrack.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { keyClass, useKeyStyles, type KeySize } from './keyStyles.ts';
import { SwapIcon } from './SwapIcon.tsx';
import styles from './Transport.module.css';
import { keyHint } from '../../nav/commandRegistry.ts';
import { PLAY_PAUSE_KEYS } from '../../playback/playPauseCommand.ts';

export interface KeysProps {
  /** 播控按键尺寸档位，默认为 regular（40px） */
  readonly size?: KeySize;
}

/**
 * 沉浸模式核心播控三键组（上一首、播放/暂停、下一首）
 *
 * 播放状态严格对齐宿主反馈而不采用乐观更新，上一首与下一首由播放服务记录跳曲方向以联动切歌翻转动效；
 * 未连接宿主时全组禁用。停止播放时上一首与下一首仍可按：宿主的快捷键同样能在停止时起播
 */
export function Transport({ size = 'regular' }: KeysProps) {
  const t = useAtomValueRawSync(translateAtom);
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const playback = useService(playbackKey);
  const classes = useKeyStyles();
  const controls = useViewControlStyles();
  const skipDisabled = !connected;
  const key = mergeClasses(keyClass(classes, size), controls.icon);
  return (
    <div
      className={styles.group}
      role="group"
      aria-label={t('player.controls')}
      data-scene-element="transport"
    >
      <Key
        name="previous"
        label={t('player.previous')}
        icon={<Previous24Filled />}
        className={key}
        disabled={skipDisabled}
        onClick={() => void playback.previous()}
      />
      <Key
        name="play"
        label={audible ? t('player.pause') : t('player.play')}
        keys={keyHint(PLAY_PAUSE_KEYS)}
        icon={
          <SwapIcon id={audible ? 'pause' : 'play'}>
            {audible ? <Pause24Filled /> : <Play24Filled />}
          </SwapIcon>
        }
        className={mergeClasses(key, classes.primary)}
        disabled={!connected}
        onClick={() => void playback.playOrPause()}
      />
      <Key
        name="next"
        label={t('player.next')}
        icon={<Next24Filled />}
        className={key}
        disabled={skipDisabled}
        onClick={() => void playback.next()}
      />
    </div>
  );
}

interface KeyProps {
  readonly name: string;
  readonly label: string;
  /** 快捷键，写在提示里 */
  readonly keys?: string | undefined;
  readonly icon: ReactElement;
  readonly className: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

function Key({ name, label, keys, icon, className, disabled, onClick }: KeyProps) {
  return (
    <Tooltip content={label} keys={keys} relationship="label">
      <Button
        appearance="subtle"
        shape="rounded"
        className={className}
        icon={icon}
        disabled={disabled}
        data-key={name}
        onClick={onClick}
      />
    </Tooltip>
  );
}
