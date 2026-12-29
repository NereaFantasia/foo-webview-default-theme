import type { MessageKey } from '../../../i18n/en.ts';
import type { Translate } from '../../../i18n/translate.ts';
import { SEARCH_CATEGORY_LABELS } from '../../../nav/places.ts';
import { PLATFORM_LABELS } from '../../../playback/musicPlatforms.ts';
import type { MusicSearchKind } from '../../../server/musicProtocol.ts';
import type { MusicPlatform } from '../../../server/musicObjects.ts';
import type { OnlineCategory } from './onlineSearch.ts';

export const ONLINE_KIND_OF = {
  artists: 'artist',
  albums: 'album',
  tracks: 'track',
  playlists: 'playlist',
  mvs: 'mv',
} as const satisfies Record<Exclude<OnlineCategory, 'all'>, MusicSearchKind>;

/** 各类结果的名称，与分类页签同一套写法 */
export const ONLINE_KIND_LABELS = {
  artist: 'search.artists',
  album: 'search.albums',
  track: 'search.tracks',
  playlist: 'online.playlists',
  mv: 'online.mvs',
} as const satisfies Record<MusicSearchKind, MessageKey>;

/** 分类的名字：曲目本身是视频的平台，曲目与歌单两类叫视频与多 P 视频 */
export function onlineCategoryLabel(category: OnlineCategory, videos: boolean): MessageKey {
  if (videos && category === 'tracks') return 'online.videos';
  if (videos && category === 'playlists') return 'online.videoSets';
  return SEARCH_CATEGORY_LABELS[category];
}

/** 平台能搜的种类里有没有这个分类；「全部」始终可选 */
function platformSearches(
  searchable: readonly MusicSearchKind[],
  category: OnlineCategory,
): boolean {
  return category === 'all' || searchable.includes(ONLINE_KIND_OF[category]);
}

/** 此刻能显示的分类：平台搜不了 `category` 时是「曲目」 */
export function searchableCategory(
  searchable: readonly MusicSearchKind[],
  category: OnlineCategory,
): OnlineCategory {
  return platformSearches(searchable, category) ? category : 'tracks';
}

/** 这个平台搜不了的分类与写在页签提示里的原因 */
export function unavailableCategories(
  t: Translate,
  platform: MusicPlatform,
  searchable: readonly MusicSearchKind[],
): Partial<Record<OnlineCategory, string>> {
  const result: Partial<Record<OnlineCategory, string>> = {};
  for (const category of ['artists', 'albums', 'tracks', 'playlists', 'mvs'] as const) {
    const kind = ONLINE_KIND_OF[category];
    if (!searchable.includes(kind))
      result[category] = t('online.kindUnavailable', {
        platform: t(PLATFORM_LABELS[platform]),
        kind: t(ONLINE_KIND_LABELS[kind]),
      });
  }
  return result;
}
