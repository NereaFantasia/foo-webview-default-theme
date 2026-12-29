import type { Atom } from 'jotai/vanilla';
import { choiceCodec, defineLocalPref, ON_OFF, type PrefStorage } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';

/**
 * 播放栏的形态，连带外壳的排法
 *
 * 播放栏横跨整个窗口时（`bottom`、`titlebar`）直接放在窗口背景上，侧边栏与停靠的右侧卡同样不铺底，只有内容卡成面。
 * 播放栏在内容卡里时（`capsule`、`overhead`），内容卡没有边框，底朝两侧羽化，与侧边栏、右侧卡连成一片。除 `titlebar` 外，
 * 宽窗里侧边栏与内容卡从窗口顶边开始；`capsule`、`overhead` 在窄窗里只要导航行与窗口三键排得进一行也是
 *
 * - `bottom`：底部通栏，横在窗口最下面、侧边栏与内容卡之下，各档宽度都在，窄窗里按宽度收起几个键
 *   导航键与右侧卡入口在宽窗里放在导航行，窄于 1008 时放回标题栏，内容卡里没有导航行
 * - `titlebar`：宽窗把播放控制、音量键与正在播放条放进标题栏；窄于 1008 时换成浮在内容卡底部的胶囊
 *   后退、前进与侧边栏键在内容卡顶部的导航行里，各档宽度都在，导航行右侧是右侧卡各页的入口
 * - `capsule`：各档宽度都是浮在内容卡底部的胶囊；导航键与右侧卡入口在导航行里
 * - `overhead`：播放栏是导航行中间的一条长条，可以展开成卡片。导航行放不下它，或窗口窄于 1008 时，换成胶囊
 *
 * 没有当前曲目时通栏与胶囊都不出。标题栏里的播放控制与音量键留着，只收正在播放条：标题栏的高度与各组
 * 位置不随起播、停止跳动，播放键照样能起播。导航行里的长条也一直在
 *
 * 与侧边栏的形态同一类界面偏好，存 localStorage，不进宿主 config：首帧之前就要定下版式，不等宿主
 * 存的是形态名本身；没有存档、存储被禁或取值不认得，都按缺省 `bottom`。换形态即时生效：标题栏与主窗
 * 都读 `playerBarStyleAtom`
 */
export const PLAYER_BAR_STYLES = ['bottom', 'titlebar', 'capsule', 'overhead'] as const;
export type PlayerBarStyle = (typeof PLAYER_BAR_STYLES)[number];

/** 分大、中、小三档的形态。`overhead` 不分档，换成胶囊时按胶囊的档位排 */
export type SizedPlayerBarStyle = Exclude<PlayerBarStyle, 'overhead'>;

export const DEFAULT_PLAYER_BAR_STYLE: PlayerBarStyle = 'bottom';
export const PLAYER_BAR_STORAGE_KEY = 'default-theme.player-bar.v1';
export const CAPSULE_BLUR_STORAGE_KEY = 'default-theme.capsule-blur.v1';

const stylePref = defineLocalPref<PlayerBarStyle>({
  key: PLAYER_BAR_STORAGE_KEY,
  fallback: DEFAULT_PLAYER_BAR_STYLE,
  ...choiceCodec(PLAYER_BAR_STYLES),
});

export const playerBarStyleAtom: Atom<PlayerBarStyle> = stylePref.atom;

const capsuleBlurPref = defineLocalPref<boolean>({
  key: CAPSULE_BLUR_STORAGE_KEY,
  fallback: true,
  ...ON_OFF,
});

export const capsuleBlurAtom: Atom<boolean> = capsuleBlurPref.atom;

/**
 * 播放栏的样式：`classic` 把封面、曲名与署名直接排在栏里；`lcd` 把它们收进一条带封面与进度线的显示屏
 * 样式不单独选，由档位推出：大档用经典，中、小档用 LCD，窗口放不下 LCD 时退回经典。标题栏本来就是 LCD
 */
export const PLAYER_BAR_SKINS = ['classic', 'lcd'] as const;
export type PlayerBarSkin = (typeof PLAYER_BAR_SKINS)[number];

/** 播放栏的档位，体量由大到小；尺寸与收键见各形态的组件 */
export const PLAYER_BAR_SIZES = ['large', 'medium', 'small'] as const;
export type PlayerBarSize = (typeof PLAYER_BAR_SIZES)[number];

/** 此刻实际呈现的版式：存下的档位按形态与窗口收档、推出样式（`resolvePlayerLayout`） */
export interface PlayerBarLayout {
  readonly skin: PlayerBarSkin;
  readonly size: PlayerBarSize;
}

/** 各形态的缺省档位 */
export const DEFAULT_PLAYER_SIZES: Readonly<Record<SizedPlayerBarStyle, PlayerBarSize>> = {
  bottom: 'large',
  titlebar: 'medium',
  capsule: 'medium',
};

/** 每种形态各存一个档位；换形态后回来仍是上次的。取值不认得按各形态的缺省 */
export const PLAYER_SIZE_STORAGE_KEYS: Readonly<Record<SizedPlayerBarStyle, string>> = {
  bottom: 'default-theme.player-bar-bottom.v1',
  titlebar: 'default-theme.player-bar-titlebar.v1',
  capsule: 'default-theme.player-bar-capsule.v1',
};

const sizePrefs = {
  bottom: defineLocalPref<PlayerBarSize>({
    key: PLAYER_SIZE_STORAGE_KEYS.bottom,
    fallback: DEFAULT_PLAYER_SIZES.bottom,
    ...choiceCodec(PLAYER_BAR_SIZES),
  }),
  titlebar: defineLocalPref<PlayerBarSize>({
    key: PLAYER_SIZE_STORAGE_KEYS.titlebar,
    fallback: DEFAULT_PLAYER_SIZES.titlebar,
    ...choiceCodec(PLAYER_BAR_SIZES),
  }),
  capsule: defineLocalPref<PlayerBarSize>({
    key: PLAYER_SIZE_STORAGE_KEYS.capsule,
    fallback: DEFAULT_PLAYER_SIZES.capsule,
    ...choiceCodec(PLAYER_BAR_SIZES),
  }),
} as const;

export const playerBarSizeAtoms: Readonly<Record<SizedPlayerBarStyle, Atom<PlayerBarSize>>> = {
  bottom: sizePrefs.bottom.atom,
  titlebar: sizePrefs.titlebar.atom,
  capsule: sizePrefs.capsule.atom,
};

/**
 * 进度条的样式，用于底部通栏与胶囊的经典大档（带时间的那一条）与视频页的播放栏：`line` 是细线带手柄；
 * `bar` 是粗条、不画手柄，位置看已播段的右端
 */
export const PROGRESS_STYLES = ['line', 'bar'] as const;
export type ProgressStyle = (typeof PROGRESS_STYLES)[number];

export const PROGRESS_STORAGE_KEY = 'default-theme.player-progress.v1';

const progressPref = defineLocalPref<ProgressStyle>({
  key: PROGRESS_STORAGE_KEY,
  fallback: 'line',
  ...choiceCodec(PROGRESS_STYLES),
});

export const progressStyleAtom: Atom<ProgressStyle> = progressPref.atom;

/** `overhead` 形态的长条怎样展开：指针停上去，或点击 */
export const PLAYER_EXPANDS = ['hover', 'click'] as const;
export type PlayerExpand = (typeof PLAYER_EXPANDS)[number];

export const PLAYER_EXPAND_KEY = 'default-theme.player-expand.v1';

const expandPref = defineLocalPref<PlayerExpand>({
  key: PLAYER_EXPAND_KEY,
  fallback: 'hover',
  ...choiceCodec(PLAYER_EXPANDS),
});

export const playerExpandAtom: Atom<PlayerExpand> = expandPref.atom;

/** `overhead` 形态的长条下面显示正在唱的一句歌词。开着时没有本地歌词的曲目都按歌词设置联网取词，缺省关 */
export const PLAYER_LYRICS_KEY = 'default-theme.player-lyrics.v1';

const lyricsPref = defineLocalPref<boolean>({
  key: PLAYER_LYRICS_KEY,
  fallback: false,
  ...ON_OFF,
});

export const playerLyricsAtom: Atom<boolean> = lyricsPref.atom;

/** 读存档写进 `store`；在首帧之前调 */
export function loadPlayerBarStyle(store: Store, storage?: PrefStorage | null): void {
  stylePref.load(store, storage);
  capsuleBlurPref.load(store, storage);
  for (const pref of Object.values(sizePrefs)) pref.load(store, storage);
  progressPref.load(store, storage);
  expandPref.load(store, storage);
  lyricsPref.load(store, storage);
}

/** 换形态并记住，立即生效；和此刻一样就不写 */
export function choosePlayerBarStyle(
  store: Store,
  style: PlayerBarStyle,
  storage?: PrefStorage | null,
): void {
  stylePref.set(store, style, storage);
}

/** 换某个形态的档位并记住，立即生效；和此刻一样就不写 */
export function choosePlayerBarSize(
  store: Store,
  style: SizedPlayerBarStyle,
  size: PlayerBarSize,
  storage?: PrefStorage | null,
): void {
  const pref = sizePrefs[style];
  if (store.get(pref.atom) === size) return;
  pref.set(store, size, storage);
}

export function choosePlayerExpand(
  store: Store,
  expand: PlayerExpand,
  storage?: PrefStorage | null,
): void {
  expandPref.set(store, expand, storage);
}

export function choosePlayerLyrics(
  store: Store,
  shown: boolean,
  storage?: PrefStorage | null,
): void {
  lyricsPref.set(store, shown, storage);
}

/** 位置、大小、进度条样式、展开方式与歌词都恢复缺省；「悬浮控件背景模糊」单独设置，不在内 */
export function resetPlayerBarStyle(store: Store): void {
  for (const pref of [stylePref, progressPref, expandPref, lyricsPref, ...Object.values(sizePrefs)])
    pref.reset(store);
}

export function chooseProgressStyle(
  store: Store,
  style: ProgressStyle,
  storage?: PrefStorage | null,
): void {
  progressPref.set(store, style, storage);
}

export function chooseCapsuleBlur(
  store: Store,
  enabled: boolean,
  storage?: PrefStorage | null,
): void {
  capsuleBlurPref.set(store, enabled, storage);
}

/** 窗口至少这么宽，标题栏才用大档：640 宽的显示屏加两侧的控制与工具要约 1160，留出余量，CSS 像素 */
export const TITLEBAR_LARGE_MIN_WIDTH = 1280;

/** 内容卡至少这么宽，胶囊才用矩形版式（各档都是）：两侧各放下控制与工具、中间留 300 以上，外框至少约 864 宽；左右各留 16 时卡宽约 896，CSS 像素 */
export const CAPSULE_RECT_MIN_WIDTH = 940;

/** 解析版式要看的环境：窗口所在的宽窄档、窗口宽度够不够标题栏大档、内容卡够不够胶囊的矩形版式 */
export interface PlayerLayoutEnv {
  /** 窗口宽窄档，与侧边栏同一条线：`wide` ≥ 1008，`tight` 641–1007，`hidden` ≤ 640 */
  readonly tier: 'wide' | 'tight' | 'hidden';
  /** 窗口宽度不小于 `TITLEBAR_LARGE_MIN_WIDTH` */
  readonly roomy: boolean;
  /** 内容卡宽度不小于 `CAPSULE_RECT_MIN_WIDTH` */
  readonly cardRoomy: boolean;
}

/**
 * 存下的档位在此刻的窗口里怎么呈现：放不下的就退一档，存档不动，窗口变回来照存的摆
 *
 * - 底部通栏：大档经典，中、小档 LCD；LCD 需要两侧各约 300 放控制与工具，窗口窄于 1008 时用经典
 * - 标题栏：只有 LCD 样式；大档要窗口够宽，不够用中档
 * - 胶囊：内容卡够宽时是矩形，大档经典、中、小档 LCD；不够宽时是药丸（经典样式），大档用中档
 */
export function resolvePlayerLayout(
  style: SizedPlayerBarStyle,
  size: PlayerBarSize,
  env: PlayerLayoutEnv,
): PlayerBarLayout {
  if (style === 'bottom')
    return { skin: size !== 'large' && env.tier === 'wide' ? 'lcd' : 'classic', size };
  if (style === 'titlebar')
    return { skin: 'lcd', size: size === 'large' && !env.roomy ? 'medium' : size };
  if (!env.cardRoomy) return { skin: 'classic', size: size === 'large' ? 'medium' : size };
  return { skin: size === 'large' ? 'classic' : 'lcd', size };
}

/** 胶囊的高度，CSS 像素；主窗据此在内容卡里留出被它盖住的那一截 */
export function capsuleHeightOf(layout: PlayerBarLayout): number {
  const heights =
    layout.skin === 'lcd'
      ? { large: 80, medium: 72, small: 60 }
      : { large: 100, medium: 64, small: 56 };
  return heights[layout.size];
}

/** 外壳此刻怎么排：播放栏在哪、导航键在哪。标题栏与主窗都按它排，两处的判断不会各写一份走样 */
export interface PlayerShell {
  /** 播放控制、音量键与正在播放条在标题栏里 */
  readonly inTitlebar: boolean;
  /** 胶囊浮在内容卡底部 */
  readonly capsule: boolean;
  /** 底部通栏 */
  readonly bottom: boolean;
  /** 播放栏在内容卡里：内容卡没有边框，底朝两侧羽化，三列的间隔固定为 8 */
  readonly panels: boolean;
  /** 侧边栏与内容卡从窗口顶边开始，标题栏只剩窗口三键，⋯ 并进导航行 */
  readonly fullHeight: boolean;
  /** 播放栏是导航行两组键之间的长条；放不下时由主窗换成胶囊 */
  readonly overhead: boolean;
  /** 后退、前进与侧边栏键在内容卡顶部的导航行里；为假时在标题栏左段 */
  readonly navRow: boolean;
  /** 胶囊按哪个形态存的档位排：标题栏形态在窄窗换成胶囊时，用户在设置里选的仍是标题栏的档位 */
  readonly capsuleSizeFrom: SizedPlayerBarStyle;
}

/** 标题栏的高，CSS 像素；盖在页面上的浮层据此让开它 */
export function titlebarHeightOf(shell: PlayerShell): number {
  if (shell.fullHeight) return shell.panels ? 68 : 60;
  return shell.inTitlebar ? 56 : 48;
}

/**
 * 按形态与窗口宽度定外壳的排法；不看有没有当前曲目，标题栏的高度不随起播、停止变
 * `wide` 是窗口宽 1008 以上；`singleRow` 是导航行与窗口三键排得进同一行，播放栏在内容卡里时窄窗只要排得下就仍是一行
 */
export function playerShellOf(style: PlayerBarStyle, wide: boolean, singleRow = wide): PlayerShell {
  const panels = style === 'capsule' || style === 'overhead';
  const fullHeight = panels ? singleRow : style === 'bottom' && wide;
  return {
    inTitlebar: style === 'titlebar' && wide,
    capsule: style === 'capsule' || (style !== 'bottom' && !wide),
    bottom: style === 'bottom',
    panels,
    fullHeight,
    overhead: style === 'overhead' && wide,
    navRow: style !== 'bottom' || wide,
    capsuleSizeFrom: style === 'titlebar' ? 'titlebar' : 'capsule',
  };
}
