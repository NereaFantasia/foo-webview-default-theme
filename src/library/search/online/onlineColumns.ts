import type { MessageKey } from '../../../i18n/en.ts';

export type OnlineColumn =
  | 'number'
  | 'cover'
  | 'title'
  | 'artist'
  | 'album'
  | 'added'
  | 'quality'
  | 'platform'
  | 'favorite'
  | 'duration'
  | 'menu';

/**
 * 曲目表的几种列：搜索结果不带序号；收藏页带序号、收藏时间与行尾的 ⋯，本地收藏混着几家，心形前再加平台。
 * `library` 是平台的资料库，它的曲目没有添加时间，不出那一列。
 * 列宽写在样式里，按 `data-layout` 取。在线专辑页与歌单页的行不分列，见 `OnlineListTrackRow`
 */
export const ONLINE_TRACK_LAYOUTS = {
  search: ['cover', 'title', 'artist', 'album', 'quality', 'favorite', 'duration'],
  favorites: [
    'number',
    'cover',
    'title',
    'artist',
    'album',
    'added',
    'quality',
    'favorite',
    'duration',
    'menu',
  ],
  library: [
    'number',
    'cover',
    'title',
    'artist',
    'album',
    'quality',
    'favorite',
    'duration',
    'menu',
  ],
  localFavorites: [
    'number',
    'cover',
    'title',
    'artist',
    'album',
    'added',
    'quality',
    'platform',
    'favorite',
    'duration',
    'menu',
  ],
} as const satisfies Record<string, readonly OnlineColumn[]>;
export type OnlineTrackLayout = keyof typeof ONLINE_TRACK_LAYOUTS;

/** 有字的列头；在线列表页的排序字段也照它写 */
export const ONLINE_COLUMN_LABELS = {
  title: 'table.title',
  artist: 'table.artist',
  album: 'table.album',
  added: 'favorites.added',
  quality: 'online.quality',
  duration: 'table.duration',
} as const satisfies Partial<Record<OnlineColumn, MessageKey>>;

export interface OnlineTrackSort {
  /** `number` 是列表本来的顺序 */
  readonly column: OnlineColumn;
  readonly descending: boolean;
}
