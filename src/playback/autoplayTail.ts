import type { Track } from 'foo-webview-sdk';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { trackKeyOf } from './playbackContract.ts';
import { playbackSourceAtom, type PlaybackSource } from './playbackSource.ts';
import { upListAtom } from './queue/upNext.ts';

type KeyedTrack = Pick<Track, 'path' | 'subsong'>;

const keysAtom = atom<ReadonlySet<string>>(new Set<string>());

/** 自动播放接进播放序列的曲目（`trackKeyOf`），含已播过的。起播新的队列后清空 */
export const autoplayKeysAtom: Atom<ReadonlySet<string>> = atom((get) => get(keysAtom));

export function setAutoplayKeys(store: Store, keys: Iterable<string>): void {
  store.set(keysAtom, new Set(keys));
}

/** 用户另行安排了位置的曲目不再算自动播放接上的 */
export function adoptAutoplay(store: Store, tracks: readonly KeyedTrack[]): void {
  const taken = new Set(tracks.map(trackKeyOf));
  const keys = [...store.get(keysAtom)];
  const left = keys.filter((key) => !taken.has(key));
  if (left.length < keys.length) setAutoplayKeys(store, left);
}

/** 末尾连续有几首是自动播放接上的 */
export function tailLength(tracks: readonly KeyedTrack[], keys: ReadonlySet<string>): number {
  let count = 0;
  while (count < tracks.length) {
    const track = tracks[tracks.length - 1 - count];
    if (!track || !keys.has(trackKeyOf(track))) break;
    count += 1;
  }
  return count;
}

/**
 * 「接下来」从第几行起是自动播放接上的，偏移从 0 起；没有时为 null。末尾的行还没读到，或列出的是整个队列时也为 null
 */
export const autoplayStartAtom: Atom<number | null> = atom((get) => {
  const keys = get(keysAtom);
  const { rows, total, whole } = get(upListAtom);
  if (!keys.size || whole || rows.at(-1)?.offset !== total - 1) return null;
  const count = tailLength(
    rows.map((row) => row.track),
    keys,
  );
  return count ? total - count : null;
});

/** 自动播放那一段的标题排在「接下来」的第几行之前；没有这一段，或前面没有别的行时为 null */
export const autoplaySplitAtom: Atom<number | null> = atom((get) => get(autoplayStartAtom) || null);

/** 这一首是从哪里起播的；自动播放接上的曲目不来自那里，答 null */
export function sourceOfTrack(store: Store, track: KeyedTrack): PlaybackSource | null {
  return store.get(keysAtom).has(trackKeyOf(track)) ? null : store.get(playbackSourceAtom);
}
