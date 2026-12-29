import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useMemo } from 'react';
import { albumKeyOf, type Album, type AlbumKey } from '../../host/libraryContract.ts';
import { useService } from '../../kit/useService.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { albumEntriesAtom, albumEntryKey, albumRowOf } from '../jewel-case/albumEntries.ts';
import { albumShelfKey, shelfQueryAtom, type ShelfAlbums } from '../jewel-case/albumShelf.ts';
import { shelfSortAtom } from '../jewel-case/arrangement.ts';
import type { CaseEntry } from '../jewel-case/JewelCase.tsx';

const NO_ENTRIES = atom<CaseEntry[]>([]);
const NO_ALBUMS = atom<ShelfAlbums>({
  status: 'idle',
  enabled: true,
  albums: [],
  sort: 'albumArtist',
  sections: [],
});
const NO_TRACKS = atom<ReadonlyMap<AlbumKey, readonly LibraryTrack[]>>(new Map());

/**
 * Coverflow 专辑状态的条目、专辑清单的读取状态与起播。不在专辑状态时不算条目，也不读整库曲目；
 * 离开专辑状态时清空搜索词
 */
export function useAlbumShelf(active: boolean) {
  const shelf = useService(albumShelfKey);
  const playback = useService(playbackKey);
  const entriesAtom = useMemo(() => albumEntriesAtom(shelf), [shelf]);
  const entries = useAtomValueRawSync(active ? entriesAtom : NO_ENTRIES);
  const state = useAtomValueRawSync(active ? shelf.albums : NO_ALBUMS);
  useEffect(() => (active ? shelf.wantTracks() : undefined), [shelf, active]);
  const store = useStore();
  useEffect(() => (active ? () => store.set(shelfQueryAtom, '') : undefined), [store, active]);
  // 排序、foo_playcount 的探查结果或整库曲目变了都要再核一次要不要取统计
  const sort = useAtomValueRawSync(shelfSortAtom);
  const statsAvailable = useAtomValueRawSync(shelf.statsAvailable);
  const tracks = useAtomValueRawSync(active ? shelf.tracks : NO_TRACKS);
  useEffect(() => {
    if (active) shelf.syncStats();
  }, [shelf, active, sort, statsAvailable, tracks]);
  const albums = useMemo(
    () => new Map(state.albums.map((album): [string, Album] => [albumEntryKey(album), album])),
    [state.albums],
  );
  /**
   * 起播一只盒子（从第一首）或曲目表里的一行（从这一首）；正在播放的那张或那一首切换暂停
   */
  const play = (key: string) => {
    const box = entries.find((entry) => entry.key === key);
    const owner = box ?? entries.find((entry) => entry.page.rows.some((row) => row.key === key));
    const album = owner && albums.get(owner.key);
    if (!owner || !album) return;
    const index = box ? 0 : owner.page.rows.findIndex((row) => row.key === key);
    if (box ? box.current : owner.page.rows[index]?.current) void playback.playOrPause();
    else void shelf.play(album, index);
  };
  /** 曲目表一行是哪张专辑的第几首；整库曲目里没有这一行时为 undefined */
  const rowOf = (key: string) => {
    const row = albumRowOf(key);
    const album = row && albums.get(row.entry);
    const track = album && row && tracks.get(albumKeyOf(album))?.[row.index];
    return album && row && track ? { entry: row.entry, album, index: row.index, track } : undefined;
  };
  return { entries, state, play, albumOf: (key: string) => albums.get(key), rowOf };
}
