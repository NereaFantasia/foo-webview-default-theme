import { makeStyles, mergeClasses } from '@fluentui/react-components';
import { AutoplayKey, QueueMoreKey } from '../../playback/queue/QueueTools.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { roleVar } from '../../theme/roles.ts';
import { HeadTools } from '../scene/HeadTools.tsx';

const useStyles = makeStyles({
  key: {
    minWidth: '32px',
    width: '32px',
    height: '32px',
    padding: '0',
    color: roleVar('text-secondary'),
    '& svg': { width: '20px', height: '20px' },
  },
});

/** 「接下来」节头右侧的两个键：「自动播放」与「更多」 */
export function QueueHeadKeys() {
  const classes = useStyles();
  const key = mergeClasses(classes.key, useViewControlStyles().icon);
  return (
    <HeadTools>
      <AutoplayKey className={key} />
      <QueueMoreKey className={key} />
    </HeadTools>
  );
}
