import { Button } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowShuffle24Regular,
  CalendarLtr16Regular,
  Guitar16Regular,
  MoreHorizontal24Regular,
  MusicNote216Regular,
  Pause20Filled,
  Play20Filled,
} from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import { shuffled } from '../../kit/shuffle.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import type { Translate } from '../../i18n/translate.ts';
import { albumCoversVersionAtom } from '../albumCovers.ts';
import {
  DETAIL_COVER,
  DETAIL_COVER_NARROW,
  DetailCoverFrame,
  DetailHeader,
  useDetailHeaderStyles,
} from '../detail/DetailHeader.tsx';
import { formatFactOf, type AlbumFacts, type FormatFact } from './albumDetailFacts.ts';
import type { MenuPoint } from '../albumMenu.ts';
import {
  albumArtistOf,
  albumKeyOf,
  albumYearOf,
  trackPathOf,
  type Album,
} from '../../host/libraryContract.ts';
import { playbackPausedAtom, playingAlbumKeyAtom } from '../playingAlbum.ts';
import { useCoverLoad } from '../../covers/useCoverLoad.ts';
import { useService } from '../../kit/useService.ts';
import { albumSource } from '../albumActions.ts';
import { albumsKey } from '../albumServices.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { trackActionsKey } from '../../track/trackActions.ts';
import { ArtistAvatar, ArtistRow, type ArtistEntry } from '../detail/ArtistRow.tsx';
import { albumGenreLink } from '../../track/trackLinks.ts';
import { useAlbumArtistPhoto } from './useAlbumArtistPhoto.ts';

export interface AlbumDetailHeaderProps {
  readonly album: Album;
  /** 曲目，按碟、曲、标题排；还没到时为空 */
  readonly tracks: readonly LibraryTrack[];
  /** 格式与碟副标题还没取到时为 null：格式先只写编码，免得先闪一下采样率再换成比特率 */
  readonly facts: AlbumFacts | null;
  readonly narrow: boolean;
  /** ⋯ 键：作用对象已交给专辑菜单，该在 `point` 处打开了 */
  readonly onMenu: (point: MenuPoint) => void;
}

function formatText(fact: FormatFact | null, t: Translate): string {
  switch (fact?.kind) {
    case 'lossless':
      return t('albumDetail.formatLossless', {
        codec: fact.codec,
        bits: fact.bits,
        rate: fact.rate,
      });
    case 'lossy':
      return t('albumDetail.formatLossy', { codec: fact.codec, bitrate: fact.bitrate });
    case 'rate':
      return t('albumDetail.formatRate', { codec: fact.codec, rate: fact.rate });
    case 'codec':
      return fact.codec;
    case undefined:
    default:
      return '';
  }
}

/** 本地专辑的页头封面 */
function AlbumDetailCover({ album, size }: { readonly album: Album; readonly size: number }) {
  const albums = useService(albumsKey);
  const covers = albums.covers;
  useAtomValueRawSync(albumCoversVersionAtom);
  const cover = covers.coverOf(album, size);
  const ready = cover?.status === 'ready';
  const image = useCoverLoad(ready ? cover.url : '', (ready && cover.previous) || '', {
    acquire: () => covers.acquire(album),
    settle: (outcome) => covers.settle(album, outcome),
    wait: (retry) => covers.wait(retry),
  });
  return (
    <DetailCoverFrame size={size} src={image.src} onLoad={image.onLoad} onError={image.onError} />
  );
}

/** 页头动作始终作用于整张专辑，不受下方查找与排序影响 */
export function AlbumDetailHeader(props: AlbumDetailHeaderProps) {
  const { album, tracks, facts, narrow } = props;
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const classes = useDetailHeaderStyles();
  const albums = useService(albumsKey);
  const trackActions = useService(trackActionsKey);
  const playback = useService(playbackKey);
  const key = albumKeyOf(album);
  const playing = useAtomValueRawSync(playingAlbumKeyAtom) === key;
  const paused = useAtomValueRawSync(playbackPausedAtom);
  const artist = albumArtistOf(album);
  const artists = useMemo<ArtistEntry[]>(
    () => (artist ? [{ key: artist, name: artist, to: { kind: 'artist', name: artist } }] : []),
    [artist],
  );
  const photo = useAlbumArtistPhoto(artist, album.firstTrackAbsolutePath || album.firstTrackPath);
  const count = tracks.length || album.trackCount;
  const seconds = tracks.length
    ? tracks.reduce((sum, track) => sum + track.duration, 0)
    : album.duration;
  const format = formatFactOf(tracks[0], facts?.format ?? null);
  const shownFormat = facts || !format ? format : { kind: 'codec' as const, codec: format.codec };
  const duration = t(plural(count, 'album.dropdownFootOne', 'album.dropdownFoot'), {
    count,
    minutes: Math.round(seconds / 60),
  });
  const chips = [
    { text: album.genre, icon: <Guitar16Regular />, to: albumGenreLink(album)?.ref },
    { text: albumYearOf(album), icon: <CalendarLtr16Regular /> },
    {
      icon: <MusicNote216Regular />,
      text: t(plural(count, 'album.menuTracksOne', 'album.menuTracks'), { count }),
      tooltip: duration,
    },
    {
      text:
        shownFormat?.kind === 'lossless'
          ? `${shownFormat.codec} ${shownFormat.bits}/${shownFormat.rate}`
          : formatText(shownFormat, t),
      tooltip: formatText(shownFormat, t),
    },
  ];
  const playLabel = playing ? t(paused ? 'album.tileResume' : 'album.tilePause') : t('album.play');
  const play = () => {
    if (playing) void playback.playOrPause();
    else if (tracks.length > 0)
      void trackActions.playPaths(tracks.map(trackPathOf), 0, albumSource(album));
    else void albums.actions.play(album);
  };

  return (
    <DetailHeader
      cover={<AlbumDetailCover album={album} size={narrow ? DETAIL_COVER_NARROW : DETAIL_COVER} />}
      title={album.name}
      subtitle={
        artists.length > 0 && (
          <ArtistRow artists={artists} renderAvatar={() => <ArtistAvatar src={photo} />} />
        )
      }
      chips={chips}
      play={
        <PrimaryPlayButton
          raised
          className={classes.action}
          shape="circular"
          icon={playing && !paused ? <Pause20Filled /> : <Play20Filled />}
          data-detail-play
          onClick={play}
        >
          {playLabel}
        </PrimaryPlayButton>
      }
      more={
        <>
          <Tooltip content={t('albumDetail.shuffle')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={classes.key}
              icon={<ArrowShuffle24Regular />}
              aria-label={t('albumDetail.shuffle')}
              disabled={tracks.length === 0}
              data-detail-shuffle
              onClick={() =>
                void trackActions.playPaths(
                  shuffled(tracks).map(trackPathOf),
                  0,
                  albumSource(album),
                )
              }
            />
          </Tooltip>
          <Tooltip content={t('common.more')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={classes.key}
              icon={<MoreHorizontal24Regular />}
              aria-label={t('common.more')}
              data-detail-more
              data-key-shell
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                void albums.menu.prepare([album]);
                props.onMenu({ x: box.left, y: box.bottom });
              }}
            />
          </Tooltip>
        </>
      }
      narrow={narrow}
    />
  );
}
