import {
  makeStyles,
  ProgressBar as FluentProgressBar,
  type ProgressBarProps,
} from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';

const useStyles = makeStyles({ still: { maxWidth: '100%' } });

/**
 * 进度条，省略 `value` 表示进度未知
 * 进度未知时的动画没有终点，Fluent 在减弱动效时把动画推到终点会抛错，所以这时不播动画，静止地占满整条
 */
export function ProgressBar(props: ProgressBarProps) {
  const classes = useStyles();
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const still = reduced && props.value === undefined;
  return (
    <FluentProgressBar
      {...props}
      {...(still && { indeterminateMotion: null, bar: { className: classes.still } })}
    />
  );
}
