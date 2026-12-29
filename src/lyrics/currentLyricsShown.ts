import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';

const shownAtom = atom(false);
const miniShownAtom = atom(false);

/**
 * `CurrentLyrics` 正挂在界面上，并且这一首有带时间轴的歌词，或歌词还在读。桌面歌词的「主窗口显示歌词时隐藏」据此让开
 * 读取期间也算，换曲时桌面歌词不会闪出来
 */
export const currentLyricsShownAtom: Atom<boolean> = atom((get) => get(shownAtom));

/** 标记为显示，返回撤销标记的函数 */
export function markCurrentLyricsShown(store: Store): () => void {
  store.set(shownAtom, true);
  return () => store.set(shownAtom, false);
}

/** 迷你播放器正显示歌词，或歌词还在读。与上面分开记：沉浸视图开着时，藏在它后面的完整界面没有卸下，上面那个标记仍在 */
export const miniLyricsShownAtom: Atom<boolean> = atom((get) => get(miniShownAtom));

/** 标记为显示，返回撤销标记的函数 */
export function markMiniLyricsShown(store: Store): () => void {
  store.set(miniShownAtom, true);
  return () => store.set(miniShownAtom, false);
}
