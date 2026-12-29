import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, type DragEvent } from 'react';
import { albumKeyOf, trackPathOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { useObjectOpener } from '../../nav/ObjectLink.tsx';
import type { ObjectRef } from '../../nav/objectRef.ts';
import type { SongSubject } from '../../nav/places.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { playingAudibleAtom, playingTrackKeyAtom } from '../../playback/playingTrack.ts';
import { durationText } from '../../table/cellText.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import {
  DownloadedMark,
  ExplicitMark,
  FavoriteStarMark,
  TitleMarks,
} from '../../track/TitleMarks.tsx';
import { InfoAction, InfoSection } from '../../track/info/InfoParts.tsx';
import { beginTrackDrag } from '../../track/drop/beginTrackDrag.ts';
import { dropsKey } from '../../track/drop/drops.ts';
import { trackActionsKey } from '../../track/trackActions.ts';
import { trackDisplayTitle } from '../../track/trackDisplayTitle.ts';
import { albumDetailKey, albumDetailsAtom } from '../album-detail/albumDetail.ts';
import { albumSource } from '../albumActions.ts';
import { albumsAtom } from '../albums.ts';
import { DetailTrackLine } from '../detail/DetailTrackLine.tsx';
import { dragTracks } from '../trackDrag.ts';
import styles from './SongAlbum.module.css';

/** 最多列出的曲目数；专辑的曲目更多时取这一首前后的 */
const SHOWN = 30;

export interface AlbumLine {
  /** 曲目身份，见 `trackKeyOf` */
  readonly key: string;
  readonly number: string;
  readonly song: SongSubject;
  readonly duration: string;
  readonly dimmed?: boolean;
  /** 平台标的热门曲目 */
  readonly popular?: boolean;
  readonly explicit?: boolean | undefined;
}

/** 「来自《专辑》」：同一张专辑的曲目，标出这一首。双击或回车从那一行起播，点曲名去它的单曲页 */
export function AlbumLines({
  title,
  to,
  lines,
  current,
  onPlay,
  onMenu,
  onDragStart,
}: {
  readonly title: string;
  readonly to: ObjectRef;
  readonly lines: readonly AlbumLine[];
  /** 这一首的 `key` */
  readonly current: string;
  onPlay(index: number): void;
  onMenu(index: number, at: TablePoint): void;
  onDragStart(index: number, event: DragEvent<HTMLElement>): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const opener = useObjectOpener();
  const playingKey = useAtomValueRawSync(playingTrackKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const at = lines.findIndex((line) => line.key === current);
  const first = Math.max(0, Math.min(at - SHOWN / 2, lines.length - SHOWN));
  return (
    <InfoSection
      title={t('song.fromAlbum', { album: title })}
      name="album"
      action={<InfoAction onClick={() => void opener.open(to)}>{t('song.openAlbum')}</InfoAction>}
    >
      <ul className={styles.list}>
        {lines.slice(first, first + SHOWN).map((line, offset) => {
          const index = first + offset;
          const play = () => {
            if (!line.dimmed) onPlay(index);
          };
          return (
            <li
              key={line.key}
              className={styles.row}
              aria-current={index === at || undefined}
              tabIndex={0}
              draggable
              onDragStart={(event) => onDragStart(index, event)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
                event.preventDefault();
                play();
              }}
              onDoubleClick={play}
              onContextMenu={(event) => {
                event.preventDefault();
                onMenu(index, { x: event.clientX, y: event.clientY });
              }}
            >
              <DetailTrackLine
                number={line.number}
                title={line.song.title}
                to={index === at ? null : { kind: 'song', song: line.song }}
                duration={line.duration}
                popular={line.popular}
                marks={
                  <TitleMarks>
                    {line.explicit && <ExplicitMark />}
                    {'ref' in line.song && (
                      <>
                        <FavoriteStarMark kind="track" target={line.song.ref} />
                        <DownloadedMark track={line.song.ref} />
                      </>
                    )}
                  </TitleMarks>
                }
                playing={line.key !== playingKey ? 'none' : audible ? 'active' : 'paused'}
                active={false}
                dimmed={line.dimmed}
                onPlay={play}
                onMenu={(point) => onMenu(index, point)}
              />
            </li>
          );
        })}
      </ul>
    </InfoSection>
  );
}

export function SongAlbum({
  track,
  onMenu,
}: {
  readonly track: LibraryTrack;
  readonly onMenu: (track: LibraryTrack, at: TablePoint) => void;
}) {
  const albumDetail = useService(albumDetailKey);
  const trackActions = useService(trackActionsKey);
  const drops = useService(dropsKey);
  const t = useAtomValueRawSync(translateAtom);
  // 专辑清单换了一份时重新认
  useAtomValueRawSync(albumsAtom);
  const album = albumDetail.findAlbum(track);
  const key = album ? albumKeyOf(album) : null;
  const tracks = useAtomValueRawSync(albumDetailsAtom).get(key ?? '')?.tracks ?? [];
  useEffect(() => (key === null ? undefined : albumDetail.want(key)), [albumDetail, key]);
  if (!album || key === null || tracks.length === 0) return null;
  return (
    <AlbumLines
      title={album.name}
      to={{ kind: 'album', key }}
      current={trackKeyOf(track)}
      lines={tracks.map((row) => ({
        key: trackKeyOf(row),
        number: row.trackNumber > 0 ? String(row.trackNumber) : '',
        song: { handle: row.handle, title: trackDisplayTitle(row) },
        duration: durationText(row.duration),
      }))}
      onPlay={(index) =>
        void trackActions.playPaths(tracks.map(trackPathOf), index, albumSource(album))
      }
      onMenu={(index, at) => {
        const row = tracks[index];
        if (row) onMenu(row, at);
      }}
      onDragStart={(index, event) => {
        const row = tracks[index];
        if (row) beginTrackDrag(drops, event, dragTracks([row], t, row));
      }}
    />
  );
}
