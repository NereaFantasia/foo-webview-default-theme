import type { BrandVariants } from '@fluentui/react-components';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import { playbackAtom } from '../playback.ts';
import type { PlaybackState } from '../playbackContract.ts';

/** 开始叠之前提前多久亮起，秒 */
export const LEAD_S = 10;
/** 叠完之后多久退尽，秒 */
export const TRAIL_S = 2;

/** 已经排好、界面据此提示的一次过渡。曲内的位置都以秒计 */
export interface TransitionCue {
  /** 上一首的那一次打开，见 `PlaybackState.opened` */
  readonly opened: number;
  /** 两首叠着的时长，秒 */
  readonly length: number;
  /** 开始叠之后多久播放器换到下一首，秒 */
  readonly switchAt: number;
  /** 上一首：从 `leaveAt` 开始叠 */
  readonly from: { readonly duration: number; readonly leaveAt: number };
  /** 下一首：叠完时播到 `enterAt` */
  readonly to: { readonly duration: number; readonly enterAt: number };
  /** 两首各自的强调色。下一首的还没取到时与上一首相同 */
  readonly ramps: { readonly from: BrandVariants; readonly to: BrandVariants };
  /** 播放器换到下一首的时刻，取自 `performance.now()`；还没换时为 null */
  readonly switchedAt: number | null;
}

const cueAtom = atom<TransitionCue | null>(null);

export const transitionCue = {
  get: (store: Store): TransitionCue | null => store.get(cueAtom),
  set: (store: Store, cue: TransitionCue | null): void => store.set(cueAtom, cue),
  /** 改 `opened` 那一次的内容；已经换成别的或撤掉时不动 */
  amend(store: Store, opened: number, change: Partial<TransitionCue> | null): void {
    const cue = store.get(cueAtom);
    if (cue?.opened === opened) store.set(cueAtom, change && { ...cue, ...change });
  },
};

/** 此刻离开始叠多少秒，还没开始时为负。已经换曲、而换曲的时刻还没记下时为 null */
export function transitionTime(
  cue: TransitionCue,
  playback: Pick<PlaybackState, 'opened' | 'position'>,
  now: number,
): number | null {
  // 换曲之后按时钟推算：新的一首刚打开时位置先报 0
  if (cue.switchedAt !== null) return cue.switchAt + (now - cue.switchedAt) / 1000;
  return playback.opened === cue.opened ? playback.position - cue.from.leaveAt : null;
}

/** 该在界面上显示的过渡：从开始叠的前 `LEAD_S` 秒到叠完退尽为止，其余时候为 null */
export const liveTransitionAtom: Atom<TransitionCue | null> = atom((get) => {
  const cue = get(cueAtom);
  if (!cue || cue.switchedAt !== null) return cue;
  const time = transitionTime(cue, get(playbackAtom), 0);
  return time !== null && time >= -LEAD_S ? cue : null;
});

/** 已经排好、还没开始叠的过渡从上一首的第几秒叠起，进度条据此标出起点。开始叠之后与没有过渡时为 null */
export const transitionStartAtom: Atom<number | null> = atom((get) => {
  const cue = get(cueAtom);
  if (!cue || cue.switchedAt !== null) return null;
  const time = transitionTime(cue, get(playbackAtom), 0);
  return time !== null && time < 0 ? cue.from.leaveAt : null;
});
