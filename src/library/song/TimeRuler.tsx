import { clockText } from '../../playback/seekDraft.ts';
import { timeStep } from './spectrogramCanvas.ts';
import styles from './TimeRuler.module.css';

/** 最多分几段，窄栏里也不挤 */
const PARTS = 5;
/** 位置超过它的刻度，文字改为向左写，不超出右边 */
const END = 0.95;

/** 整首曲目的时间标尺，接在同宽的一条图下面。`duration` 是秒 */
export function TimeRuler({ duration }: { readonly duration: number }) {
  const step = timeStep(duration, PARTS);
  const marks = Array.from({ length: Math.floor(duration / step) + 1 }, (_, index) => index * step);
  return (
    <div className={styles.ruler} aria-hidden>
      {marks.map((mark) => (
        <span
          key={mark}
          data-edge={mark === 0 ? 'start' : mark / duration > END ? 'end' : undefined}
          style={{ insetInlineStart: `${(mark / duration) * 100}%` }}
        >
          {clockText(mark)}
        </span>
      ))}
    </div>
  );
}
