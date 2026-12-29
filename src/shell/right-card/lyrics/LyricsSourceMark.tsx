import { Tooltip } from '../../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import type { LyricsSourceName } from '../../../lyrics/lyricsArchive.ts';
import { LyricsSourceIcon } from '../../../lyrics/LyricsSourceIcon.tsx';
import styles from './LyricsPage.module.css';

/** 歌词的来源，只画一枚标识，悬停出名称 */
export function LyricsSourceMark({ source }: { readonly source: LyricsSourceName }) {
  const t = useAtomValueRawSync(translateAtom);
  const name = t(`lyrics.source.${source}`);
  return (
    <Tooltip content={name} relationship="label">
      <span className={styles.source} role="img" aria-label={name} data-lyrics-source={source}>
        <LyricsSourceIcon source={source} />
      </span>
    </Tooltip>
  );
}
