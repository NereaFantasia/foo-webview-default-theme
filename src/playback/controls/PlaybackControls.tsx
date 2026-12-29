import { Button, makeStyles, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { Next24Filled, Pause24Filled, Play24Filled, Previous24Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { roleVar } from '../../theme/roles.ts';
import styles from './PlaybackControls.module.css';
import { playbackConnectedAtom } from '../playerAtoms.ts';
import { handOffPlayerFocus, PLAYER_KEY_ATTR } from './playerFocus.ts';
import { playingAudibleAtom } from '../playingTrack.ts';
import { useService } from '../../kit/useService.ts';
import { playbackKey } from '../playbackContract.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';
import { RepeatKey, ShuffleKey } from './OrderToggleKeys.tsx';
import { keyHint } from '../../nav/commandRegistry.ts';
import { PLAY_PAUSE_KEYS } from '../playPauseCommand.ts';

// 三个主键的图标都是 22。标题栏与 LCD 样式的键命中区是 28 × 36，其余的图标 20；底部通栏与大档胶囊的键 36 见方
// （`usePlayerKeyStyles`），窗口窄于 481 时键宽缩到 32
const useStyles = makeStyles({
  key: {
    minWidth: '28px',
    width: '28px',
    height: '36px',
    padding: '0',
    color: roleVar('text-secondary'),
  },
  snug: { '@media (max-width: 480px)': { minWidth: '32px', width: '32px' } },
  main: { color: roleVar('text-primary'), '& .fui-Button__icon': { scale: '1' } },
  // 按钮的图标槽缺省 20 见方，这里的图标比它大：图标与槽都挂这一条
  mainIcon: { width: '22px', height: '22px', fontSize: '22px' },
});

interface KeyProps {
  readonly name: string;
  readonly label: string;
  /** 快捷键，写在提示里 */
  readonly keys?: string | undefined;
  readonly icon: ReactElement;
  /** 挂在按钮的图标槽上：图标比槽的缺省大小大，槽跟着放大 */
  readonly iconClassName: string;
  readonly className: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

function PlayerKey(props: KeyProps) {
  const controls = useViewControlStyles();
  const { name, label, keys, icon, iconClassName, className, disabled, onClick } = props;
  return (
    <Tooltip content={label} keys={keys} relationship="label">
      <Button
        appearance="subtle"
        shape="rounded"
        className={mergeClasses(className, controls.icon)}
        icon={{ className: iconClassName, children: icon }}
        disabled={disabled}
        {...{ [PLAYER_KEY_ATTR]: name }}
        onClick={onClick}
      />
    </Tooltip>
  );
}

export interface PlaybackControlsProps {
  /** 底部通栏与大档胶囊：键与图标更大，键与键隔 4 */
  readonly prominent?: boolean;
  /** 放乱序与循环键，缺省放；不放时只有上一首、播放与下一首 */
  readonly order?: boolean;
}

/**
 * 播放控制组，标题栏、胶囊、底部通栏与 Coverflow 共用：乱序、上一首、播放 / 暂停、下一首、循环
 * （`ShuffleKey`、`RepeatKey`）。上一首、播放、下一首同高、同色，与两侧的键区分开。停止与「添加到」在正在播放菜单里，
 * 收藏键跟着曲名（`NowPlayingFavorite`）。
 * 播放键的图标与名字跟着宿主报的状态走；命令不做乐观更新，以宿主回读为准。没连上宿主时全部置灰。
 * 上一首、下一首由播放服务记下方向，换曲的过渡按它翻（`trackSwap.ts`）
 */
export function PlaybackControls({ prominent = false, order = true }: PlaybackControlsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const playback = useService(playbackKey);
  const classes = useStyles();
  const keys = usePlayerKeyStyles();
  const disabled = !connected;
  const icon = classes.mainIcon;
  const key = mergeClasses(classes.key, prominent && keys.large, prominent && classes.snug);
  const main = mergeClasses(key, classes.main);
  const Toggle = audible ? Pause24Filled : Play24Filled;
  return (
    <div
      ref={handOffPlayerFocus}
      className={styles.root}
      role="group"
      aria-label={t('player.controls')}
      data-prominent={prominent || undefined}
    >
      {order && <ShuffleKey className={key} disabled={disabled} />}
      <PlayerKey
        name="previous"
        label={t('player.previous')}
        icon={<Previous24Filled className={icon} />}
        iconClassName={icon}
        className={main}
        disabled={disabled}
        onClick={() => void playback.previous()}
      />
      <PlayerKey
        name="play"
        label={audible ? t('player.pause') : t('player.play')}
        keys={keyHint(PLAY_PAUSE_KEYS)}
        icon={<Toggle className={icon} />}
        iconClassName={icon}
        className={main}
        disabled={disabled}
        onClick={() => void playback.playOrPause()}
      />
      <PlayerKey
        name="next"
        label={t('player.next')}
        icon={<Next24Filled className={icon} />}
        iconClassName={icon}
        className={main}
        disabled={disabled}
        onClick={() => void playback.next()}
      />
      {order && <RepeatKey className={key} disabled={disabled} />}
    </div>
  );
}
