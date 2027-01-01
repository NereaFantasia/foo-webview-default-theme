import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { CoverTheme } from '../../../covers/CoverTheme.tsx';
import { translateAtom } from '../../../i18n/locale.ts';
import { pluralAtom } from '../../../i18n/plural.ts';
import { useService } from '../../../kit/useService.ts';
import { objectOpenerKey } from '../../../nav/objectOpener.ts';
import { onlineCoverUrl } from '../../../playback/onlineTracks.ts';
import type { MusicSearchKind } from '../../../server/musicProtocol.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlaylist,
  MusicTrack,
} from '../../../server/musicObjects.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { musicTrackLinks } from '../../../track/trackLinks.ts';
import { CoverGrid } from '../../cover-tile/CoverGrid.tsx';
import type { ObjectTileActions } from '../../cover-tile/ObjectTile.tsx';
import { VIDEO_GRID_SHAPE } from '../../cover-tile/VideoTile.tsx';
import { HomeRow } from '../../home/HomeRow.tsx';
import { BestCard } from '../overview/BestCard.tsx';
import { ArtistFaces, OverviewSplit, TileRail } from '../overview/Overview.tsx';
import {
  BestSkeleton,
  FacesSkeleton,
  TilesSkeleton,
  TracksSkeleton,
} from '../overview/OverviewSkeleton.tsx';
import { ElsewhereAlbums } from './ElsewhereAlbums.tsx';
import { onlineCategoryLabel } from './onlineCategories.ts';
import { artistNames } from './OnlineItems.tsx';
import { bestOnlineMatch, type OnlineBest } from './onlineRelevance.ts';
import type { OnlineCategory } from './onlineSearch.ts';
import {
  OnlineAlbumTile,
  OnlineArt,
  OnlineArtistTile,
  OnlinePlaylistTile,
  refKey,
} from './OnlineTiles.tsx';
import { OnlineVideoListTile, OnlineVideoTrackTile } from './OnlineVideoTiles.tsx';
import { useOnlineDrag } from './useOnlineDrag.ts';
import { FavoriteStarMark } from '../../../track/TitleMarks.tsx';
import { FACT_GAP } from '../../../kit/factGap.ts';

/** 最佳匹配按最大一档的边长取图，CSS 像素 */
const BEST_ART = 176;
/** 曲目本身是视频时，视频排几行 */
const VIDEO_ROWS = 2;

export interface OnlineOverviewProps {
  readonly text: string;
  readonly artists: readonly MusicArtist[];
  readonly albums: readonly MusicAlbum[];
  readonly tracks: readonly MusicTrack[];
  readonly playlists: readonly MusicPlaylist[];
  readonly mvs: readonly MusicTrack[];
  /** 这个平台没有、别的平台有的歌，自成一段排在曲目下面 */
  readonly elsewhere: readonly MusicTrack[];
  /** 同 `elsewhere`，是专辑，排在艺人与专辑下面 */
  readonly elsewhereAlbums: readonly MusicAlbum[];
  /** 还在取第一页的类别：那一节画骨架；艺人、专辑、曲目都取到之前不出最佳匹配，免得它中途换人 */
  readonly pending: readonly MusicSearchKind[];
  /** 节标题与它的箭头切到那一类 */
  onChoose(category: Exclude<OnlineCategory, 'all'>): void;
  /** 起播一首曲目或一支 MV */
  onPlay(track: MusicTrack): unknown;
  tileActions(item: MusicAlbum | MusicArtist | MusicPlaylist): ObjectTileActions;
  /** 曲目由调用方画：选区、焦点与菜单归它。`foreign` 为真时画的是 `elsewhere` */
  renderTracks(tracks: readonly MusicTrack[], foreign?: boolean): ReactNode;
  /** 曲目本身是视频：曲目与歌单两节排成视频图块，节名照视频叫，不出最佳匹配 */
  readonly videos?: boolean;
  /** 视频、MV 与最佳匹配的右键与「更多」 */
  onTrackMenu(track: MusicTrack, at: TablePoint): void;
}

function OnlineBestCard({
  best,
  onPlay,
  onTrackMenu,
  tileActions,
}: { readonly best: OnlineBest } & Pick<
  OnlineOverviewProps,
  'onPlay' | 'onTrackMenu' | 'tileActions'
>) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const opener = useService(objectOpenerKey);
  const drag = useOnlineDrag();
  const cover = best.kind === 'artist' ? best.item.avatar : best.item.artwork;
  const look = {
    art: <OnlineArt cover={cover} size={BEST_ART} round={best.kind === 'artist'} />,
    keysTheme: (key: ReactNode) => (
      <CoverTheme
        url={cover ? onlineCoverUrl(cover, BEST_ART * (globalThis.devicePixelRatio || 1)) : ''}
        reuse
      >
        {key}
      </CoverTheme>
    ),
    dataset: { 'data-online-best': best.kind },
  };
  const line = (parts: readonly (string | null | undefined)[]) =>
    parts.filter(Boolean).join(FACT_GAP);
  if (best.kind === 'track') {
    const { item } = best;
    const song = musicTrackLinks(item).song?.ref;
    return (
      <BestCard
        {...look}
        title={item.title}
        titleMark={<FavoriteStarMark kind="track" target={item.ref} />}
        detail={line([t('search.kindTrack'), artistNames(item), item.album?.title])}
        onOpen={() => (song ? void opener.open(song) : onPlay(item))}
        onPlay={() => onPlay(item)}
        onMenu={(at) => onTrackMenu(item, at)}
        onDragStart={(event) => drag.tracks(event, [item], item)}
      />
    );
  }
  const actions = tileActions(best.item);
  if (best.kind === 'album')
    return (
      <BestCard
        {...look}
        title={best.item.title}
        titleMark={<FavoriteStarMark kind="album" target={best.item.ref} />}
        detail={line([
          t('search.kindAlbum'),
          artistNames(best.item),
          best.item.releaseDate?.slice(0, 4),
        ])}
        onOpen={actions.onOpen}
        onPlay={actions.onPlay}
        onMenu={actions.onMenu}
        onDragStart={(event) => drag.list(event, best.item)}
      />
    );
  const { albumCount, trackCount } = best.item;
  return (
    <BestCard
      {...look}
      round
      title={best.item.name}
      titleMark={<FavoriteStarMark kind="artist" target={best.item.ref} />}
      detail={line([
        t('search.kindArtist'),
        albumCount === null
          ? null
          : t(plural(albumCount, 'album.countOne', 'album.count'), { count: albumCount }),
        trackCount === null
          ? null
          : t(plural(trackCount, 'album.menuTracksOne', 'album.menuTracks'), { count: trackCount }),
      ])}
      onOpen={actions.onOpen}
      onPlay={actions.onPlay}
      onMenu={actions.onMenu}
    />
  );
}

/**
 * 在线结果的「全部」：最佳匹配与曲目并排，接着是别的平台上的歌曲，艺人与专辑并排，
 * 接着是别的平台上的专辑，下面是歌单与 MV 各一排；
 * 排进最佳匹配的那一项不在下面重复
 */
export function OnlineOverview({
  text,
  artists,
  albums,
  tracks,
  playlists,
  mvs,
  elsewhere,
  elsewhereAlbums,
  pending,
  onChoose,
  onPlay,
  tileActions,
  renderTracks,
  videos = false,
  onTrackMenu,
}: OnlineOverviewProps) {
  const t = useAtomValueRawSync(translateAtom);
  const settled = !pending.some(
    (kind) => kind === 'artist' || kind === 'album' || kind === 'track',
  );
  const best = settled && !videos ? bestOnlineMatch(text, artists, tracks, albums) : null;
  const others = <T extends { readonly ref: { readonly id: string } }>(
    items: readonly T[],
    kind: MusicSearchKind,
  ) => items.filter((item) => !(best?.kind === kind && best.item.ref.id === item.ref.id));
  const label = (category: Exclude<OnlineCategory, 'all'>) =>
    t(onlineCategoryLabel(category, videos));
  const shownArtists = others(artists, 'artist');
  const shownAlbums = others(albums, 'album');
  const shownTracks = others(tracks, 'track');

  const faces = shownArtists.length ? (
    <ArtistFaces
      id="online-artists"
      title={label('artists')}
      items={shownArtists}
      onOpen={() => onChoose('artists')}
      keyOf={refKey}
      render={(artist) => <OnlineArtistTile artist={artist} {...tileActions(artist)} />}
    />
  ) : pending.includes('artist') ? (
    <FacesSkeleton id="online-artists" title={label('artists')} />
  ) : null;
  const videoGrid = <T extends MusicTrack | MusicPlaylist>(
    category: 'tracks' | 'playlists',
    items: readonly T[],
    rows: number,
    render: (item: T) => ReactNode,
  ) =>
    items.length ? (
      <HomeRow
        section={`online-${category}`}
        title={label(category)}
        onOpen={() => onChoose(category)}
      >
        <CoverGrid
          shape={VIDEO_GRID_SHAPE}
          keyOf={refKey}
          previewRows={rows}
          items={items}
          label={label(category)}
          render={render}
        />
      </HomeRow>
    ) : pending.includes(category === 'tracks' ? 'track' : 'playlist') ? (
      <TilesSkeleton id={`online-${category}`} title={label(category)} video />
    ) : null;
  const videoTile = (track: MusicTrack) => (
    <OnlineVideoTrackTile
      track={track}
      onPlay={() => onPlay(track)}
      onMenu={(at) => onTrackMenu(track, at)}
    />
  );

  if (videos)
    return (
      <>
        {videoGrid('tracks', tracks, VIDEO_ROWS, videoTile)}
        {videoGrid('playlists', playlists, 1, (playlist) => (
          <OnlineVideoListTile playlist={playlist} {...tileActions(playlist)} />
        ))}
        {faces}
      </>
    );
  return (
    <>
      <OverviewSplit
        keepSide
        side={
          best ? (
            <HomeRow section="online-best" title={t('search.best')}>
              <OnlineBestCard
                best={best}
                onPlay={onPlay}
                onTrackMenu={onTrackMenu}
                tileActions={tileActions}
              />
            </HomeRow>
          ) : settled ? null : (
            <BestSkeleton id="online-best" title={t('search.best')} />
          )
        }
        main={
          shownTracks.length ? (
            <HomeRow
              section="online-tracks"
              title={label('tracks')}
              onOpen={() => onChoose('tracks')}
            >
              {renderTracks(shownTracks)}
            </HomeRow>
          ) : pending.includes('track') ? (
            <TracksSkeleton id="online-tracks" title={label('tracks')} />
          ) : null
        }
      />
      {elsewhere.length > 0 && (
        <HomeRow section="online-elsewhere" title={t('online.elsewhere')}>
          {renderTracks(elsewhere, true)}
        </HomeRow>
      )}
      <OverviewSplit
        side={faces}
        main={
          shownAlbums.length ? (
            <TileRail
              id="online-albums"
              title={label('albums')}
              items={shownAlbums}
              onOpen={() => onChoose('albums')}
              keyOf={refKey}
              render={(album, side) => (
                <OnlineAlbumTile album={album} size={side} {...tileActions(album)} />
              )}
            />
          ) : pending.includes('album') ? (
            <TilesSkeleton id="online-albums" title={label('albums')} />
          ) : null
        }
      />
      <ElsewhereAlbums albums={elsewhereAlbums} tileActions={tileActions} />
      <TileRail
        id="online-playlists"
        title={label('playlists')}
        items={playlists}
        onOpen={() => onChoose('playlists')}
        keyOf={refKey}
        render={(playlist, side) => (
          <OnlinePlaylistTile playlist={playlist} size={side} {...tileActions(playlist)} />
        )}
      />
      <TileRail
        id="online-mvs"
        title={label('mvs')}
        items={mvs}
        size={VIDEO_GRID_SHAPE.size}
        onOpen={() => onChoose('mvs')}
        keyOf={refKey}
        render={videoTile}
      />
    </>
  );
}
