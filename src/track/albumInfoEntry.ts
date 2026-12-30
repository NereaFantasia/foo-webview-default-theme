import type { Album, TrackAlbumFields } from '../host/libraryContract.ts';
import { serviceKey } from '../kit/serviceKey.ts';

/** 菜单里的「补全专辑信息」。由媒体库实现，曲目菜单统一列出这一项，各页不单独登记 */
export interface AlbumInfoEntry {
  /** 这些曲目所在的专辑，去重；不在媒体库里、没有专辑名的曲目不算 */
  albumsOf(tracks: readonly TrackAlbumFields[]): readonly Album[];
  /** 一张就地打开对话框，几张打开批量页并先查它们 */
  open(albums: readonly Album[]): void;
}

export const albumInfoEntryKey = serviceKey<AlbumInfoEntry>('albumInfoEntry');
