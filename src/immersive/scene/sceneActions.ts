import { atom, type Atom } from 'jotai/vanilla';
import { selectAtom } from 'jotai/vanilla/utils';
import { flushSync } from 'react-dom';
import { defineLocalPref, type LocalPref, type PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { panelOpenAtom } from '../../nav/navHistory.ts';
import {
  browse,
  initialSceneState,
  releaseSidebar,
  selectPage,
  setMode,
  setSidebar,
  type SceneLayout,
  type SceneMode,
  type SceneState,
  type SidebarMode,
  type SidebarPage,
} from './sceneState.ts';
import { attachPressThrough } from './pressThrough.ts';
import { createSceneTransition, type SceneTransition } from './sceneTransition.ts';

/**
 * 场景动作调度中心：管理侧栏、展开模式、场景模式与浏览选择等交互状态及预设切换入口
 *
 * 状态写入统一经过过渡包装与同步提交，避免布局瞬移
 */

export type PresetOrientation = 'landscape' | 'portrait';

const stateAtom = atom<SceneState>(initialSceneState('lyrics'));

/** 场景交互状态（侧栏页、展开方式、模式与浏览条目），只读 */
export const sceneStateAtom: Atom<SceneState> = atom((get) => get(stateAtom));

/**
 * 场景交互状态里除浏览条目以外的几项，其中一项变了才通知。
 * 只看这几项的组件订阅它：Coverflow 与 CD 盒逐只浏览时每秒要换几十次浏览条目，订阅整份状态的会跟着逐次重渲染
 */
export const sceneLayoutAtom: Atom<SceneLayout> = selectAtom(
  stateAtom,
  (state): SceneLayout => state,
  (a, b) => a.page === b.page && a.sidebar === b.sidebar && a.mode === b.mode,
);

/** 正在浏览别处的条目，没在跟随正在播放；只在开始与结束浏览时变 */
export const sceneBrowsingAtom: Atom<boolean> = atom((get) => get(stateAtom).browsed !== null);

/** 预设标识编解码契约（空字符串表示未指定，具体合法性由预设注册表校验） */
const presetId = {
  fallback: '',
  parse: (raw: string) => raw || undefined,
  format: (value: string) => value,
};

const PRESET_PREFS: Readonly<Record<PresetOrientation, LocalPref<string>>> = {
  landscape: defineLocalPref({ key: 'default-theme.immersive.presetLandscape.v1', ...presetId }),
  portrait: defineLocalPref({ key: 'default-theme.immersive.presetPortrait.v1', ...presetId }),
};

/** 横竖屏方向各自持久化的预设标识原子，只读 */
export const presetIdAtoms: Readonly<Record<PresetOrientation, Atom<string>>> = {
  landscape: PRESET_PREFS.landscape.atom,
  portrait: PRESET_PREFS.portrait.atom,
};

/**
 * 直接写某个方向的预设，不走场景过渡：设置编辑点「取消」、而此刻不在预设场景里时用；
 * 在预设场景里换预设走 `SceneActions.switchPreset`
 */
export function choosePresetId(
  store: Store,
  orientation: PresetOrientation,
  id: string,
  storage?: PrefStorage | null,
): void {
  PRESET_PREFS[orientation].set(store, id, storage);
}

/** 加载横竖屏预设持久化记录 */
export function loadPresetChoices(store: Store, storage?: PrefStorage | null): void {
  PRESET_PREFS.landscape.load(store, storage);
  PRESET_PREFS.portrait.load(store, storage);
}

/** 进入视图时重置场景交互状态为初始态（不执行过渡动效） */
export function resetScene(store: Store, startPage: SidebarPage): void {
  store.set(stateAtom, initialSceneState(startPage));
}

/** 手动展开只对展开时的那一首有效，换曲时调用 */
export function releaseSceneSidebar(store: Store): void {
  store.set(stateAtom, releaseSidebar);
}

/**
 * 历史记录场景快照：包含侧栏页、展开方式与当前模式
 *
 * 用于页面后退离开与前进恢复时还原视图版式；队列浏览选中项受队列动态变化影响，不纳入快照
 */
export interface SceneSnapshot {
  readonly page: SidebarPage;
  readonly sidebar: SidebarMode;
  readonly mode: SceneMode;
}

export function captureScene(store: Store): SceneSnapshot {
  const { page, sidebar, mode } = store.get(stateAtom);
  return { page, sidebar, mode };
}

/** 历史记录回退时恢复场景快照（不触发过渡动效） */
export function restoreScene(store: Store, snapshot: SceneSnapshot): void {
  store.set(stateAtom, { ...snapshot, browsed: null });
}

export interface SceneActions {
  /** 选侧栏页：切页，强制收起着就退回自动 */
  selectPage(page: SidebarPage): void;
  /** 强制展开侧栏并切到这一页。两项在同一次过渡中完成：接连起两次过渡时，后一次会打断前一次，动画不再播放 */
  openPage(page: SidebarPage): void;
  /** 展开或收起侧栏；`auto` 退回按有没有歌词算 */
  setSidebar(sidebar: SidebarMode): void;
  setMode(mode: SceneMode): void;
  /** Coverflow 里浏览到某个条目，null 回到跟随正在播放；浏览自带动效，不起视图过渡 */
  browse(key: string | null): void;
  /** 换某个方向的预设；存档写回，下次进视图还是它 */
  switchPreset(orientation: PresetOrientation, id: string, storage?: PrefStorage | null): void;
}

/**
 * 真实环境里的过渡：减弱动效跟页面的设置走，窗口看不见时直接改。浏览面板开着时也直接改：它盖住大半个场景，
 * 而封面的快照会叠到它上面
 */
export function browserSceneTransition(store: Store): SceneTransition {
  return createSceneTransition({
    document: typeof document === 'undefined' ? null : document,
    flush: (update) => flushSync(update),
    reduced: () => store.get(reducedMotionAtom) || store.get(panelOpenAtom),
    catchPress: (skip) => attachPressThrough(document, skip),
  });
}

function sameState(a: SceneState, b: SceneState): boolean {
  return (
    a.page === b.page && a.sidebar === b.sidebar && a.mode === b.mode && a.browsed === b.browsed
  );
}

export function createSceneActions(
  store: Store,
  transition: SceneTransition = browserSceneTransition(store),
): SceneActions {
  /**
   * 更新放进过渡回调里才执行，所以按回调执行那一刻的状态算下一步，连点时各次叠加；
   * 按此刻的状态看是原地不动的不起过渡。
   * 停在 Coverflow 或 CD 盒模式里切页、开合时直接改：这两种模式的舞台自己播动效，整页快照会让 WebGL 画面定格。
   * 进入模式时预设模板整块隐藏，旧画面整页淡出；退出 Coverflow 时舞台自己退场，不叠旧画面；退出聚焦歌词时它整页淡出
   */
  function change(next: (state: SceneState) => SceneState): void {
    const current = store.get(stateAtom);
    const after = next(current);
    if (sameState(current, after)) return;
    if (current.mode !== 'none' && after.mode === current.mode) {
      store.set(stateAtom, next);
      return;
    }
    const focus = after.mode === 'focus' || (current.mode === 'focus' && after.mode === 'none');
    const fade = focus ? 'focus' : after.mode === 'none' ? undefined : 'layout';
    transition(() => store.set(stateAtom, next), fade);
  }

  return {
    selectPage: (page) => change((state) => selectPage(state, page)),
    openPage: (page) => change((state) => setSidebar(selectPage(state, page), 'open')),
    setSidebar: (sidebar) => change((state) => setSidebar(state, sidebar)),
    setMode: (mode) => change((state) => setMode(state, mode)),
    browse: (key) => store.set(stateAtom, (state) => browse(state, key)),
    switchPreset(orientation, id, storage) {
      const pref = PRESET_PREFS[orientation];
      if (store.get(pref.atom) === id) return;
      transition(() => void pref.set(store, id, storage), 'layout');
    },
  };
}
