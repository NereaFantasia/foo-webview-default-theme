import type { LyricLine, LyricWord } from '@applemusic-like-lyrics/core';
import { fontWeightOf } from '../../kit/variableFont.ts';
import { fontNameOf } from '../../theme/fontStack.ts';
import { parseLyricsDisplay, type LyricsDisplay } from '../lyricsDisplay.ts';
import { translationFontSizeOf } from './desktopLyricsLayout.ts';
import {
  DEFAULT_DESKTOP_LYRICS,
  DESKTOP_LYRICS_ALIGNS,
  DESKTOP_LYRICS_MODES,
  DESKTOP_LYRICS_MOTIONS,
  parseDesktopLyricsBounds,
  parseDesktopLyricsSizeMemory,
  parseMultiMotion,
  type DesktopLyricsAlign,
  type DesktopLyricsBounds,
  type DesktopLyricsMode,
  type DesktopLyricsMotion,
  type DesktopLyricsSizeMemory,
  type DesktopMultiMotion,
} from './desktopLyricsPrefs.ts';

/**
 * 主窗口与桌面歌词弹窗之间的约定。主窗口把要显示的东西写进宿主的共享状态，弹窗先订阅再初读；
 * 弹窗的命令经 `window.sendMessage` 发给主窗口。两边收到的都是别的页面写的 JSON，用前逐项校验
 */
export const DESKTOP_LYRICS_VIEW_KEY = 'defaultTheme.desktopLyrics.view';
export const DESKTOP_LYRICS_LINES_KEY = 'defaultTheme.desktopLyrics.lines';
/** 消息外层的标记：主窗口只认带它的消息 */
export const DESKTOP_LYRICS_CHANNEL = 'defaultTheme.desktopLyrics';

/** 弹窗上要显示的文字，由主窗口按界面语言译好送过来，弹窗不带语言包 */
export const DESKTOP_LYRICS_LABELS = [
  'previous',
  'play',
  'pause',
  'next',
  'earlier',
  'later',
  'resetTime',
  'smaller',
  'larger',
  'lock',
  'unlock',
  'more',
  'close',
] as const;
export type DesktopLyricsLabel = (typeof DESKTOP_LYRICS_LABELS)[number];

/** 设置页「各视图共用」里的几项：歌词整理、屏蔽与屏外渲染距离，不是桌面自己的显示偏好 */
export type DesktopLyricsProcess = Pick<
  LyricsDisplay,
  'optimize' | 'maskMode' | 'maskChar' | 'overscan'
>;

export interface DesktopLyricsView {
  readonly labels: Readonly<Record<DesktopLyricsLabel, string>>;
  readonly locked: boolean;
  readonly align: DesktopLyricsAlign;
  readonly singleMotion: DesktopLyricsMotion;
  readonly multiMotion: DesktopMultiMotion;
  readonly mode: DesktopLyricsMode;
  /** 换到这种形态时要恢复的尺寸，物理像素；null 时按缺省 */
  readonly multilineSize: DesktopLyricsSizeMemory | null;
  readonly singleWidth: number | null;
  /** 当前行的字号，CSS 像素 */
  readonly fontSize: number;
  /** 译文字号，CSS 像素 */
  readonly translationFontSize: number;
  /** 桌面歌词的字体与字重；空串、null 沿用界面字体与继承的字重 */
  readonly font: string;
  readonly fontWeight: number | null;
  /** 主窗口的界面字体：弹窗是另一个页面，读不到主窗口的偏好，自己用同一个函数拼字体栈 */
  readonly uiFont: string;
  readonly cjkFont: string;
  /** 已唱色；null 是只用未唱色，未唱的字淡一些 */
  readonly sung: string | null;
  /** 未唱色；null 用界面的前景色 */
  readonly unsung: string | null;
  /** 底板的颜色；null 是中性深色。只在 `plate` 为真时用 */
  readonly tint: string | null;
  readonly plate: boolean;
  /** 底板的不透明度，0.1 到 1 */
  readonly plateOpacity: number;
  /** 文字阴影的颜色；null 用中性深色。只在没有底板时用 */
  readonly glow: string | null;
  readonly showTranslation: boolean;
  readonly showRomanization: boolean;
  /** 歌词的时间偏移，秒，同右侧卡的校时 */
  readonly offset: number;
  readonly title: string;
  readonly album: string;
  /** 主窗口正在前台显示歌词，弹窗淡出 */
  readonly hidden: boolean;
  /** 「更多」菜单开着，工具栏留在场上 */
  readonly menu: boolean;
  readonly process: DesktopLyricsProcess;
}

/** `lines` 为 null 是没有带时间轴的歌词，弹窗显示曲名与艺人 */
export interface DesktopLyricsLines {
  /** 每换一份歌词换一个；弹窗按它判重，同一份不重新交给播放器 */
  readonly id: string;
  readonly lines: readonly LyricLine[] | null;
}

export type DesktopLyricsCommand =
  /** 歌词的播放校正加减多少，秒；null 是恢复原时间 */
  | { readonly type: 'offset'; readonly delta: number | null }
  /** 字号加减多少，CSS 像素 */
  | { readonly type: 'font'; readonly delta: number }
  | { readonly type: 'seek'; readonly id: string; readonly seconds: number }
  /** 弹出菜单。`at` 是菜单左上角的屏幕坐标，物理像素；null 是弹在指针处 */
  | { readonly type: 'menu'; readonly at: { readonly x: number; readonly y: number } | null }
  | { readonly type: 'lock'; readonly locked: boolean }
  | { readonly type: 'close' }
  | { readonly type: 'bounds'; readonly bounds: DesktopLyricsBounds }
  /** 主窗口发给弹窗：移回所在屏幕的下方居中 */
  | { readonly type: 'recenter' };

function field(raw: unknown, key: string): unknown {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? Reflect.get(raw, key)
    : undefined;
}

const isNumber = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw);
const isString = (raw: unknown): raw is string => typeof raw === 'string';
const isBoolean = (raw: unknown): raw is boolean => typeof raw === 'boolean';
const HEX = /^#[0-9a-f]{6}$/i;
const colorOrNull = (raw: unknown) => (isString(raw) && HEX.test(raw) ? raw : null);

function isLabels(labels: Record<string, unknown>): labels is Record<DesktopLyricsLabel, string> {
  return DESKTOP_LYRICS_LABELS.every((key) => isString(labels[key]));
}

/** 缺项或不合法时回到缺省 */
function parseProcess(raw: unknown): DesktopLyricsProcess {
  const { optimize, maskMode, maskChar, overscan } = parseLyricsDisplay(raw);
  return { optimize, maskMode, maskChar, overscan };
}

export function parseDesktopLyricsView(raw: unknown): DesktopLyricsView | null {
  const align = DESKTOP_LYRICS_ALIGNS.find((value) => value === field(raw, 'align'));
  const defaults = DEFAULT_DESKTOP_LYRICS;
  const singleMotion =
    DESKTOP_LYRICS_MOTIONS.find((value) => value === field(raw, 'singleMotion')) ??
    defaults.singleMotion;
  const mode = DESKTOP_LYRICS_MODES.find((value) => value === field(raw, 'mode')) ?? defaults.mode;
  const singleWidth = field(raw, 'singleWidth');
  const translationFontSize = field(raw, 'translationFontSize');
  const fontSize = field(raw, 'fontSize');
  const opacity = field(raw, 'plateOpacity');
  const offset = field(raw, 'offset');
  const title = field(raw, 'title');
  const album = field(raw, 'album');
  const locked = field(raw, 'locked');
  const plate = field(raw, 'plate');
  const showTranslation = field(raw, 'showTranslation');
  const showRomanization = field(raw, 'showRomanization');
  const hidden = field(raw, 'hidden');
  const rawLabels = field(raw, 'labels');
  const labels: Record<string, unknown> = Object.fromEntries(
    DESKTOP_LYRICS_LABELS.map((key) => [key, field(rawLabels, key)]),
  );
  if (
    !isLabels(labels) ||
    !align ||
    !isNumber(fontSize) ||
    !isNumber(opacity) ||
    !isNumber(offset) ||
    !isString(title) ||
    !isString(album) ||
    !isBoolean(locked) ||
    !isBoolean(plate) ||
    !isBoolean(showTranslation) ||
    !isBoolean(showRomanization) ||
    !isBoolean(hidden)
  )
    return null;
  return {
    labels,
    locked,
    align,
    singleMotion,
    multiMotion: parseMultiMotion(field(raw, 'multiMotion'), defaults.multiMotion),
    mode,
    multilineSize: parseDesktopLyricsSizeMemory(field(raw, 'multilineSize')),
    singleWidth: isNumber(singleWidth) ? singleWidth : null,
    fontSize: Math.min(96, Math.max(12, fontSize)),
    translationFontSize: isNumber(translationFontSize)
      ? Math.min(96, Math.max(10, translationFontSize))
      : translationFontSizeOf(fontSize, mode),
    font: fontNameOf(field(raw, 'font')),
    fontWeight: fontWeightOf(field(raw, 'fontWeight')),
    uiFont: fontNameOf(field(raw, 'uiFont')),
    cjkFont: fontNameOf(field(raw, 'cjkFont')),
    sung: colorOrNull(field(raw, 'sung')),
    unsung: colorOrNull(field(raw, 'unsung')),
    tint: colorOrNull(field(raw, 'tint')),
    plate,
    plateOpacity: Math.min(1, Math.max(0.1, opacity)),
    glow: colorOrNull(field(raw, 'glow')),
    showTranslation,
    showRomanization,
    offset,
    title,
    album,
    hidden,
    menu: field(raw, 'menu') === true,
    process: parseProcess(field(raw, 'process')),
  };
}

function parseWord(raw: unknown): LyricWord | null {
  const word = field(raw, 'word');
  const startTime = field(raw, 'startTime');
  const endTime = field(raw, 'endTime');
  if (!isString(word) || !isNumber(startTime) || !isNumber(endTime)) return null;
  const romanWord = field(raw, 'romanWord');
  const obscene = field(raw, 'obscene');
  const ruby = field(raw, 'ruby');
  const parsed: LyricWord = { word, startTime, endTime };
  if (isString(romanWord)) parsed.romanWord = romanWord;
  if (isBoolean(obscene)) parsed.obscene = obscene;
  if (Array.isArray(ruby)) {
    const bases = ruby.map((item: unknown) => {
      const text = field(item, 'word');
      const start = field(item, 'startTime');
      const end = field(item, 'endTime');
      return isString(text) && isNumber(start) && isNumber(end)
        ? { word: text, startTime: start, endTime: end }
        : null;
    });
    if (bases.every((base) => base !== null)) parsed.ruby = bases;
  }
  return parsed;
}

function parseLine(raw: unknown): LyricLine | null {
  const words = field(raw, 'words');
  const startTime = field(raw, 'startTime');
  const endTime = field(raw, 'endTime');
  const translatedLyric = field(raw, 'translatedLyric');
  const romanLyric = field(raw, 'romanLyric');
  const isBG = field(raw, 'isBG');
  const isDuet = field(raw, 'isDuet');
  if (
    !Array.isArray(words) ||
    !isNumber(startTime) ||
    !isNumber(endTime) ||
    !isString(translatedLyric) ||
    !isString(romanLyric) ||
    !isBoolean(isBG) ||
    !isBoolean(isDuet)
  )
    return null;
  const parsed = words.map((item: unknown) => parseWord(item));
  if (!parsed.every((word) => word !== null)) return null;
  return { words: parsed, startTime, endTime, translatedLyric, romanLyric, isBG, isDuet };
}

/** 有一行不合格就整份不收：缺行的歌词比没有歌词更难看懂 */
export function parseDesktopLyricsLines(raw: unknown): DesktopLyricsLines | null {
  const id = field(raw, 'id');
  const lines = field(raw, 'lines');
  if (!isString(id) || !id) return null;
  if (lines === null) return { id, lines: null };
  if (!Array.isArray(lines)) return null;
  const parsed = lines.map((item: unknown) => parseLine(item));
  return parsed.every((line) => line !== null) ? { id, lines: parsed } : null;
}

/** 共享状态与消息只收 JSON，接口类型的值要先抄成普通对象 */
export function desktopLyricsViewJson(view: DesktopLyricsView) {
  return {
    ...view,
    labels: { ...view.labels },
    multilineSize: view.multilineSize && { ...view.multilineSize },
    multiMotion: { ...view.multiMotion },
    process: { ...view.process, optimize: { ...view.process.optimize } },
  };
}

/** 歌词行转成纯 JSON：共享状态只收标准 JSON，与 `parseDesktopLyricsLines` 互逆 */
export function desktopLyricsLinesJson(lines: readonly LyricLine[]) {
  return lines.map((line) => ({
    startTime: line.startTime,
    endTime: line.endTime,
    translatedLyric: line.translatedLyric,
    romanLyric: line.romanLyric,
    isBG: line.isBG,
    isDuet: line.isDuet,
    words: line.words.map((word) => ({
      word: word.word,
      startTime: word.startTime,
      endTime: word.endTime,
      romanWord: word.romanWord ?? '',
      obscene: word.obscene ?? false,
      ...(word.ruby
        ? {
            ruby: word.ruby.map(({ word: text, startTime, endTime }) => ({
              word: text,
              startTime,
              endTime,
            })),
          }
        : {}),
    })),
  }));
}

export function desktopLyricsMessage(command: DesktopLyricsCommand) {
  return {
    channel: DESKTOP_LYRICS_CHANNEL,
    command:
      command.type === 'bounds'
        ? { ...command, bounds: { ...command.bounds } }
        : command.type === 'menu'
          ? { ...command, at: command.at && { ...command.at } }
          : { ...command },
  };
}

export function parseDesktopLyricsMessage(raw: unknown): DesktopLyricsCommand | null {
  if (field(raw, 'channel') !== DESKTOP_LYRICS_CHANNEL) return null;
  const command = field(raw, 'command');
  const type = field(command, 'type');
  switch (type) {
    case 'seek': {
      const id = field(command, 'id');
      const seconds = field(command, 'seconds');
      return isString(id) && id !== '' && isNumber(seconds) && seconds >= 0
        ? { type, id, seconds }
        : null;
    }
    case 'menu': {
      const x = field(field(command, 'at'), 'x');
      const y = field(field(command, 'at'), 'y');
      return { type, at: isNumber(x) && isNumber(y) ? { x, y } : null };
    }
    case 'offset': {
      const delta = field(command, 'delta');
      if (delta === null) return { type, delta };
      return isNumber(delta) && Math.abs(delta) <= 10 ? { type, delta } : null;
    }
    case 'font': {
      const delta = field(command, 'delta');
      return isNumber(delta) && Math.abs(delta) <= 20 ? { type, delta } : null;
    }
    case 'lock': {
      const locked = field(command, 'locked');
      return isBoolean(locked) ? { type, locked } : null;
    }
    case 'bounds': {
      const bounds = parseDesktopLyricsBounds(field(command, 'bounds'));
      return bounds ? { type, bounds } : null;
    }
    case 'close':
    case 'recenter':
      return { type };
    default:
      return null;
  }
}
