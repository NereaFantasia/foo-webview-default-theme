import {
  albumGroupsAtom,
  albumKeyOf,
  groupedAlbumKeyOf,
  type Album,
} from '../../host/libraryContract.ts';
import type { Store } from '../../kit/store.ts';
import type { AlbumInfoEntry } from '../../track/albumInfoEntry.ts';
import { listedAlbum } from '../album-detail/albumDetailOpen.ts';
import { albumsAtom } from '../albums.ts';
import type { AlbumBatchService } from './albumBatch.ts';
import type { AlbumInfoService } from './albumInfo.ts';

export function createAlbumInfoEntry(
  store: Store,
  to: {
    readonly single: Pick<AlbumInfoService, 'open'>;
    readonly batch: Pick<AlbumBatchService, 'open'>;
  },
): AlbumInfoEntry {
  return {
    albumsOf(tracks) {
      const groups = store.get(albumGroupsAtom);
      const list = store.get(albumsAtom);
      const albums = new Map<string, Album>();
      for (const track of tracks) {
        const key = groupedAlbumKeyOf(track, groups);
        const album = key === null ? null : listedAlbum(list, key, groups);
        if (album) albums.set(albumKeyOf(album), album);
      }
      return [...albums.values()];
    },
    open(albums) {
      const [first] = albums;
      if (albums.length === 1 && first) to.single.open(first);
      else if (first) to.batch.open(albums);
    },
  };
}
