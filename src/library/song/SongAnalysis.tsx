import type { CSSProperties } from 'react';
import type { Translate } from '../../i18n/translate.ts';
import {
  MUSIC_TRAITS,
  type MusicAnalysis,
  type MusicKey,
  type MusicVocalSpan,
} from '../../server/musicFacts.ts';
import { keyParts } from '../../track/info/InfoSound.tsx';
import styles from './SongAnalysis.module.css';
import { TimeRuler } from './TimeRuler.tsx';

export function keyText(key: MusicKey, t: Translate): string {
  const { value, unit } = keyParts(key, t);
  return `${value} ${unit}`;
}

/** 有人声的时段，越高越强；中线把各段连起来。`duration` 是秒 */
export function VocalSpans({
  spans,
  duration,
  caption,
}: {
  readonly spans: readonly MusicVocalSpan[];
  readonly duration: number;
  readonly caption: string;
}) {
  if (duration <= 0) return null;
  return (
    <div className={styles.vocals} data-song-vocals>
      <div className={styles.strip} aria-hidden>
        {spans.map(({ start, end, level }) => (
          <span
            key={start}
            style={
              {
                insetInlineStart: `${(start / duration) * 100}%`,
                width: `${((end - start) / duration) * 100}%`,
                '--level': level,
              } as CSSProperties
            }
          />
        ))}
      </div>
      <TimeRuler duration={duration} />
      <span className={styles.caption}>{caption}</span>
    </div>
  );
}

/** 平台分析出的几项特征，各画一条，满格是 100 */
export function SoundTraits({
  traits,
  t,
}: {
  readonly traits: MusicAnalysis['traits'];
  readonly t: Translate;
}) {
  const items = MUSIC_TRAITS.flatMap((trait) => {
    const value = traits[trait];
    return value === undefined ? [] : [{ trait, value: Math.round(value * 100) }];
  });
  if (!items.length) return null;
  return (
    <dl className={styles.traits} data-song-traits>
      {items.map(({ trait, value }) => (
        <div key={trait}>
          <dt>{t(`song.trait.${trait}`)}</dt>
          <dd>
            <span className={styles.bar} aria-hidden>
              <span style={{ width: `${value}%` }} />
            </span>
            <span className={styles.amount}>{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
