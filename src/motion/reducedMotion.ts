import { atom, type Atom } from 'jotai/vanilla';
import { choiceCodec, defineLocalPref, type PrefStorage } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';
import { syncMediaQuery, type MatchMedia } from '../theme/mediaQuery.ts';

const QUERY = '(prefers-reduced-motion: reduce)';
const systemAtom = atom(false);

/** 动效档位。`system` 跟随系统设置，`reduce` 始终减弱 */
export const MOTION_CHOICES = ['system', 'reduce'] as const;
export type MotionChoice = (typeof MOTION_CHOICES)[number];

export const MOTION_STORAGE_KEY = 'default-theme.motion.v1';

const choicePref = defineLocalPref<MotionChoice>({
  key: MOTION_STORAGE_KEY,
  fallback: 'system',
  ...choiceCodec(MOTION_CHOICES),
});

export const motionChoiceAtom: Atom<MotionChoice> = choicePref.atom;

/** 系统是否要求减弱动态效果。在 Windows 中对应「设置 → 辅助功能 → 视觉效果 → 动画效果」关闭 */
export const systemReducedMotionAtom: Atom<boolean> = atom((get) => get(systemAtom));

/**
 * 主题的动效是否减弱。档位为 `reduce`，或系统要求减弱时为 true。此时动画应直接到达终态，时长通过 `motionDuration` 取得
 * 样式表里的循环动画按根元素的 `data-reduced-motion` 停下，不用只认系统设置的 `prefers-reduced-motion`
 */
export const reducedMotionAtom: Atom<boolean> = atom(
  (get) => get(choicePref.atom) === 'reduce' || get(systemAtom),
);

/** 使系统设置部分跟随 `matchMedia`，返回停止跟随的函数。没有 `matchMedia` 时视为系统不要求减弱 */
export function watchReducedMotion(store: Store, source: MatchMedia | null): () => void {
  return syncMediaQuery(store, systemAtom, QUERY, source);
}

/** 读取已保存的档位并写入 `store`，应在首帧之前调用一次 */
export function loadMotionChoice(store: Store, storage?: PrefStorage | null): void {
  choicePref.load(store, storage);
}

export function chooseMotion(
  store: Store,
  choice: MotionChoice,
  storage?: PrefStorage | null,
): void {
  choicePref.set(store, choice, storage);
}
