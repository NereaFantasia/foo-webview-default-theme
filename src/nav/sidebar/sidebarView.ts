import { atom, type Atom } from 'jotai/vanilla';
import { viewportHeldAtom } from '../../host/miniWindow.ts';
import type { Store } from '../../kit/store.ts';
import { PANE_DURATION_MS } from '../../motion/timing.ts';
import type { MatchMedia } from '../../theme/mediaQuery.ts';
import { historyAtom } from '../navHistory.ts';
import { samePlace } from '../places.ts';
import { sidebarPrefsAtom, type SidebarPrefs } from './sidebarPrefs.ts';
import { serviceKey } from '../../kit/serviceKey.ts';

/**
 * 侧边栏此刻怎么呈现，按窗口宽度分三档：
 *
 * - `wide`（≥ 1008）：照用户存的形态（`sidebarPrefs`），能拖、能切图标态；标题栏的键把它整个藏起来或
 *   摆回来
 * - `tight`（641–1007）：没有展开态，只有图标态，不出握柄；标题栏的键与宽档一样把它藏起来或摆回来
 * - `hidden`（≤ 640）：不显示；标题栏的键以浮层展开整张侧边栏
 *
 * 前两档藏起来之后，悬停标题栏的键以浮层预览整张侧边栏。窄的两档只改呈现，不写存档，窗口变宽回来照
 * 存的摆。宽窄按视口的媒体查询认，跨档那一刻才通知，首帧之前就定下，不等量元素
 */
export type SidebarTier = 'wide' | 'tight' | 'hidden';

/** 两档的下界，CSS 像素 */
export const SIDEBAR_TIER_MIN = { wide: 1008, tight: 641 } as const;

const WIDE_QUERY = `(min-width: ${SIDEBAR_TIER_MIN.wide}px)`;
const TIGHT_QUERY = `(min-width: ${SIDEBAR_TIER_MIN.tight}px)`;

/** 窗口至少这么宽，导航行的几组键与窗口三键才排得进同一行（右侧卡的入口收成两个键时），CSS 像素 */
const SINGLE_ROW_QUERY = '(min-width: 481px)';

/** 侧边栏换形态要多久，毫秒：最长的一种动画，再留一点让最后一帧落定 */
export const SIDEBAR_SHIFT_MS = PANE_DURATION_MS.open + 50;

export interface SidebarViewState {
  readonly tier: SidebarTier;
  /** 导航行与窗口三键排得进同一行 */
  readonly singleRow: boolean;
  /** 以浮层展开着；极窄档点键展开，其余两档只在侧栏藏起来时悬停预览 */
  readonly overlay: boolean;
  readonly peeking: boolean;
  /**
   * 侧边栏正在换形态（展开、图标态、不显示之间）。侧边栏里的搜索框在动画结束后才到位或移走，搜索下拉据此重新
   * 取锚点。拖宽拖窄不算
   */
  readonly shifting: boolean;
}

const stateAtom = atom<SidebarViewState>({
  tier: 'wide',
  singleRow: true,
  overlay: false,
  peeking: false,
  shifting: false,
});

export const sidebarViewAtom: Atom<SidebarViewState> = atom((get) => get(stateAtom));

/** 侧边栏此刻呈现成哪样：≤ 640 不显示，其余两档藏起来了就不显示；宽档照存档，641–1007 只有图标态 */
export type SidebarForm = 'expanded' | 'rail' | 'none';

export function sidebarFormOf(
  tier: SidebarTier,
  prefs: Pick<SidebarPrefs, 'hidden' | 'rail'>,
): SidebarForm {
  if (tier === 'hidden' || prefs.hidden) return 'none';
  if (tier === 'tight') return 'rail';
  return prefs.rail ? 'rail' : 'expanded';
}

export interface SidebarViewService {
  /** 极窄档点击切换浮层；悬停预览转为保持打开。其余两档里什么都不做 */
  toggleOverlay(): void;
  /** 完全收起时临时展开，不改存档或转移焦点 */
  peekOverlay(): void;
  closeOverlay(): void;
  dispose(): void;
}

function tierOf(wide: boolean, tight: boolean): SidebarTier {
  if (wide) return 'wide';
  return tight ? 'tight' : 'hidden';
}

/**
 * 跟随窗口宽度定档，并记下侧边栏换形态的时机。去了别的地点（点了浮层里的一项）浮层就关
 * 窗口给迷你播放器用着时不重新定档（`viewportHeldAtom`）。`media` 为 null（node）时恒为宽档
 */
export function startSidebarView(store: Store, media: MatchMedia | null): SidebarViewService {
  const wide = media?.(WIDE_QUERY) ?? null;
  const tight = media?.(TIGHT_QUERY) ?? null;
  const row = media?.(SINGLE_ROW_QUERY) ?? null;
  const currentTier = () => tierOf(wide?.matches ?? true, tight?.matches ?? true);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const update = (patch: Partial<SidebarViewState>) =>
    store.set(stateAtom, { ...store.get(stateAtom), ...patch });
  const form = () => sidebarFormOf(store.get(stateAtom).tier, store.get(sidebarPrefsAtom));

  function shift(): void {
    if (timer !== undefined) clearTimeout(timer);
    update({ shifting: true });
    timer = setTimeout(() => {
      timer = undefined;
      update({ shifting: false });
    }, SIDEBAR_SHIFT_MS);
  }

  const closeOverlay = () => {
    if (store.get(stateAtom).overlay) update({ overlay: false, peeking: false });
  };
  store.set(stateAtom, {
    tier: currentTier(),
    singleRow: row?.matches ?? true,
    overlay: false,
    peeking: false,
    shifting: false,
  });
  let lastForm = form();
  // 形态一变就先亮起 `shifting`，再让界面按新形态排：订阅是同步的，内容区量到新宽度时它已经亮着
  const followForm = () => {
    const next = form();
    if (next === lastForm) return;
    lastForm = next;
    if (store.get(stateAtom).peeking) closeOverlay();
    shift();
  };
  const onTier = () => {
    if (store.get(viewportHeldAtom)) return;
    const tier = currentTier();
    if (tier === store.get(stateAtom).tier) return;
    if (tier !== 'hidden' || store.get(stateAtom).peeking) closeOverlay();
    update({ tier });
    followForm();
  };
  wide?.addEventListener('change', onTier);
  tight?.addEventListener('change', onTier);
  const onRow = () => {
    const singleRow = row?.matches ?? true;
    if (!store.get(viewportHeldAtom) && singleRow !== store.get(stateAtom).singleRow)
      update({ singleRow });
  };
  row?.addEventListener('change', onRow);
  const offHeld = store.sub(viewportHeldAtom, () => {
    onTier();
    onRow();
  });
  const offPrefs = store.sub(sidebarPrefsAtom, followForm);
  let place = store.get(historyAtom).place;
  const offHistory = store.sub(historyAtom, () => {
    const next = store.get(historyAtom).place;
    if (samePlace(next, place)) return;
    place = next;
    closeOverlay();
  });

  return {
    toggleOverlay() {
      const state = store.get(stateAtom);
      if (state.tier === 'hidden')
        update({ overlay: state.peeking || !state.overlay, peeking: false });
    },
    peekOverlay() {
      if (form() === 'none' && !store.get(stateAtom).overlay)
        update({ overlay: true, peeking: true });
    },
    closeOverlay,
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      wide?.removeEventListener('change', onTier);
      tight?.removeEventListener('change', onTier);
      row?.removeEventListener('change', onRow);
      offHeld();
      offPrefs();
      offHistory();
    },
  };
}

export const sidebarViewKey = serviceKey<SidebarViewService>('sidebarView');
