import { defineLocalPref, storedRecord, type PrefStorage } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';

export const MAIN_FRAME_KEY = 'default-theme.main-frame.v1';

/** 与 Windows 11 窗口的三种圆角一一对应：直角、小圆角、标准圆角 */
export const FRAME_RADII = ['none', 'small', 'standard'] as const;
export const FRAME_SHADOWS = ['none', 'standard', 'deep'] as const;
export const FRAME_GUTTERS = ['compact', 'standard', 'roomy'] as const;

export type FrameRadius = (typeof FRAME_RADII)[number];
export type FrameShadow = (typeof FRAME_SHADOWS)[number];
export type FrameGutter = (typeof FRAME_GUTTERS)[number];

/** 主视图外框：圆角、边线、阴影与四周留白 */
export interface MainFrame {
  readonly radius: FrameRadius;
  readonly stroke: boolean;
  readonly shadow: FrameShadow;
  readonly gutter: FrameGutter;
}

export const MAIN_FRAME_DEFAULTS: MainFrame = {
  radius: 'standard',
  stroke: true,
  shadow: 'none',
  gutter: 'standard',
};

function choice<T extends string>(choices: readonly T[], value: unknown, fallback: T): T {
  return choices.find((entry) => entry === value) ?? fallback;
}

/** 存档逐项校验，认不出的项取缺省 */
const framePref = defineLocalPref<MainFrame>({
  key: MAIN_FRAME_KEY,
  fallback: MAIN_FRAME_DEFAULTS,
  parse(raw) {
    const saved = storedRecord(raw);
    const fallback = MAIN_FRAME_DEFAULTS;
    return {
      radius: choice(FRAME_RADII, saved.radius, fallback.radius),
      stroke: typeof saved.stroke === 'boolean' ? saved.stroke : fallback.stroke,
      shadow: choice(FRAME_SHADOWS, saved.shadow, fallback.shadow),
      gutter: choice(FRAME_GUTTERS, saved.gutter, fallback.gutter),
    };
  },
  format: (value) => JSON.stringify(value),
});

export const mainFrameAtom = framePref.atom;

/** 读取外框存档，须在首帧之前调用 */
export function loadMainFrame(store: Store, storage?: PrefStorage | null): void {
  framePref.load(store, storage);
}

export function resetMainFrame(store: Store): void {
  framePref.reset(store);
}

export function chooseMainFrame<K extends keyof MainFrame>(
  store: Store,
  key: K,
  value: MainFrame[K],
  storage?: PrefStorage | null,
): void {
  framePref.set(store, { ...store.get(framePref.atom), [key]: value }, storage);
}
