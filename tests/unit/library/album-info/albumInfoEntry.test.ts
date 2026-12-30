import { createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createAlbumInfoEntry } from '../../../../src/library/album-info/albumInfoEntry.ts';
import { startAlbums } from '../../../../src/library/albums.ts';
import { libraryAnswers } from '../../../fixtures/albumLibrary.ts';
import { albumRow, albumTrackRow } from '../../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const ALPHA = albumRow('Alpha', 'FELT');
const BETA = albumRow('Beta', 'FELT');

it('曲目换成所在的专辑：同一张只算一次，在线曲目与不在媒体库的不算；一张进核对页，几张进批量页', async () => {
  const host = installFakeHost({ answers: libraryAnswers([ALPHA, BETA]) });
  const store = createStore();
  const library = startAlbums(store, host.fb);
  onTestFinished(() => library.dispose());
  await library.ready;
  const single = { open: vi.fn() };
  const batch = { open: vi.fn() };
  const entry = createAlbumInfoEntry(store, { single, batch });
  const track = (album: string, title: string, path?: string) =>
    albumTrackRow(album, 'FELT', title, path ? { path } : {});
  const names = (...tracks: ReturnType<typeof track>[]) =>
    entry.albumsOf(tracks).map(({ name }) => name);

  expect(names(track('Alpha', '1'), track('Alpha', '2'), track('Beta', '1'))).toEqual([
    'Alpha',
    'Beta',
  ]);
  expect(
    names(
      track('Gone', '1'),
      track('', '1'),
      track('Alpha', '1', 'http://127.0.0.1:8123/music/stream/wy/1.mp3?q=320k'),
    ),
  ).toEqual([]);

  entry.open([ALPHA]);
  expect(single.open).toHaveBeenCalledWith(ALPHA);
  entry.open([ALPHA, BETA]);
  expect(batch.open).toHaveBeenCalledWith([ALPHA, BETA]);
});
