import type { MessageKey } from '../../i18n/en.ts';
import type { FavoriteTab } from '../../nav/places.ts';
import type { FavoriteKind } from '../../server/musicFavorites.ts';
import type { TrackSortField, WallSortField } from './favoritesRows.ts';

/** 资料库首页以外的各类 */
export type FavoriteCategory = Exclude<FavoriteTab, 'overview'>;

/** 分类对应哪一种收藏 */
export const TAB_KINDS = {
  tracks: 'track',
  albums: 'album',
  artists: 'artist',
  playlists: 'playlist',
} as const satisfies Record<FavoriteCategory, FavoriteKind>;

export const TAB_LABELS = {
  tracks: 'favorites.tab.tracks',
  albums: 'favorites.tab.albums',
  artists: 'favorites.tab.artists',
  playlists: 'favorites.tab.playlists',
} as const satisfies Record<FavoriteCategory, MessageKey>;

export const TRACK_SORT_LABELS = {
  added: 'favorites.added',
  title: 'table.title',
  artist: 'table.artist',
  album: 'table.album',
  duration: 'table.duration',
  platform: 'favorites.platform',
} as const satisfies Record<TrackSortField, MessageKey>;
export const WALL_SORT_LABELS = {
  added: 'favorites.added',
  name: 'favorites.sortName',
} as const satisfies Record<WallSortField, MessageKey>;

export const FAVORITES_TEXT = {
  find: 'favorites.find',
  added: 'favorites.added',
  empty: 'favorites.empty',
  failed: 'favorites.failed',
  stale: 'favorites.stale',
  staleReason: 'favorites.staleReason',
  noMatches: 'favorites.noMatches',
} as const satisfies Record<string, MessageKey>;
type FavoritesText = Readonly<Record<keyof typeof FAVORITES_TEXT, MessageKey>>;

/** 看平台的资料库时的说法 */
export const LIBRARY_TEXT: FavoritesText = {
  find: 'favorites.libraryFind',
  added: 'table.added',
  empty: 'favorites.libraryEmpty',
  failed: 'favorites.libraryFailed',
  stale: 'favorites.libraryStale',
  staleReason: 'favorites.libraryStaleReason',
  noMatches: 'favorites.libraryNoMatches',
};
/** 资料库只看喜爱的时的说法 */
export const LIKED_TEXT: FavoritesText = {
  ...LIBRARY_TEXT,
  empty: 'appleFavorite.empty',
  failed: 'appleFavorite.failed',
  stale: 'appleFavorite.stale',
  staleReason: 'appleFavorite.staleReason',
};
