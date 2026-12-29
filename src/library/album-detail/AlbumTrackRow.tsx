import { makeStyles } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { trackCreditOf, type Album } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { durationText } from '../../table/cellText.ts';
import { RatingCell } from '../../table/RatingCell.tsx';
import type { TableTrack } from '../../table/tableItems.ts';
import type { TrackRowState } from '../../table/TrackTableRow.tsx';
import { TrackArtists, useTrackLinks } from '../../track/TrackCredits.tsx';
import { trackDisplayTitle } from '../../track/trackDisplayTitle.ts';
import { DetailTrackLine } from '../detail/DetailTrackLine.tsx';

const useStyles = makeStyles({
  rating: {
    display: 'flex',
    // 平时只露已评的星，指针停在行上时露出空星；空星一直占着位置
    '& .fui-RatingItem__unselectedIcon': { opacity: 'var(--detail-line-hover)' },
  },
});

/** 本地专辑页的一行曲目 */
export function AlbumTrackRow({
  album,
  track,
  state,
}: {
  readonly album: Album;
  readonly track: TableTrack;
  readonly state: TrackRowState;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const { song } = useTrackLinks(track);
  return (
    <DetailTrackLine
      number={state.number}
      title={trackDisplayTitle(track)}
      to={song?.ref}
      credit={trackCreditOf(track, album) && <TrackArtists track={track} tabIndex={-1} />}
      extra={
        state.ratable && (
          <span className={classes.rating}>
            <RatingCell value={state.rating} label={t('table.rating')} onRate={state.rate} />
          </span>
        )
      }
      duration={durationText(track.duration)}
      playing={state.playing}
      active={state.active}
      onPlay={state.play}
      onMenu={state.menu}
    />
  );
}
