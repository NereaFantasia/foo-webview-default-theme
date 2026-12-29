import { useAtomValueRawSync } from 'jotai/react';
import { RepeatKey, ShuffleKey } from '../../playback/controls/OrderToggleKeys.tsx';
import { playbackConnectedAtom } from '../../playback/playerAtoms.ts';
import { keyClass, useKeyStyles } from './keyStyles.ts';
import type { KeysProps } from './Transport.tsx';
import styles from './Transport.module.css';

/** 沉浸视图的乱序键，放在上一首左边；行为同播放栏的乱序键（`ShuffleKey`），图标 24 */
export function OrderShuffleKey({ size = 'regular' }: KeysProps) {
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const classes = useKeyStyles();
  return (
    <span className={styles.group} data-scene-element="shuffle">
      <ShuffleKey className={keyClass(classes, size)} disabled={!connected} iconSize={24} />
    </span>
  );
}

/** 沉浸视图的循环键，放在下一首右边；行为同播放栏的循环键（`RepeatKey`），图标 24 */
export function OrderRepeatKey({ size = 'regular' }: KeysProps) {
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const classes = useKeyStyles();
  return (
    <span className={styles.group} data-scene-element="repeat">
      <RepeatKey className={keyClass(classes, size)} disabled={!connected} iconSize={24} />
    </span>
  );
}
