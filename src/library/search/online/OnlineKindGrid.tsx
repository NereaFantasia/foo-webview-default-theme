import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlaylist,
  MusicTrack,
} from '../../../server/musicObjects.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { CoverGrid, STANDARD_GRID_SHAPE } from '../../cover-tile/CoverGrid.tsx';
import { ARTIST_GRID_SHAPE, type ObjectTileActions } from '../../cover-tile/ObjectTile.tsx';
import { VIDEO_GRID_SHAPE } from '../../cover-tile/VideoTile.tsx';
import { onlineCategoryLabel } from './onlineCategories.ts';
import type { OnlineKindState } from './onlineSearch.ts';
import { OnlineAlbumTile, OnlineArtistTile, OnlinePlaylistTile, refKey } from './OnlineTiles.tsx';
import { OnlineVideoListTile, OnlineVideoTrackTile } from './OnlineVideoTiles.tsx';

/** 一个分类取到的全部结果排成网格：艺人、专辑、歌单与 MV，以及曲目本身是视频的平台的视频 */
export function OnlineKindGrid({
  category,
  artists,
  albums,
  playlists,
  tracks,
  videos,
  scroller,
  centered = true,
  tileActions,
  onPlay,
  onTrackMenu,
}: {
  readonly category: 'artists' | 'albums' | 'playlists' | 'mvs' | 'tracks';
  readonly artists: OnlineKindState<'artist'>;
  readonly albums: readonly MusicAlbum[];
  readonly playlists: readonly MusicPlaylist[];
  /** 视频或 MV */
  readonly tracks: readonly MusicTrack[];
  readonly videos: boolean;
  readonly scroller: HTMLElement | null;
  /** 艺人的末行居中；与媒体库合看时靠左，两区对齐 */
  readonly centered?: boolean;
  tileActions(item: MusicAlbum | MusicArtist | MusicPlaylist): ObjectTileActions;
  onPlay(track: MusicTrack): void;
  onTrackMenu(track: MusicTrack, at: TablePoint): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const label = t(onlineCategoryLabel(category, videos));
  if (category === 'artists')
    return (
      <CoverGrid
        shape={ARTIST_GRID_SHAPE}
        keyOf={refKey}
        label={label}
        scroller={scroller}
        // 还有下一页时末行会随续页补满，等取完再居中，免得滚到底时末行跳位
        centerTail={centered && artists.cursor === null}
        items={artists.items}
        render={(artist) => <OnlineArtistTile artist={artist} {...tileActions(artist)} />}
      />
    );
  if (category === 'albums')
    return (
      <CoverGrid
        shape={STANDARD_GRID_SHAPE}
        keyOf={refKey}
        label={label}
        scroller={scroller}
        items={albums}
        render={(album, size) => (
          <OnlineAlbumTile album={album} size={size} {...tileActions(album)} />
        )}
      />
    );
  if (category === 'playlists')
    return (
      <CoverGrid
        shape={videos ? VIDEO_GRID_SHAPE : STANDARD_GRID_SHAPE}
        keyOf={refKey}
        label={label}
        scroller={scroller}
        items={playlists}
        render={(playlist, size) =>
          videos ? (
            <OnlineVideoListTile playlist={playlist} {...tileActions(playlist)} />
          ) : (
            <OnlinePlaylistTile playlist={playlist} size={size} {...tileActions(playlist)} />
          )
        }
      />
    );
  return (
    <CoverGrid
      shape={VIDEO_GRID_SHAPE}
      keyOf={refKey}
      label={label}
      scroller={scroller}
      items={tracks}
      render={(track) => (
        <OnlineVideoTrackTile
          track={track}
          onPlay={() => onPlay(track)}
          onMenu={(at) => onTrackMenu(track, at)}
        />
      )}
    />
  );
}
