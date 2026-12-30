import { useAtomValueRawSync } from 'jotai/react';
import { localeAtom } from '../i18n/locale.ts';
import type { MusicTrack } from '../server/musicObjects.ts';
import styles from './Subtitle.module.css';

const HAN = /\p{Script=Han}/u;

/** 平台给的译名与说明大多是中文，界面不是中文时不显示带汉字的。没有可显示的时为 null */
export function useSubtitle(text: string | null | undefined): string | null {
  const { active } = useAtomValueRawSync(localeAtom);
  return text && (active.startsWith('zh') || !HAN.test(text)) ? text : null;
}

/** 曲目行里写在曲名与标记后面的译名或说明；一行放不下时先截断它，再截断曲名 */
export function TrackSubtitle({ track }: { readonly track: Pick<MusicTrack, 'subtitle'> }) {
  const text = useSubtitle(track.subtitle);
  return (
    text && (
      <span className={styles.subtitle} data-tip={text} data-track-subtitle>
        {text}
      </span>
    )
  );
}
