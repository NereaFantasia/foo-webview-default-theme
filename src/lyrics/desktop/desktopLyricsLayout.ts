import type { Box } from '../../host/miniPlacement.ts';
import type { DesktopLyricsMode } from './desktopLyricsPrefs.ts';

/**
 * 弹窗里各部分的尺寸，CSS 像素。从上到下是工具栏一行、歌词区，单句的歌词区下面另有 `SINGLE_ROOM`
 * 窗口四周 `WINDOW_EDGE` 内全透明，鼠标点得到下面的窗口；宿主判定改尺寸的边也在这一圈里，因此只有页面自己的
 * 边角手柄能改尺寸
 */
export const TOOLBAR_HEIGHT = 48;
export const WINDOW_EDGE = 4;
/** 单句换句时，文字会越出歌词区上下；上面越进工具栏一行，下面越进这里 */
export const SINGLE_ROOM = 48;
/** 缺省位置与「移回屏幕下方」时，歌词区底边离工作区底边多远 */
export const BOTTOM_GAP = 28;
/** 歌词区左右的留白 */
export const LYRICS_INSET = 28;

/** 与 `FocusLyrics.module.css` 一致：正文与译文的行高，和各条之间的间隔（相对正文字号） */
const MAIN_LINE = 1.28;
const SUB_LINE = 1.35;
const GAP = 0.32;
/** 单句的正文最多两行 */
const SINGLE_ROWS = 2;
const SINGLE_PADDING = 28;

/** 译文、音译随正文缩放时相对正文的大小，与最小的字号（CSS 像素） */
const SUB_SCALE: Readonly<Record<DesktopLyricsMode, number>> = { single: 0.5, multi: 0.6 };
export const SUB_MIN = 12;

export function translationFontSizeOf(fontSize: number, mode: DesktopLyricsMode): number {
  return Math.max(SUB_MIN, Math.round(fontSize * SUB_SCALE[mode]));
}

export interface LyricsTextSize {
  readonly mode: DesktopLyricsMode;
  /** 当前行与译文的字号，CSS 像素 */
  readonly fontSize: number;
  readonly translationFontSize: number;
  readonly showTranslation: boolean;
  readonly showRomanization: boolean;
}

/**
 * 单句歌词区的高：两行正文加上打开了的译文与音译。只随字号与这两个开关变，换句、换歌时窗口不变高；
 * 更长的句子由歌词自己缩小字号
 */
export function singleLyricsHeight(text: LyricsTextSize): number {
  const subs = Number(text.showTranslation) + Number(text.showRomanization);
  return Math.ceil(
    text.fontSize * MAIN_LINE * SINGLE_ROWS +
      subs * (text.translationFontSize * SUB_LINE + text.fontSize * GAP) +
      SINGLE_PADDING,
  );
}

export interface WindowSpec {
  readonly mode: DesktopLyricsMode;
  /** 第一次换到这种形态时的尺寸。单句的高固定是它，不能拖 */
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  /** 歌词区下面全透明的一段，摆放窗口时不算进去 */
  readonly room: number;
}

/** 窗口的尺寸与下限，含工具栏一行与下面透明的一段，CSS 像素 */
export function windowSpecOf(text: LyricsTextSize): WindowSpec {
  if (text.mode === 'single') {
    const height = TOOLBAR_HEIGHT + singleLyricsHeight(text) + SINGLE_ROOM;
    return {
      mode: 'single',
      width: 920,
      height,
      minWidth: 420,
      minHeight: height,
      room: SINGLE_ROOM,
    };
  }
  return {
    mode: 'multi',
    width: 560,
    height: TOOLBAR_HEIGHT + 380,
    minWidth: 340,
    minHeight: TOOLBAR_HEIGHT + 140,
    room: WINDOW_EDGE,
  };
}

/** 各项乘以 `ratio`，由 CSS 像素换算成物理像素 */
export function scaleSpec(spec: WindowSpec, ratio: number): WindowSpec {
  const scaled = (value: number): number => Math.ceil(value * ratio);
  return {
    mode: spec.mode,
    width: scaled(spec.width),
    height: scaled(spec.height),
    minWidth: scaled(spec.minWidth),
    minHeight: scaled(spec.minHeight),
    room: scaled(spec.room),
  };
}

/**
 * 窗口换成 `width` × `height` 时的矩形，歌词区的底边与中线不动。`room` 与 `nextRoom` 是换之前、换之后
 * 下面透明的一段。单位都是物理像素
 */
export function reshape(
  box: Box,
  room: number,
  width: number,
  height: number,
  nextRoom: number,
): Box {
  return {
    x: Math.round(box.x + (box.width - width) / 2),
    y: box.y + box.height - room - (height - nextRoom),
    width,
    height,
  };
}
