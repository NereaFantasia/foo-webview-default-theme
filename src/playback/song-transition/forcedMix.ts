import { atom, type Atom } from 'jotai/vanilla';
import { defineLocalPref, ON_OFF } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { gridOf } from './appleBeats.ts';
import type { AnalysedTrack } from './autoMix.ts';
import { assumedAnalysis } from './foundBeats.ts';
import type { Excerpt } from './transitionMix.ts';

/** 两首都认不出节拍时假定的拍长，秒 */
const ASSUMED_BEAT_S = 0.5;
/** 记录最多留这么多次 */
const KEPT = 200;

/** 这次构建提供强制混音。正式构建不带这个变量 */
export const forcedMixOffered = (): boolean => import.meta.env.VITE_FORCED_MIX === '1';

const pref = defineLocalPref<boolean>({
  key: 'default-theme.playback.forced-mix.v1',
  fallback: false,
  ...ON_OFF,
});

/** 不合适的两首也叠 */
export const forcedMixAtom: Atom<boolean> = atom((get) => forcedMixOffered() && get(pref.atom));
export const chooseForcedMix = pref.set;

/** 强制之后才叠上的原因：两首速度差得远、规则不收，或哪一首认不出节拍 */
export type Bypassed = 'rules' | 'ending' | 'opening' | 'both';

/** 接好的一次过渡，供听过之后核对 */
export interface MixNote {
  readonly at: string;
  readonly from: string;
  readonly to: string;
  readonly style: string;
  /** 不强制也能叠，或没有叠时为 null */
  readonly bypassed: Bypassed | null;
  /** 离上一首结尾多久开始，秒 */
  readonly leaveBefore: number;
  /** 下一首接回时播到哪里，秒 */
  readonly enterAt: number;
}

const notes = defineLocalPref<readonly unknown[]>({
  key: 'default-theme.playback.mix-notes.v1',
  fallback: [],
  parse: (raw) => {
    try {
      const list: unknown = JSON.parse(raw);
      return Array.isArray(list) ? list : undefined;
    } catch {
      return undefined;
    }
  },
  format: (list) => JSON.stringify(list),
});

/** 强制混音打开时，把接好的一次记在本机 */
export function noteMix(store: Store, note: Omit<MixNote, 'at'>): void {
  if (!store.get(forcedMixAtom)) return;
  const at = new Date().toLocaleString('zh-CN');
  notes.write([...notes.read(), { at, ...note }].slice(-KEPT));
}

export function loadForcedMix(store: Store): void {
  pref.load(store);
}

function beatOf({ flex }: AnalysedTrack): number {
  const { beats } = gridOf(flex);
  return ((beats.at(-1) ?? 0) - (beats[0] ?? 0)) / 1000 / (beats.length - 1);
}

interface Side {
  /** 在本机找到的拍，认不出时为 null */
  readonly found: AnalysedTrack | null;
  readonly excerpt: Excerpt;
  readonly duration: number;
}

/**
 * 强制叠的几种排法，按先后试。两首都有节拍时放宽速度对拍；否则给认不出节拍的那首假定一个与另一首同速的网格，
 * 两首都不变速，只靠滤波叠过去。`soonest` 是上一首最早来得及离开的位置，曲内秒
 */
export function* forcedPairs(
  from: Side,
  to: Side,
  soonest: number,
): Generator<{
  readonly tracks: readonly [AnalysedTrack, AnalysedTrack];
  readonly bypassed: Bypassed;
}> {
  const ending = (beat: number) =>
    assumedAnalysis(beat, from.excerpt, from.duration, true, soonest);
  const opening = (beat: number) => assumedAnalysis(beat, to.excerpt, to.duration, false, 0);
  const { found: ours } = from;
  const { found: theirs } = to;
  const choices = [
    [ours, theirs, 'rules'],
    [theirs && ending(beatOf(theirs)), theirs, 'ending'],
    [ours, ours && opening(beatOf(ours)), 'opening'],
    [ending(ASSUMED_BEAT_S), opening(ASSUMED_BEAT_S), 'both'],
  ] as const;
  for (const [before, after, bypassed] of choices)
    if (before && after) yield { tracks: [before, after], bypassed };
}
