import { makeStyles, progressBarClassNames, tokens } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { ProgressBar } from '../../kit/ProgressBar.tsx';
import { SPIN_AFTER_MS } from '../../kit/spinDelay.ts';
import { usePresence } from '../../kit/usePresence.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { DURATION_MS, motionDuration } from '../../motion/timing.ts';
import styles from './SyncBar.module.css';

// 只画移动的那一段，不画轨道。缺省两端的渐变混的是轨道色，一并改为淡到透明
const useStyles = makeStyles({
  line: {
    '@media (forced-colors: none)': {
      backgroundColor: tokens.colorTransparentBackground,
      [`& > .${progressBarClassNames.bar}`]: {
        backgroundColor: tokens.colorTransparentBackground,
        backgroundImage: `linear-gradient(to right, ${tokens.colorTransparentBackground}, ${tokens.colorCompoundBrandBackground}, ${tokens.colorTransparentBackground})`,
      },
    },
  },
});

/** 标题行下面的同步进度条。`busy` 持续超过 `SPIN_AFTER_MS` 才出现，出现与消失都淡变 */
export function SyncBar({ busy }: { readonly busy: boolean }) {
  const classes = useStyles();
  const t = useAtomValueRawSync(translateAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setLate(true), SPIN_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [busy]);
  const bar = usePresence(late, motionDuration(DURATION_MS.faster, reduced));
  return (
    <div className={styles.root} data-leaving={bar.phase === 'leave' || undefined}>
      {bar.mounted && <ProgressBar className={classes.line} aria-label={t('favorites.syncing')} />}
    </div>
  );
}
