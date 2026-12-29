import type { ContextMenuEntry } from '../../../kit/context-menu/contextMenuItems.ts';
import type { FavoritePlace } from '../../../playback/accountFavorites.ts';
import type { MusicAlbum, MusicArtist, MusicPlaylist } from '../../../server/musicObjects.ts';
import type { useFavoriteMenu } from '../../../track/useFavoriteMenu.ts';

export type FavoriteObject = MusicAlbum | MusicArtist | MusicPlaylist;

/** 菜单里一个专辑、歌单或艺人的收藏项，按对象的种类走对应的一类 */
export function objectFavoriteEntries(
  entries: ReturnType<typeof useFavoriteMenu>,
  item: FavoriteObject,
  place?: FavoritePlace,
): ContextMenuEntry[] {
  if ('releaseDate' in item) return entries('album', [{ ref: item.ref, item }], place);
  if ('cover' in item) return entries('playlist', [{ ref: item.ref, item }], place);
  return entries('artist', [{ ref: item.ref, item }], place);
}
