import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { liveTransitionAtom } from './transitionCue.ts';
import styles from './TransitionLabel.module.css';

/**
 * 「智能过渡」几个字，从开始叠的前 10 秒起淡入，叠完后淡出，其余时候不占位。只放在进度线旁边本来就有空位的
 * 地方；放不下的播放栏只靠进度线上的光提示
 */
export function TransitionLabel({ className }: { readonly className?: string | undefined }) {
  const t = useAtomValueRawSync(translateAtom);
  const shown = useAtomValueRawSync(liveTransitionAtom) !== null;
  return (
    <span
      className={className ? `${styles.label} ${className}` : styles.label}
      hidden={!shown}
      data-transition-label
    >
      {t('player.transition')}
    </span>
  );
}
