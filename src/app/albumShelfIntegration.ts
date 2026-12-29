import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Getter } from 'jotai/vanilla';
import {
  albumGroupsAtom,
  albumKeyOf,
  groupedAlbumKeyOf,
  trackPathOf,
} from '../host/libraryContract.ts';
import { shelfQueryAtom, type AlbumShelfSource } from '../immersive/jewel-case/albumShelf.ts';
import { shelfSortAtom, type ShelfSort } from '../immersive/jewel-case/arrangement.ts';
import { sectionLabelOf } from '../immersive/jewel-case/shelfSections.ts';
import type { Store } from '../kit/store.ts';
import {
  albumSortValue,
  isStatsField,
  sortListAlbums,
  startsDescending,
  type ListSort,
  type ListSortContext,
} from '../library/album-list/listSort.ts';
import { albumSource } from '../library/albumActions.ts';
import { filterAlbums } from '../library/albumSections.ts';
import type { AlbumServices } from '../library/albumServices.ts';
import { fetchAlbumTracks, type AlbumTracksFace } from '../library/albumTracks.ts';
import type { TrackMenuService } from '../library/trackMenu.ts';
import { albumsAtom } from '../library/albums.ts';
import { libraryTracksAtom, type LibraryTracksService } from '../library/libraryTracks.ts';
import { playingAlbumKeyAtom } from '../library/playingAlbum.ts';
import { playStatsAtom, type PlayStatsService } from '../library/playStats.ts';
import type { TrackActionsService } from '../track/trackActions.ts';

/** 按专辑行就能排的字段用不着曲目与播放统计 */
const ROW_ONLY: ListSortContext = {
  tracksOf: () => undefined,
  statsOf: () => undefined,
  seed: 0,
};

/** 架上实际用的排序字段：没装 foo_playcount 时统计字段按专辑艺人排，存着的偏好不改 */
function shelfFieldOf(get: Getter): ShelfSort {
  const stored = get(shelfSortAtom);
  return isStatsField(stored) && get(playStatsAtom).available !== true ? 'albumArtist' : stored;
}

function sortContextOf(get: Getter, sort: ListSort): ListSortContext {
  if (!isStatsField(sort.field)) return ROW_ONLY;
  const { byAlbum, generation } = get(libraryTracksAtom);
  const stats = get(playStatsAtom);
  const byHandle = stats.generation === generation ? stats.byHandle : null;
  return {
    tracksOf: (album) => byAlbum.get(albumKeyOf(album)),
    statsOf: (track) => byHandle?.get(track.handle),
    seed: 0,
  };
}

/**
 * Coverflow 专辑状态的数据：媒体库的专辑清单按搜索词筛、按架上的排序排好，并给出各张在时间轴上的节；
 * 曲目取整库曲目那一份。队列状态只读选中的那一张专辑（`readAlbum`），不为它读整库
 */
export function albumShelfSource(
  store: Store,
  albums: Pick<AlbumServices, 'actions' | 'menu'>,
  list: {
    readonly tracks: Pick<LibraryTracksService, 'want'>;
    readonly stats: Pick<PlayStatsService, 'probe' | 'fetch'>;
    readonly menu: Pick<TrackMenuService, 'prepare'>;
  },
  tracks: Pick<TrackActionsService, 'playLoaded'>,
  host: AlbumTracksFace = fb,
): AlbumShelfSource {
  return {
    albums: atom((get) => {
      const { status, enabled, albums: rows } = get(albumsAtom);
      const field = shelfFieldOf(get);
      const sort: ListSort = { field, descending: startsDescending(field) };
      const context = sortContextOf(get, sort);
      const albums = sortListAlbums(filterAlbums(rows, get(shelfQueryAtom)), sort, context);
      const sections = albums.map((album) =>
        sectionLabelOf(field, albumSortValue(field, album, context)),
      );
      return { status, enabled, albums, sort: field, sections };
    }),
    playing: playingAlbumKeyAtom,
    tracks: atom((get) => get(libraryTracksAtom).byAlbum),
    wantTracks: () => list.tracks.want(),
    albumOf: atom((get) => {
      const groups = get(albumGroupsAtom);
      const rows = new Map(get(albumsAtom).albums.map((album) => [albumKeyOf(album), album]));
      return (track) => {
        const key = groupedAlbumKeyOf(track, groups);
        return (key !== null && rows.get(key)) || null;
      };
    }),
    readAlbum: (album) => fetchAlbumTracks(host, album),
    // 序号指的是架上曲目表里的那一行，起播的就是那一份曲目：专辑服务另取的曲目在曲号相同时按曲名排，
    // 与整库曲目按路径排的次序不同。整库曲目还没读到时架上不列曲目，交给专辑服务
    play(album, index = 0) {
      const rows = store.get(libraryTracksAtom).byAlbum.get(albumKeyOf(album));
      if (!rows) return albums.actions.play(album, index);
      return tracks.playLoaded(
        () => Promise.resolve(rows.map(trackPathOf)),
        index,
        albumSource(album),
      );
    },
    prepareMenu: (album) => void albums.menu.prepare([album]),
    // 曲目取自整库曲目那一份，评分按那一份请求前的戳认
    prepareTrackMenu: (track, play) =>
      void list.menu.prepare([track], track, store.get(libraryTracksAtom).stamp, play),
    statsAvailable: atom((get) => get(playStatsAtom).available),
    syncStats() {
      const { available } = store.get(playStatsAtom);
      if (available === null) void list.stats.probe();
      const loaded = store.get(libraryTracksAtom);
      if (!available || loaded.status !== 'ready' || !isStatsField(store.get(shelfSortAtom)))
        return;
      void list.stats.fetch([...loaded.byHandle.values()], loaded.generation);
    },
  };
}
