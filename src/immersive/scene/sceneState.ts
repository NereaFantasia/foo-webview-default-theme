/**
 * 沉浸场景版式状态模型与纯函数推导
 *
 * 状态仅记录用户直接交互的控制项（侧栏页面、展开方式、场景模式与浏览选中项）；
 * 复合视图结构由 deriveSceneView 统一推导，无内部 atom 状态与副作用
 */

/** 侧栏页面定义：与右上角的侧栏键一一对应 */
export const SIDEBAR_PAGES = ['lyrics', 'queue', 'history'] as const;
export type SidebarPage = (typeof SIDEBAR_PAGES)[number];

/**
 * 场景模式定义：coverflow 临时替代常规预设（原预设隐藏保留，退出时恢复），平面封面与 CD 盒是它的样式；
 * focus 是聚焦歌词，同样临时替代
 */
export const SCENE_MODES = ['none', 'coverflow', 'focus'] as const;
export type SceneMode = (typeof SCENE_MODES)[number];

/** 当前曲目歌词可用性状态 */
export type LyricsAvailability = 'pending' | 'present' | 'absent';

/** 侧栏展开模式：auto 依歌词状态自适应，open 强制展开，closed 强制收起居中 */
export const SIDEBAR_MODES = ['auto', 'open', 'closed'] as const;
export type SidebarMode = (typeof SIDEBAR_MODES)[number];

/** 场景交互状态 */
export interface SceneState {
  readonly page: SidebarPage;
  readonly sidebar: SidebarMode;
  readonly mode: SceneMode;
  /** Coverflow 与 CD 盒模式浏览选中的条目键（null 表示未选中，跟随正在播放曲目） */
  readonly browsed: string | null;
}

/** 决定版式的几项；浏览条目不影响版式 */
export type SceneLayout = Omit<SceneState, 'browsed'>;

/** 视图推导所需的外部环境事实 */
export interface SceneEnv {
  readonly lyrics: LyricsAvailability;
  /** 侧栏空间充裕：由预设根据窗口尺寸评估，不足时退回居中排布 */
  readonly sidebarFits: boolean;
  /** 歌词搜索展开着：期间不因有没有歌词改变居中，免得打断输入 */
  readonly searching: boolean;
  /** 没有歌词时自动收起侧栏。不给时按开启处理（纯函数的缺省），由宿主按偏好给出，偏好缺省是关闭 */
  readonly autoCollapse?: boolean;
}

export interface SceneView {
  readonly mode: SceneMode;
  readonly page: SidebarPage;
  /** 封面列居中状态（涵盖强制收起、自动居中与视口空间不足三种触发源） */
  readonly centered: boolean;
  /** 自动居中标志，供后续推导维持平滑过渡 */
  readonly autoCentered: boolean;
  /** 右上角侧栏键与侧栏入口控件可见性 */
  readonly showTabs: boolean;
  readonly showSidebarEntry: boolean;
  /** 有歌词工具的键。没有歌词而自动居中时也有，这时正需要搜索；手动收起侧栏或放不下侧栏时没有 */
  readonly showLyricsKey: boolean;
  /** 侧栏强制展开标志 */
  readonly sidebarOpen: boolean;
}

/** 沉降视图模型：包含推导视图及其依赖的状态与环境快照 */
export interface SettledView {
  readonly view: SceneView;
  readonly state: SceneLayout;
  readonly sidebarFits: boolean;
}

export function sameSceneView(a: SceneView, b: SceneView): boolean {
  return (
    a.mode === b.mode &&
    a.page === b.page &&
    a.centered === b.centered &&
    a.autoCentered === b.autoCentered &&
    a.showTabs === b.showTabs &&
    a.showSidebarEntry === b.showSidebarEntry &&
    a.showLyricsKey === b.showLyricsKey &&
    a.sidebarOpen === b.sidebarOpen
  );
}

export function sameSettled(a: SettledView, b: SettledView): boolean {
  return a.state === b.state && a.sidebarFits === b.sidebarFits && sameSceneView(a.view, b.view);
}

export function initialSceneState(startPage: SidebarPage): SceneState {
  return { page: startPage, sidebar: 'auto', mode: 'none', browsed: null };
}

/** 切换侧栏目标页面；强制收起状态自动回退为自适应，强制展开状态维持 */
export function selectPage(state: SceneState, page: SidebarPage): SceneState {
  return { ...state, page, sidebar: state.sidebar === 'closed' ? 'auto' : state.sidebar };
}

export function setSidebar(state: SceneState, sidebar: SidebarMode): SceneState {
  return state.sidebar === sidebar ? state : { ...state, sidebar };
}

/** 撤销强制展开，退回按有没有歌词算；强制收起与自动原样返回 */
export function releaseSidebar(state: SceneState): SceneState {
  return state.sidebar === 'open' ? { ...state, sidebar: 'auto' } : state;
}

export function setMode(state: SceneState, mode: SceneMode): SceneState {
  return state.mode === mode ? state : { ...state, mode, browsed: null };
}

/** 更新当前浏览选中的条目；不在 Coverflow 里时保持原状 */
export function browse(state: SceneState, key: string | null): SceneState {
  return state.mode !== 'coverflow' || state.browsed === key ? state : { ...state, browsed: key };
}

/**
 * 计算交由模板呈现的沉降版式视图
 *
 * 用户主动交互或窗口缩放导致空间不足时直接应用新版式；
 * 歌词异步返回引发居中状态变化时标记 glide 为真，由外层调度平滑视图过渡
 */
export function settleView(
  held: SettledView | null,
  state: SceneLayout,
  env: SceneEnv,
): { readonly next: SettledView; readonly glide: boolean } {
  const view = deriveSceneView(state, env, held?.view ?? null);
  const next = { view, state, sidebarFits: env.sidebarFits };
  // 换曲撤销强制展开不经场景动作，没有别处给它起过渡
  const released = held?.state.sidebar === 'open' && state.sidebar === 'auto';
  const glide =
    held !== null &&
    (held.state === state || released) &&
    held.sidebarFits === env.sidebarFits &&
    held.view.centered !== view.centered;
  return { next, glide };
}

/**
 * 依据场景交互状态与环境事实推导瞬时视图结构
 *
 * 歌词请求期间沿用前序自动居中状态以避免切歌闪烁。
 * 播放队列与历史页常驻展开侧栏。歌词搜索展开期间沿用展开前的居中状态。`autoCollapse` 为假时，无歌词亦不执行自动居中收起
 */
export function deriveSceneView(
  state: SceneLayout,
  env: SceneEnv,
  previous: SceneView | null,
): SceneView {
  const onLyrics = state.page === 'lyrics';
  // 搜索或请求中沿用原来的居中状态。强制展开着的侧栏刚被撤销时仍在画面上，也不先收起
  const holding = env.searching || env.lyrics === 'pending';
  const autoCentered =
    env.autoCollapse !== false &&
    onLyrics &&
    (holding ? !!previous?.autoCentered && previous.centered : env.lyrics === 'absent');
  const showKeys = state.mode === 'none' && env.sidebarFits;
  return {
    mode: state.mode,
    page: state.page,
    centered:
      !env.sidebarFits || state.sidebar === 'closed' || (state.sidebar === 'auto' && autoCentered),
    autoCentered,
    showTabs: showKeys,
    showSidebarEntry: showKeys,
    showLyricsKey: showKeys && onLyrics && state.sidebar !== 'closed',
    sidebarOpen: state.sidebar === 'open',
  };
}
