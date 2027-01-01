import { useAtomValueRawSync } from 'jotai/react';
import { useState, type ReactNode } from 'react';
import { KeySpinner } from '../kit/KeySpinner.tsx';
import { usePresence } from '../kit/usePresence.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { DURATION_MS, motionDuration } from '../motion/timing.ts';
import { LyricsSourceIcon } from './LyricsSourceIcon.tsx';
import { lyricsSignalAtom } from './lyricsSignal.ts';
import styles from './LyricsSignalIcon.module.css';

/** 歌词键的图标：取歌词时换成转圈，取到后短暂显示来源标识，再换回 `children`。都在原地淡入淡出 */
export function LyricsSignalIcon({ children }: { readonly children: ReactNode }) {
  const signal = useAtomValueRawSync(lyricsSignalAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const linger = motionDuration(DURATION_MS.fast, reduced);
  const spin = usePresence(signal.kind === 'searching', linger);
  const mark = usePresence(signal.kind === 'found', linger);
  // 淡出期间信号已经回到平时，仍画刚才那个来源
  const [source, setSource] = useState(signal.kind === 'found' ? signal.source : null);
  if (signal.kind === 'found' && signal.source !== source) setSource(signal.source);
  return (
    <span className={styles.icon} data-lyrics-signal={signal.kind}>
      <span className={styles.rest}>{children}</span>
      {spin.mounted && (
        <span className={styles.layer} data-leaving={!spin.open || undefined}>
          <KeySpinner />
        </span>
      )}
      {mark.mounted && source && (
        <span
          className={styles.layer}
          data-leaving={!mark.open || undefined}
          data-lyrics-found={source}
          aria-hidden
        >
          <LyricsSourceIcon source={source} />
        </span>
      )}
    </span>
  );
}
