import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';

const columnsAtom = atom(0);

/** 歌词栏正显示歌词，或歌词还在读取。背景据此压暗；读取期间也算，换曲时背景不会亮起又变暗 */
export const lyricsShownAtom: Atom<boolean> = atom((get) => get(columnsAtom) > 0);

/** 标记一个歌词栏正在显示，返回撤销标记的函数。换版式时新旧两栏会短暂并存，所以按个数记 */
export function markLyricsShown(store: Store): () => void {
  store.set(columnsAtom, (count) => count + 1);
  return () => store.set(columnsAtom, (count) => count - 1);
}
