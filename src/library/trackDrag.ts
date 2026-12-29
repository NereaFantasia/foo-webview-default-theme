import type { LibraryTrack } from 'foo-webview-sdk';
import { trackPathOf, type Album } from '../host/libraryContract.ts';
import type { Translate } from '../i18n/translate.ts';
import type { TrackBatch } from '../track/drop/trackDrop.ts';
import { albumBatchName } from './albumActions.ts';
import type { AlbumDragService } from './albumDrag.ts';
import { batchNameOf } from './TrackMenu.tsx';

type DraggedTrack = Pick<LibraryTrack, 'path' | 'subsong' | 'title' | 'album'>;

/** 拖起的库曲目，一首都没有时答 null。`lead` 是按下的那一首，小卡写它的曲名；拖起分组时不给，写这一组的名字 */
export function dragTracks(
  tracks: readonly DraggedTrack[],
  t: Translate,
  lead?: DraggedTrack,
): TrackBatch | null {
  const [first] = tracks;
  if (!first) return null;
  const name = tracks.length === 1 ? first.title : batchNameOf(tracks, t);
  return {
    title: lead?.title ?? name,
    count: tracks.length,
    name,
    paths: () => Promise.resolve(tracks.map(trackPathOf)),
  };
}

/** 拖起的专辑，曲目在松手后取 */
export function dragAlbums(
  albums: readonly Album[],
  t: Translate,
  drag: Pick<AlbumDragService, 'paths'>,
): TrackBatch | null {
  if (albums.length === 0) return null;
  const name = albumBatchName(albums, t);
  return {
    title: name,
    count: albums.reduce((sum, album) => sum + album.trackCount, 0),
    name,
    paths: () => drag.paths(albums),
  };
}
