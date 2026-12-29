import type { KeyChord } from './commandRegistry.ts';

// 曲目表上的键，页面与表格登记、设置页的快捷键一览共用

/** 定位正在播放：接了定位键的曲目表都认 */
export const LOCATE_PLAYING_KEYS: readonly KeyChord[] = [{ key: 'F2' }];

// 以下只用于播放列表页

/** 移除选中的曲目 */
export const REMOVE_TRACKS_KEYS: readonly KeyChord[] = [{ key: 'Delete' }];
/** 重取组封面 */
export const REFRESH_COVERS_KEYS: readonly KeyChord[] = [{ key: 'F5' }];
export const UNDO_KEYS: readonly KeyChord[] = [{ key: 'z', ctrl: true }];
export const REDO_KEYS: readonly KeyChord[] = [
  { key: 'y', ctrl: true },
  { key: 'z', ctrl: true, shift: true },
];
