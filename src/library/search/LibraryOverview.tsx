import type { LibraryTrackPartial } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import type { DragEvent } from 'react';
import { albumArtistOf, albumYearOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { useService } from '../../kit/useService.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { useTrackLinks } from '../../track/TrackCredits.tsx';
import { AlbumColorTheme } from '../AlbumColorTheme.tsx';
import { albumDetailKey } from '../album-detail/albumDetail.ts';
import { ArtistArt } from '../artists/ArtistArt.tsx';
import { AlbumTileArt } from '../cover-tile/AlbumTileArt.tsx';
import { CoverGrid, STANDARD_GRID_SHAPE } from '../cover-tile/CoverGrid.tsx';
import { ARTIST_GRID_SHAPE, ObjectTile } from '../cover-tile/ObjectTile.tsx';
import { HomeRow } from '../home/HomeRow.tsx';
import { SongArt } from '../SongArt.tsx';
import { BestCard } from './overview/BestCard.tsx';
import { ArtistFaces, OverviewSplit, TileRail } from './overview/Overview.tsx';
import { TrackColumns } from './overview/TrackColumns.tsx';
import { searchHitKey, type MediaHit, type SearchHit } from './searchQuery.ts';
import { SearchResultRow } from './SearchResultRow.tsx';
import type { SearchCategory } from './searchServices.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

type ArtistHit = Extract<SearchHit, { kind: 'artist' }>;
type AlbumHit = Extract<SearchHit, { kind: 'album' }>;
type TrackHit = Extract<SearchHit, { kind: 'track' }>;

export interface LibraryOverviewProps {
  readonly category: SearchCategory;
  readonly best: SearchHit | null;
  readonly artists: readonly ArtistHit[];
  readonly albums: readonly AlbumHit[];
  readonly tracks: readonly TrackHit[];
  readonly scroller: HTMLElement | null;
  readonly active: string | null;
  onActive(key: string | null): void;
  onActivate(hit: SearchHit, play?: boolean): void;
  /** 曲目行的菜单 */
  onMenu(hit: SearchHit, at: TablePoint, selection?: readonly SearchHit[]): void;
  /** 专辑图块与最佳匹配的菜单 */
  onCardMenu(hit: SearchHit, at: TablePoint): void;
  onDrag(hit: SearchHit, event: DragEvent<HTMLElement>, picked?: readonly SearchHit[]): void;
  /** 只看媒体库的某一类 */
  onCategory(category: SearchCategory): void;
}

const hitData = (hit: SearchHit) => ({
  'data-search-hit': encodeURIComponent(searchHitKey(hit)),
});

function TrackBest({
  track,
  onActivate,
  ...card
}: {
  readonly track: LibraryTrackPartial;
  onActivate(play: boolean): void;
  onMenu(at: TablePoint): void;
  onDragStart(event: DragEvent<HTMLElement>): void;
  readonly dataset: Readonly<Record<`data-${string}`, string>>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const opener = useService(objectOpenerKey);
  const album = useService(albumDetailKey).findAlbum(track);
  const song = useTrackLinks(track).song?.ref;
  return (
    <BestCard
      {...card}
      art={album ? <AlbumTileArt album={album} /> : <SongArt album={undefined} size={116} />}
      title={track.title || track.path || ''}
      detail={[t('search.kindTrack'), track.artist, track.album].filter(Boolean).join(FACT_GAP)}
      keysTheme={(key) => <AlbumColorTheme album={album}>{key}</AlbumColorTheme>}
      onOpen={() => (song ? void opener.open(song) : onActivate(false))}
      onPlay={() => onActivate(true)}
    />
  );
}

/**
 * 媒体库结果的预览：「全部」是最佳匹配与曲目并排、艺人与专辑并排；其余分类与在线结果合看时只露一排，
 * 完整的从标题进只看媒体库的那一类。排进最佳匹配的那一项不在下面重复
 */
export function LibraryOverview({
  category,
  best,
  artists,
  albums,
  tracks,
  scroller,
  active,
  onActive,
  onActivate,
  onMenu,
  onCardMenu,
  onDrag,
  onCategory,
}: LibraryOverviewProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const bestKey = category === 'all' && best ? searchHitKey(best) : null;
  const others = <T extends SearchHit>(hits: readonly T[]) =>
    hits.filter((hit) => searchHitKey(hit) !== bestKey);
  const artistTile = (hit: ArtistHit) => (
    <ObjectTile
      round
      art={<ArtistArt artist={hit.artist} />}
      title={hit.artist.name}
      dataset={hitData(hit)}
      onOpen={() => onActivate(hit)}
    />
  );
  const albumTile = (hit: AlbumHit) => {
    const { album } = hit;
    const artist = albumArtistOf(album);
    const year = albumYearOf(album);
    return (
      <ObjectTile
        art={<AlbumTileArt album={album} />}
        title={album.name}
        {...(artist ? { detail: artist, ...(year ? { aside: year } : {}) } : {})}
        dataset={hitData(hit)}
        keysTheme={(keys) => <AlbumColorTheme album={album}>{keys}</AlbumColorTheme>}
        onOpen={() => onActivate(hit)}
        onPlay={() => onActivate(hit, true)}
        onMenu={(at) => onCardMenu(hit, at)}
        onDragStart={(event) => onDrag(hit, event)}
      />
    );
  };
  const trackColumns = (hits: readonly TrackHit[]) => (
    <TrackColumns
      items={hits}
      keyOf={searchHitKey}
      label={t('search.tracks')}
      view="tracks"
      scroller={scroller}
      active={active}
      onActive={onActive}
      onActivate={onActivate}
      onMenu={onMenu}
      renderItem={(hit, props) => (
        <SearchResultRow
          hit={hit}
          option
          {...props}
          onDragStart={(lead, event) =>
            onDrag(lead, event, lead.kind === 'track' ? props.lift(lead) : [lead])
          }
        />
      )}
    />
  );
  if (category === 'tracks') return trackColumns(tracks);
  if (category === 'artists')
    return (
      <CoverGrid
        shape={ARTIST_GRID_SHAPE}
        items={artists}
        keyOf={searchHitKey}
        label={t('search.artists')}
        previewRows={1}
        render={artistTile}
      />
    );
  if (category === 'albums')
    return (
      <CoverGrid
        shape={STANDARD_GRID_SHAPE}
        items={albums}
        keyOf={searchHitKey}
        label={t('search.albums')}
        previewRows={1}
        render={albumTile}
      />
    );

  const media = (hit: MediaHit) => ({
    dataset: hitData(hit),
    onMenu: (at: TablePoint) => onCardMenu(hit, at),
    onDragStart: (event: DragEvent<HTMLElement>) => onDrag(hit, event),
  });
  const card = () => {
    if (!best) return null;
    if (best.kind === 'track')
      return (
        <TrackBest
          {...media(best)}
          track={best.track}
          onActivate={(play) => onActivate(best, play)}
        />
      );
    if (best.kind === 'album') {
      const { album } = best;
      return (
        <BestCard
          {...media(best)}
          art={<AlbumTileArt album={album} />}
          title={album.name}
          detail={[t('search.kindAlbum'), albumArtistOf(album), albumYearOf(album)]
            .filter(Boolean)
            .join(FACT_GAP)}
          keysTheme={(key) => <AlbumColorTheme album={album}>{key}</AlbumColorTheme>}
          onOpen={() => onActivate(best)}
          onPlay={() => onActivate(best, true)}
        />
      );
    }
    const { artist } = best;
    return (
      <BestCard
        round
        art={<ArtistArt artist={artist} />}
        title={artist.name}
        detail={[
          t('search.kindArtist'),
          t(plural(artist.albumCount, 'album.countOne', 'album.count'), {
            count: artist.albumCount,
          }),
          t(plural(artist.trackCount, 'album.menuTracksOne', 'album.menuTracks'), {
            count: artist.trackCount,
          }),
        ].join(FACT_GAP)}
        keysTheme={(key) => key}
        dataset={hitData(best)}
        onOpen={() => onActivate(best)}
      />
    );
  };
  const shownTracks = others(tracks);
  const shownArtists = others(artists);
  const shownAlbums = others(albums);
  return (
    <>
      <OverviewSplit
        keepSide
        side={
          best && (
            <HomeRow section="library-best" title={t('search.best')}>
              {card()}
            </HomeRow>
          )
        }
        main={
          shownTracks.length > 0 && (
            <HomeRow
              section="library-tracks"
              title={t('search.tracks')}
              onOpen={() => onCategory('tracks')}
            >
              {trackColumns(shownTracks)}
            </HomeRow>
          )
        }
      />
      <OverviewSplit
        side={
          shownArtists.length > 0 && (
            <ArtistFaces
              id="library-artists"
              title={t('search.artists')}
              items={shownArtists}
              onOpen={() => onCategory('artists')}
              keyOf={searchHitKey}
              render={artistTile}
            />
          )
        }
        main={
          shownAlbums.length > 0 && (
            <TileRail
              id="library-albums"
              title={t('search.albums')}
              items={shownAlbums}
              onOpen={() => onCategory('albums')}
              keyOf={searchHitKey}
              render={albumTile}
            />
          )
        }
      />
    </>
  );
}
