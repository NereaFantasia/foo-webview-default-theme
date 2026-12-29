import { useAtomValueRawSync } from 'jotai/react';
import { memo, useContext } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { displayOf } from '../../track/displayTrack.ts';
import { TrackMetadata } from '../../track/TrackMetadata.tsx';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { onlineTracksAtom } from '../onlineTracks.ts';
import { durationText, QueueStatusMarksContext, type QueueRowProps } from './QueueRow.tsx';
import styles from './QueueRow.module.css';

type QueueTextRowProps = Pick<QueueRowProps, 'kind' | 'track' | 'selected' | 'playing' | 'time'>;

/**
 * 滚动快到看不清封面时代替 `QueueRow` 的一行，占位与它相同：只画文字，封面留空，没有按键，不取封面，
 * 也不请求在线曲目的展示信息。慢下来后由完整的行换掉
 */
export const QueueTextRow = memo(function QueueTextRow(props: QueueTextRowProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { track, title } = displayOf(props.track, useAtomValueRawSync(onlineTracksAtom), t);
  const marks = useContext(QueueStatusMarksContext);
  const showRating = useAtomValueRawSync(playerBarDisplayAtom).rating;
  return (
    <div
      className={styles.row}
      role="option"
      aria-selected={props.selected}
      data-text-row={props.kind}
      data-selected={props.selected || undefined}
      data-playing={props.playing || undefined}
      data-status-marks={marks || undefined}
    >
      <span className={styles.cover} />
      <span className={styles.identity}>
        <span className={styles.titleLine}>
          <span className={styles.title}>{title}</span>
        </span>
        <TrackMetadata
          share
          className={styles.subtitle}
          artist={track.artist}
          album={track.album}
        />
      </span>
      {marks ? (
        <span className={styles.trail}>
          {showRating && props.time === undefined && <span className={styles.ratingSlot} />}
          <span className={styles.favoriteSlot} />
          <span className={styles.duration}>{props.time ?? durationText(track)}</span>
        </span>
      ) : (
        props.time !== undefined && <span className={styles.duration}>{props.time}</span>
      )}
    </div>
  );
});
