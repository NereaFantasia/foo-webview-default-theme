import { makeStyles } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { memo, useMemo } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { LIST_ROW_FILL_MOTION } from '../../motion/listRowMotion.ts';
import { qualityLabel } from '../../playback/musicPlatforms.ts';
import { TierMark } from '../../playback/now-playing/SourceBadge.tsx';
import { onlineKey } from '../../playback/onlineTracks.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import { durationText } from '../../table/cellText.ts';
import type { PlayingState } from '../../table/TrackTableRow.tsx';
import { TrackSubtitle } from '../../track/Subtitle.tsx';
import { LinkedAlbum, LinkedArtists } from '../../track/TrackCredits.tsx';
import { musicTrackLinks } from '../../track/trackLinks.ts';
import { DETAIL_TRACK_COVER, DetailTrackLine } from '../detail/DetailTrackLine.tsx';
import { ElsewhereMark } from '../search/online/ElsewhereMark.tsx';
import { FavoriteCell } from '../search/online/FavoriteCell.tsx';
import { useElsewhere } from '../search/online/useElsewhere.ts';
import {
  artistNames,
  bestQuality,
  useBlockedTrack,
  Cover,
  OnlineRowShell,
  OnlineTitleMarks,
} from '../search/online/OnlineItems.tsx';
import type { SearchListItemProps } from '../search/SearchResultList.tsx';

const useStyles = makeStyles({
  // 这一页的行不画选中指示条，选中只看底色
  row: { position: 'relative', height: '100%', ...LIST_ROW_FILL_MOTION },
  // 放得下「Apple Music」与它的 LOGO：别的平台有的曲目在这一列标平台，各行的专辑列仍对齐
  quality: { width: '108px' },
});

export interface OnlineListTrackRowProps extends SearchListItemProps<MusicTrack> {
  readonly track: MusicTrack;
  readonly number: string;
  /** 平台标的热门曲目 */
  readonly popular: boolean;
  readonly playing: PlayingState;
  /** 见 `useUnblock` */
  readonly unblock: boolean | null;
  /** 页头写着的署名，与 `artistNames` 同一写法；曲目的署名与它相同时不写 */
  readonly headCredit: string;
  readonly showCover: boolean;
  readonly showAlbum: boolean;
  /** 行里写不写音质：各首相同时已写在页头 */
  readonly showQuality: boolean;
  /** 纯音乐的曲目在曲名后标出：整张都是时已写在页头 */
  readonly markInstrumental: boolean;
  /** 专辑页的行只给没收进资料库的曲目出加号：整张进出资料库用页头的键 */
  readonly inAlbum: boolean;
  /** 从资料库打开的专辑里没收进去的一首 */
  readonly notSaved: boolean;
  readonly onPlayMv: (track: MusicTrack) => void;
}

/** 在线专辑页与歌单页的一行曲目 */
export const OnlineListTrackRow = memo(function OnlineListTrackRow({
  track,
  number,
  popular,
  playing,
  unblock,
  headCredit,
  showCover,
  showAlbum,
  showQuality,
  markInstrumental,
  inAlbum,
  notSaved,
  onPlayMv,
  ...item
}: OnlineListTrackRowProps) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const blocked = useBlockedTrack(unblock)(track);
  const elsewhere = useElsewhere(track, { blocked });
  const quality = bestQuality(track);
  const links = useMemo(() => musicTrackLinks(track), [track]);
  return (
    <OnlineRowShell
      {...item}
      track={track}
      unblock={unblock}
      elsewhere={elsewhere}
      className={classes.row}
    >
      <DetailTrackLine
        number={number}
        popular={popular}
        cover={showCover && <Cover src={track.artwork} size={DETAIL_TRACK_COVER} />}
        title={track.title}
        to={links.song?.ref}
        marks={
          <OnlineTitleMarks
            track={track}
            unblock={unblock}
            onPlayMv={onPlayMv}
            instrumental={markInstrumental}
          />
        }
        subtitle={<TrackSubtitle track={track} />}
        credit={
          artistNames(track) !== headCredit && (
            <LinkedArtists artists={links.artists} tabIndex={-1} />
          )
        }
        album={showAlbum ? <LinkedAlbum album={links.album} tabIndex={-1} /> : undefined}
        extra={
          (showQuality || elsewhere) && (
            <span className={classes.quality}>
              {elsewhere ? (
                <ElsewhereMark platform={elsewhere.track.ref.platform} />
              ) : (
                quality && (
                  <TierMark
                    platform={track.ref.platform}
                    quality={quality}
                    label={qualityLabel(t, track.ref.platform, quality)}
                    size="small"
                  />
                )
              )}
            </span>
          )
        }
        favorite={
          <FavoriteCell track={track} offerAdd={notSaved} libraryKey={!inAlbum || notSaved} />
        }
        duration={track.durationMs === null ? '' : durationText(track.durationMs / 1000)}
        playing={playing}
        opens={onlineKey((elsewhere?.track ?? track).ref)}
        active={item.selected || item.focused}
        dimmed={blocked}
        reachable={elsewhere !== null}
        muted={notSaved}
        onPlay={() => (elsewhere ? elsewhere.play() : item.onActivate(track, true))}
        onMenu={(at) => item.onMenu(track, at)}
      />
    </OnlineRowShell>
  );
});
