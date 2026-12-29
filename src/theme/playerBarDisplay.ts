import type { Atom } from 'jotai/vanilla';
import { defineLocalPref, storedRecord, type PrefStorage } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';

/**
 * 播放栏上显示哪些内容，各形态共用一份，沉浸视图的 Coverflow 播放栏也读它
 *
 * - `remaining`：进度右端写剩余时间；为假时写总长
 * - `rating`：播放栏曲名旁、迷你播放器、队列行、专辑下拉行与曲目信息卡的评分星；关掉后评分仍可在 ⋯ 菜单与
 *   右键菜单里改
 * - `marquee`：放不下的曲名按传送带滚动，迷你播放器也跟着它；为假时截断
 * - `spectrum`：播放栏随拍亮起（`BeatLight`）；关掉后不画，也不为它分析整轨。键名沿用已经写进偏好的那个
 * - `tint`：悬浮栏、顶部悬浮栏与显示屏随封面取色；关掉后是中性色，悬浮栏的底换成条栏的亚克力
 */
export interface PlayerBarDisplay {
  readonly remaining: boolean;
  readonly rating: boolean;
  readonly marquee: boolean;
  readonly spectrum: boolean;
  readonly tint: boolean;
}

export const PLAYER_BAR_DISPLAY_KEY = 'default-theme.player-display.v1';

const DEFAULTS: PlayerBarDisplay = {
  remaining: false,
  rating: true,
  marquee: true,
  spectrum: true,
  tint: true,
};

const pref = defineLocalPref<PlayerBarDisplay>({
  key: PLAYER_BAR_DISPLAY_KEY,
  fallback: DEFAULTS,
  parse(raw) {
    const saved = storedRecord(raw);
    // 认不出的一项只那一项回到缺省
    const read = (name: keyof PlayerBarDisplay): boolean => {
      const value = saved[name];
      return typeof value === 'boolean' ? value : DEFAULTS[name];
    };
    return {
      remaining: read('remaining'),
      rating: read('rating'),
      marquee: read('marquee'),
      spectrum: read('spectrum'),
      tint: read('tint'),
    };
  },
  format: (value) => JSON.stringify(value),
});

export const playerBarDisplayAtom: Atom<PlayerBarDisplay> = pref.atom;

/** 读存档写进 `store`；在首帧之前调 */
export function loadPlayerBarDisplay(store: Store, storage?: PrefStorage | null): void {
  pref.load(store, storage);
}

/** 改一项并记住，立即生效；和此刻一样就不写 */
export function choosePlayerBarDisplay(
  store: Store,
  item: keyof PlayerBarDisplay,
  enabled: boolean,
  storage?: PrefStorage | null,
): void {
  const current = store.get(pref.atom);
  if (current[item] === enabled) return;
  pref.set(store, { ...current, [item]: enabled }, storage);
}

/** 恢复缺省的显示内容；评分星在播放栏以外也用，保持不变 */
export function resetPlayerBarDisplay(store: Store): void {
  pref.set(store, { ...DEFAULTS, rating: store.get(pref.atom).rating });
}
