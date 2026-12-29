import { atom, type Atom } from 'jotai/vanilla';
import { playbackAtom } from '../playback/playback.ts';
import { albumGroupsAtom, groupedAlbumKeyOf, type AlbumKey } from '../host/libraryContract.ts';

/**
 * 装载着的曲目属于专辑清单里的哪张专辑（暂停时照样算）；停止或没有专辑名时为 null。与专辑清单、过滤词的
 * 曲目级命中同一口径（见 `groupedAlbumKeyOf`）。答的是字符串，播放进度每秒变也不惊动读它的组件
 */
export const playingAlbumKeyAtom: Atom<AlbumKey | null> = atom((get) => {
  const { track, state } = get(playbackAtom);
  if (!track || state === 'stopped') return null;
  return groupedAlbumKeyOf(track, get(albumGroupsAtom));
});

export const playbackPausedAtom: Atom<boolean> = atom(
  (get) => get(playbackAtom).state === 'paused',
);
