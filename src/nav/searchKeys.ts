import type { KeyChord } from './commandRegistry.ts';

/** 打开搜索。主窗口、Coverflow 的专辑搜索与快捷键一览共用 */
export const SEARCH_KEYS: readonly KeyChord[] = [{ key: 'f', ctrl: true }];
