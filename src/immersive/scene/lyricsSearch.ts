import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';

const openAtom = atom(false);

/**
 * 歌词搜索栏展开状态原子
 *
 * 作为版式外部驱动事实；搜索打开期间侧栏保持原来的开合，不因有没有歌词改变，避免打断输入
 */
export const lyricsSearchOpenAtom: Atom<boolean> = atom((get) => get(openAtom));

/** 设置歌词搜索栏打开状态；工具栏卸载时应重置为 false */
export function setLyricsSearchOpen(store: Store, open: boolean): void {
  store.set(openAtom, open);
}
