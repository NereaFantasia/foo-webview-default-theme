import { ArrowShuffle16Regular, BookOpen16Regular, Library16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import { historyAtom } from '../nav/navHistory.ts';
import type { ContextMenuEntry } from '../kit/context-menu/contextMenuItems.ts';
import { shuffled } from '../kit/shuffle.ts';
import { TrackContextMenu } from '../track/TrackContextMenu.tsx';
import { divider, GO_TO_ITEMS, type TrackMenuGroups } from '../track/trackMenuEntries.ts';
import { useTrackMenuRating } from '../track/useTrackMenuRating.ts';
import {
  albumMenuAtom,
  MENU_HANDLES_LIMIT,
  UNION_ALBUM_LIMIT,
  UNION_TRACK_LIMIT,
  type MenuPoint,
} from './albumMenu.ts';
import { albumArtistOf, albumKeyOf, trackPathOf, type Album } from '../host/libraryContract.ts';
import { diagnoseArtwork, trackDiagnosis } from '../covers/coverDiagnosis.ts';
import type { AlbumCoverRecord } from './albumCovers.ts';
import { AlbumColorTheme } from './AlbumColorTheme.tsx';
import { useService } from '../kit/useService.ts';
import { pathHandlers, trackActionsKey } from '../track/trackActions.ts';
import { LIBRARY_SOURCE } from '../playback/playbackSource.ts';
import { albumSource } from './albumActions.ts';
import { albumsKey } from './albumServices.ts';
import { albumDetailKey } from './album-detail/albumDetail.ts';
import { ratingsKey } from '../track/trackRatings.ts';
import { FACT_GAP } from '../kit/factGap.ts';

const CAPTION_NAMES = 3;

function recordText(record: AlbumCoverRecord | null): string {
  if (!record) return 'not requested';
  const thumb = record.thumb ? 'yes' : 'no';
  return `${record.status} size=${String(record.size)} failures=${String(record.failures)} thumb=${thumb}`;
}

/** 专辑右键菜单「复制诊断信息」的文字：本次运行的封面记录，再加首曲的封面诊断 */
async function albumDiagnosis(album: Album, record: AlbumCoverRecord | null): Promise<string> {
  const subject = { path: album.firstTrackPath, absolutePath: album.firstTrackAbsolutePath ?? '' };
  return [
    `[album] tracks=${String(album.trackCount)} discs=${String(album.discCount)}`,
    `cover record: ${recordText(record)}`,
    '[first track]',
    ...(await diagnoseArtwork(subject)),
  ].join('\n');
}

export interface AlbumMenuProps {
  readonly at: MenuPoint | null;
  readonly onClose: () => void;
  /** 使用方自己的一组命令，排在最上面，与专辑命令之间有分隔线 */
  readonly lead?: readonly ContextMenuEntry[];
  /** 「播放」「随机播放」起播之前调 */
  readonly onPlay?: () => void;
  /** 作用对象还在使用方的列表里；不在了菜单关掉 */
  readonly isCurrent?: () => boolean;
}

export function AlbumMenu({ at, onClose, lead = [], onPlay, isCurrent }: AlbumMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const menu = useAtomValueRawSync(albumMenuAtom);
  const { place } = useAtomValueRawSync(historyAtom);
  const albums = useService(albumsKey);
  const trackActions = useService(trackActionsKey);
  const albumDetail = useService(albumDetailKey);
  const ratings = useService(ratingsKey);
  const open = at !== null;
  useEffect(() => {
    if (open) return () => albums.menu.close();
  }, [open, albums]);
  const single = menu.albums.length === 1 ? menu.albums[0] : undefined;
  const track = menu.trackIndex !== null ? menu.tracks[0] : undefined;
  const multipleTracks = !!track && menu.tracks.length > 1;
  const rating = useTrackMenuRating(t, ratings, menu.tracks, menu.ratingStamp, open && !!track);
  const here = single && place.id === 'album' && place.subject === albumKeyOf(single);
  const usable = !menu.loading && !menu.limited && !menu.failed && menu.tracks.length > 0;
  const trackCount = track
    ? menu.tracks.length
    : menu.albums.reduce((sum, album) => sum + album.trackCount, 0);
  const count = t(plural(trackCount, 'album.menuTracksOne', 'album.menuTracks'), {
    count: trackCount,
  });
  const names = menu.albums
    .slice(0, CAPTION_NAMES)
    .map((album) => album.name)
    .join(t('album.nameSeparator'));
  let meta = single
    ? `${albumArtistOf(single)}${FACT_GAP}${count}`
    : `${names}${menu.albums.length > CAPTION_NAMES ? '…' : ''}${FACT_GAP}${count}`;
  if (track) meta = multipleTracks ? (single?.name ?? '') : track.artist;
  if (menu.limited)
    meta = t('album.menuLimited', { albums: UNION_ALBUM_LIMIT, tracks: UNION_TRACK_LIMIT });
  else if (menu.failed) meta = t('album.menuTracksFailed');
  const paths = menu.tracks.map(trackPathOf);
  const source = single && !track ? albumSource(single) : LIBRARY_SOURCE;
  const handlers = pathHandlers(trackActions, paths, '', source);
  const groups: Omit<TrackMenuGroups, 'info'> = {
    lead: [
      ...lead,
      divider('scene-divider'),
      ...(single && !track && !here
        ? [
            {
              kind: 'command' as const,
              id: 'open-detail',
              label: t('album.openDetail'),
              icon: <BookOpen16Regular />,
              onSelect: () => albumDetail.open(single),
            },
          ]
        : []),
    ],
    play: [
      'play',
      ...(track
        ? []
        : [
            {
              kind: 'command' as const,
              id: 'shuffle',
              label: t('albumDetail.shuffle'),
              icon: <ArrowShuffle16Regular />,
              disabled: !usable,
              onSelect: () => {
                onPlay?.();
                void trackActions.playPaths(shuffled(paths), 0, source);
              },
            },
          ]),
      'play-next',
      'enqueue',
      'create-station',
    ],
    keep: [
      'send-to',
      track
        ? 'rating'
        : {
            kind: 'command',
            id: 'create-autoplaylist',
            label: t(single ? 'album.autoplaylistOne' : 'album.autoplaylistMany'),
            icon: <Library16Regular />,
            disabled: !menu.canCreateAutoplaylist,
            onSelect: () => void albums.actions.createAutoplaylist(),
          },
    ],
    goTo: track ? GO_TO_ITEMS : [],
  };
  return (
    <AlbumColorTheme album={open ? (single ?? null) : null}>
      <TrackContextMenu
        at={at}
        surfaceAttributes={{ 'data-album-menu': true }}
        modal={!track}
        isCurrent={isCurrent}
        targetKey={JSON.stringify([menu.albums.map(albumKeyOf), menu.trackIndex, track && paths])}
        title={
          track
            ? multipleTracks
              ? count
              : track.title || track.path
            : single
              ? single.name
              : t('album.menuAlbums', { count: menu.albums.length })
        }
        subtitle={meta}
        groups={groups}
        {...(track ? { tracks: menu.tracks } : { albums: menu.albums })}
        usable={usable}
        multiple={multipleTracks || menu.albums.length > 1}
        targets={menu.targets}
        handlers={{
          ...handlers,
          play: () => {
            onPlay?.();
            handlers.play();
          },
          sendToNew: () => void albums.actions.sendToNew(),
        }}
        anchor={track ?? null}
        diagnose={
          track
            ? () => trackDiagnosis(track)
            : single
              ? () => albumDiagnosis(single, albums.covers.recordOf(single))
              : undefined
        }
        rating={track ? rating : undefined}
        tree={menu.tree}
        runCommand={(node) => void trackActions.runCommandIn(menu.tree, node)}
        treeLimited={menu.limited || menu.tracks.length > MENU_HANDLES_LIMIT}
        retryTree={!menu.failed && menu.tracks.length ? () => void albums.menu.retry() : undefined}
        onClose={() => {
          albums.menu.close();
          onClose();
        }}
      />
    </AlbumColorTheme>
  );
}
