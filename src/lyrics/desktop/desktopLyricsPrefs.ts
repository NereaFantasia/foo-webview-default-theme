import { atom } from 'jotai/vanilla';
import { defineConfigPref, type ConfigValue } from '../../host/configPref.ts';
import { isHotkeyChord } from '../../host/hotkeys.ts';
import { fontWeightOf } from '../../kit/variableFont.ts';
import { fontNameOf } from '../../theme/fontStack.ts';
import type { FocusMotionName } from '../focus/focusStage.ts';

export const DESKTOP_LYRICS_ALIGNS = ['left', 'center', 'right'] as const;
export type DesktopLyricsAlign = (typeof DESKTOP_LYRICS_ALIGNS)[number];

/** `single` 一次只显示当前一句，`multi` 是逐行滚动的歌词 */
export const DESKTOP_LYRICS_MODES = ['single', 'multi'] as const;
export type DesktopLyricsMode = (typeof DESKTOP_LYRICS_MODES)[number];

/** 单句的换句动效 */
export const DESKTOP_LYRICS_MOTIONS = [
  'depth',
  'stage',
] as const satisfies readonly FocusMotionName[];
export type DesktopLyricsMotion = (typeof DESKTOP_LYRICS_MOTIONS)[number];

/** 多行窗口的尺寸，物理像素；切回多行时恢复，位置仍取当前窗口 */
export interface DesktopLyricsSizeMemory {
  readonly width: number;
  readonly height: number;
}

/** 字号与自定义译文字号的取值范围，CSS 像素 */
export const DESKTOP_LYRICS_SIZE_RANGE = { min: 12, max: 96 } as const;
export const DESKTOP_LYRICS_TRANSLATION_RANGE = { min: 10, max: 96 } as const;
/** 工具栏的字号键每次加减多少，CSS 像素 */
export const DESKTOP_LYRICS_SIZE_STEP = 2;

/** `white` 只用白色，未唱的字淡一些；另两档已唱、未唱各一色 */
export const DESKTOP_LYRICS_PALETTES = ['white', 'follow', 'custom'] as const;
export type DesktopLyricsPalette = (typeof DESKTOP_LYRICS_PALETTES)[number];

export const DESKTOP_LYRICS_BACKGROUNDS = ['transparent', 'plate'] as const;
export type DesktopLyricsBackground = (typeof DESKTOP_LYRICS_BACKGROUNDS)[number];

/** 窗口的位置与尺寸，屏幕坐标，物理像素 */
export interface DesktopLyricsBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const DESKTOP_LYRICS_HOTKEYS = ['toggle', 'lock'] as const;
export type DesktopLyricsHotkey = (typeof DESKTOP_LYRICS_HOTKEYS)[number];

/** 多行的动效 */
export interface DesktopMultiMotion {
  /** 离当前行越远越模糊 */
  readonly blur: boolean;
  /** 非当前行略微缩小 */
  readonly scale: boolean;
  readonly hidePassedLines: boolean;
  /** 当前行对齐到窗口的位置，从上往下的比例，0 到 1 */
  readonly alignPosition: number;
}

type PerMode<T> = Readonly<Record<DesktopLyricsMode, T>>;

/** 0.5.2 及更早的版本写下、现在不再使用的几项，原样存回，退回旧版本时照旧读得到 */
const LEGACY_FIELDS = ['size', 'customSize', 'background', 'motionPreset', 'motionCustom'] as const;
type LegacyFields = Readonly<Partial<Record<(typeof LEGACY_FIELDS)[number], ConfigValue>>>;

export interface DesktopLyricsPref {
  /** 上次退出时开着，下次启动照样打开 */
  readonly open: boolean;
  readonly locked: boolean;
  readonly align: DesktopLyricsAlign;
  readonly mode: DesktopLyricsMode;
  /** 当前行的字号，CSS 像素 */
  readonly fontSizes: PerMode<number>;
  readonly backgrounds: PerMode<DesktopLyricsBackground>;
  readonly singleMotion: DesktopLyricsMotion;
  readonly multiMotion: DesktopMultiMotion;
  /** 离开多行时窗口的尺寸；null 是没用过多行 */
  readonly multilineSize: DesktopLyricsSizeMemory | null;
  /** 离开单句时窗口的宽，物理像素；null 是没用过单句 */
  readonly singleWidth: number | null;
  /** 译文字号，CSS 像素；null 是随正文缩放（见 `translationFontSizeOf`） */
  readonly translationSize: number | null;
  /** 桌面歌词的字体；空串沿用界面字体 */
  readonly fontFamily: string;
  /** 字重，只对可变字体有意义；null 用粗体 */
  readonly fontWeight: number | null;
  readonly palette: DesktopLyricsPalette;
  /** 底板的不透明度，0.1 到 1 */
  readonly plateOpacity: number;
  /** 底板改取封面强调色里明度低的一档 */
  readonly plateTint: boolean;
  /** 自定义的三种颜色，`#rrggbb`；空串是没选过，用缺省色 */
  readonly sungColor: string;
  readonly unsungColor: string;
  /** 透明背景时文字阴影的颜色 */
  readonly glowColor: string;
  readonly showTranslation: boolean;
  readonly showRomanization: boolean;
  /** 主窗口在前台、自己正显示歌词时淡出 */
  readonly autoHide: boolean;
  /** null 是没挪过，按主屏下方居中摆 */
  readonly bounds: DesktopLyricsBounds | null;
  /** 系统热键的组合，写法同宿主 `keyboard.registerHotkey`（如 `Ctrl+Alt+L`）；空串是没设 */
  readonly hotkeys: Readonly<Record<DesktopLyricsHotkey, string>>;
  readonly legacy: LegacyFields;
}

export const DEFAULT_DESKTOP_LYRICS: DesktopLyricsPref = {
  open: false,
  locked: false,
  align: 'center',
  mode: 'single',
  fontSizes: { single: 36, multi: 26 },
  backgrounds: { single: 'transparent', multi: 'plate' },
  singleMotion: 'depth',
  multiMotion: { blur: false, scale: true, hidePassedLines: false, alignPosition: 0.5 },
  multilineSize: null,
  singleWidth: null,
  translationSize: null,
  fontFamily: '',
  fontWeight: null,
  palette: 'follow',
  plateOpacity: 0.7,
  plateTint: false,
  sungColor: '',
  unsungColor: '',
  glowColor: '',
  showTranslation: true,
  showRomanization: false,
  autoHide: true,
  bounds: null,
  hotkeys: { toggle: '', lock: '' },
  legacy: {},
};

/** 旧版字号的各档，CSS 像素。`medium` 是旧缺省，不算用户选过 */
const LEGACY_SIZES: Readonly<Record<string, number>> = { small: 28, large: 42, xlarge: 52 };

const HEX = /^#[0-9a-f]{6}$/i;
function field(raw: unknown, key: string): unknown {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? Reflect.get(raw, key)
    : undefined;
}

function choice<T extends string>(values: readonly T[], raw: unknown, fallback: T): T {
  return values.find((value) => value === raw) ?? fallback;
}

function flag(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

function color(raw: unknown): string {
  return typeof raw === 'string' && HEX.test(raw) ? raw.toLowerCase() : '';
}

function integer(raw: unknown, min: number, max: number): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= min && raw <= max
    ? Math.trunc(raw)
    : null;
}

/** 逐项校验；缺项或不合法的项取 `base` 的值 */
export function parseMultiMotion(raw: unknown, base: DesktopMultiMotion): DesktopMultiMotion {
  const position = field(raw, 'alignPosition');
  return {
    blur: flag(field(raw, 'blur'), base.blur),
    scale: flag(field(raw, 'scale'), base.scale),
    hidePassedLines: flag(field(raw, 'hidePassedLines'), base.hidePassedLines),
    alignPosition:
      typeof position === 'number' && Number.isFinite(position)
        ? Math.round(Math.min(1, Math.max(0, position)) * 100) / 100
        : base.alignPosition,
  };
}

const isConfigValue = (raw: unknown): raw is ConfigValue =>
  typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean';

/** 旧版的几项。写回时只收标量，以及一层标量的对象（`motionCustom`） */
function legacyOf(raw: unknown): LegacyFields {
  const kept: Partial<Record<(typeof LEGACY_FIELDS)[number], ConfigValue>> = {};
  for (const name of LEGACY_FIELDS) {
    const value = field(raw, name);
    if (isConfigValue(value)) kept[name] = value;
    else if (typeof value === 'object' && value !== null)
      kept[name] = Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, boolean | number | string] =>
          isConfigValue(entry[1]),
        ),
      );
  }
  return kept;
}

/** 旧版里用户改过的字号，两种形态都沿用；没改过时为 null */
function legacyFontSize(raw: unknown): number | null {
  const size = field(raw, 'size');
  const { min, max } = DESKTOP_LYRICS_SIZE_RANGE;
  if (size === 'custom') return integer(field(raw, 'customSize'), min, max);
  return typeof size === 'string' ? (LEGACY_SIZES[size] ?? null) : null;
}

/** 屏幕坐标可以是负的（主屏左边、上边的屏）；尺寸太小或离谱时当没记过 */
export function parseDesktopLyricsBounds(raw: unknown): DesktopLyricsBounds | null {
  const x = integer(field(raw, 'x'), -100_000, 100_000);
  const y = integer(field(raw, 'y'), -100_000, 100_000);
  const width = integer(field(raw, 'width'), 100, 20_000);
  const height = integer(field(raw, 'height'), 50, 20_000);
  return x === null || y === null || width === null || height === null
    ? null
    : { x, y, width, height };
}

export function parseDesktopLyricsSizeMemory(raw: unknown): DesktopLyricsSizeMemory | null {
  const width = integer(field(raw, 'width'), 100, 20_000);
  const height = integer(field(raw, 'height'), 50, 20_000);
  return width === null || height === null ? null : { width, height };
}

/** 逐项校验，缺的或不合法的项回到缺省；config 里的东西谁都能改 */
export function parseDesktopLyricsPref(raw: unknown): DesktopLyricsPref {
  const d = DEFAULT_DESKTOP_LYRICS;
  const opacity = field(raw, 'plateOpacity');
  const hotkeys = field(raw, 'hotkeys');
  const hotkey = (name: DesktopLyricsHotkey) => {
    const value = field(hotkeys, name);
    return isHotkeyChord(value) ? value : '';
  };
  const { min, max } = DESKTOP_LYRICS_SIZE_RANGE;
  const fontSizes = field(raw, 'fontSizes');
  const backgrounds = field(raw, 'backgrounds');
  const oldSize = legacyFontSize(raw);
  // 旧版的底板是缺省，只有透明是用户选的
  const oldClear = field(raw, 'background') === 'transparent';
  const fontSize = (mode: DesktopLyricsMode) =>
    integer(field(fontSizes, mode), min, max) ?? oldSize ?? d.fontSizes[mode];
  const background = (mode: DesktopLyricsMode) =>
    choice(
      DESKTOP_LYRICS_BACKGROUNDS,
      field(backgrounds, mode),
      oldClear ? 'transparent' : d.backgrounds[mode],
    );
  const oldPreset = field(raw, 'motionPreset');
  const oldMotion =
    oldPreset === 'custom'
      ? parseMultiMotion(field(raw, 'motionCustom'), d.multiMotion)
      : oldPreset === 'winui'
        ? { ...d.multiMotion, scale: false }
        : d.multiMotion;
  return {
    open: flag(field(raw, 'open'), d.open),
    locked: flag(field(raw, 'locked'), d.locked),
    align: choice(DESKTOP_LYRICS_ALIGNS, field(raw, 'align'), d.align),
    mode: choice(DESKTOP_LYRICS_MODES, field(raw, 'mode'), d.mode),
    fontSizes: { single: fontSize('single'), multi: fontSize('multi') },
    backgrounds: { single: background('single'), multi: background('multi') },
    singleMotion: choice(DESKTOP_LYRICS_MOTIONS, field(raw, 'singleMotion'), d.singleMotion),
    multiMotion: parseMultiMotion(field(raw, 'multiMotion'), oldMotion),
    multilineSize: parseDesktopLyricsSizeMemory(field(raw, 'multilineSize')),
    singleWidth: integer(field(raw, 'singleWidth'), 100, 20_000),
    translationSize: integer(
      field(raw, 'translationSize'),
      DESKTOP_LYRICS_TRANSLATION_RANGE.min,
      DESKTOP_LYRICS_TRANSLATION_RANGE.max,
    ),
    fontFamily: fontNameOf(field(raw, 'fontFamily')),
    fontWeight: fontWeightOf(field(raw, 'fontWeight')),
    palette: choice(DESKTOP_LYRICS_PALETTES, field(raw, 'palette'), d.palette),
    plateOpacity:
      typeof opacity === 'number' && Number.isFinite(opacity)
        ? Math.round(Math.min(1, Math.max(0.1, opacity)) * 100) / 100
        : d.plateOpacity,
    plateTint: flag(field(raw, 'plateTint'), d.plateTint),
    sungColor: color(field(raw, 'sungColor')),
    unsungColor: color(field(raw, 'unsungColor')),
    glowColor: color(field(raw, 'glowColor')),
    showTranslation: flag(field(raw, 'showTranslation'), d.showTranslation),
    showRomanization: flag(field(raw, 'showRomanization'), d.showRomanization),
    autoHide: flag(field(raw, 'autoHide'), d.autoHide),
    bounds: parseDesktopLyricsBounds(field(raw, 'bounds')),
    hotkeys: { toggle: hotkey('toggle'), lock: hotkey('lock') },
    legacy: legacyOf(raw),
  };
}

/** 存进宿主 config 的样子，`parseDesktopLyricsPref` 读得回来 */
function toConfig({ legacy, ...pref }: DesktopLyricsPref) {
  return {
    ...legacy,
    ...pref,
    fontSizes: { ...pref.fontSizes },
    backgrounds: { ...pref.backgrounds },
    multiMotion: { ...pref.multiMotion },
    bounds: pref.bounds && { ...pref.bounds },
    multilineSize: pref.multilineSize && { ...pref.multilineSize },
    hotkeys: { ...pref.hotkeys },
  };
}

export const DESKTOP_LYRICS_PREF = defineConfigPref(
  'defaultTheme.desktopLyrics',
  toConfig(DEFAULT_DESKTOP_LYRICS),
  (raw) =>
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? toConfig(parseDesktopLyricsPref(raw))
      : undefined,
);

export const desktopLyricsPrefAtom = atom((get) =>
  parseDesktopLyricsPref(get(DESKTOP_LYRICS_PREF.atom)),
);

/** 托盘与入口要的两项：开着没有、锁着没有 */
export const desktopLyricsSwitchesAtom = atom((get) => {
  const { open, locked } = get(desktopLyricsPrefAtom);
  return { open, locked };
});

export { toConfig as desktopLyricsConfig };
