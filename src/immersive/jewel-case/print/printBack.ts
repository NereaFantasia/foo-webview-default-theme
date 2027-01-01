import {
  argbFromRgb,
  blueFromArgb,
  greenFromArgb,
  hexFromArgb,
  redFromArgb,
} from '@material/material-color-utilities';
import { NEUTRAL_PRINT, type PrintColors } from './printColors.ts';
import { FACT_GAP } from '../../../kit/factGap.ts';

export interface PrintTrack {
  readonly title: string;
  /** 印刷的时长文字，如 3:15 */
  readonly length: string;
}

export interface PrintAlbum {
  readonly title: string;
  readonly artist: string;
  /** 印在封底的艺人之后 */
  readonly year?: string;
  /** 按顺序编号后印在封底 */
  readonly tracks: readonly PrintTrack[];
}

// 每毫米 8 像素，纸宽 121 mm、高 119.9 mm
const WIDTH = 968;
const HEIGHT = 960;
const LEFT = 92;
const RIGHT = WIDTH - 92;
// 曲目表首行与末行的基线，末行下方为条码
const FIRST_ROW = 278;
const LAST_ROW = 824;
/** 曲目较少时的行距，对应字号 28 */
const ROW = 42;
/** 曲目较多时的最小行距，字号按相同比例缩小 */
const MIN_ROW = 21;
const DISPLAY =
  '"Segoe UI Variable Display", "Segoe UI", "Yu Gothic UI", "Microsoft YaHei UI", sans-serif';
const TEXT =
  '"Segoe UI Variable Text", "Segoe UI", "Yu Gothic UI", "Microsoft YaHei UI", sans-serif';

function scale(argb: number, factor: number): number {
  return argbFromRgb(
    Math.round(redFromArgb(argb) * factor),
    Math.round(greenFromArgb(argb) * factor),
    Math.round(blueFromArgb(argb) * factor),
  );
}

/** 文字超出宽度时截短并加省略号 */
function clip(context: CanvasRenderingContext2D, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  const chars = [...text];
  while (chars.length > 0 && context.measureText(`${chars.join('')}…`).width > width) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/**
 * 绘制封底，包括专辑名、艺人与年份、曲目表和条码
 *
 * 图像方向以从盒子背面观看为准，原点在左上。
 * 曲目较多时压缩行距与字号。达到最小行距仍无法容纳时，只印前面的曲目，末行印省略号
 *
 * @param colors 该专辑书脊的配色。书脊尚未印好时省略，采用中性的暗纸白字
 */
export function printBack(
  album: PrintAlbum,
  colors: PrintColors = NEUTRAL_PRINT,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建封底画布');
  const ink = (alpha: number) => {
    context.globalAlpha = alpha;
    context.fillStyle = hexFromArgb(colors.ink);
  };

  const fill = context.createLinearGradient(0, 0, 0, HEIGHT);
  fill.addColorStop(0, hexFromArgb(colors.ground));
  fill.addColorStop(1, hexFromArgb(scale(colors.ground, 0.8)));
  context.fillStyle = fill;
  context.fillRect(0, 0, WIDTH, HEIGHT);

  ink(0.92);
  context.font = `600 46px ${DISPLAY}`;
  context.fillText(clip(context, album.title, RIGHT - LEFT), LEFT, 150);
  ink(0.6);
  context.font = `400 28px ${TEXT}`;
  const byline = album.year ? `${album.artist}${FACT_GAP}${album.year}` : album.artist;
  context.fillText(clip(context, byline, RIGHT - LEFT), LEFT, 196);
  context.globalAlpha = 1;
  context.fillStyle = hexFromArgb(colors.accent);
  context.fillRect(LEFT, 228, RIGHT - LEFT, 2);

  const fits = Math.floor((LAST_ROW - FIRST_ROW) / MIN_ROW) + 1;
  const overflow = album.tracks.length > fits;
  const tracks = overflow ? album.tracks.slice(0, fits - 1) : album.tracks;
  const rows = tracks.length + (overflow ? 1 : 0);
  const step = Math.min(ROW, (LAST_ROW - FIRST_ROW) / Math.max(1, rows - 1));
  const size = Math.round((28 * step) / ROW);
  context.font = `400 ${size}px ${TEXT}`;
  tracks.forEach((track, k) => {
    const y = FIRST_ROW + k * step;
    ink(0.45);
    context.textAlign = 'right';
    context.fillText(String(k + 1).padStart(2, '0'), LEFT + 38, y);
    ink(0.55);
    context.fillText(track.length, RIGHT, y);
    const room = RIGHT - LEFT - 64 - context.measureText(track.length).width - size;
    ink(0.85);
    context.textAlign = 'left';
    context.fillText(clip(context, track.title, room), LEFT + 64, y);
  });
  if (overflow) {
    ink(0.45);
    context.fillText('…', LEFT + 64, FIRST_ROW + tracks.length * step);
  }

  ink(0.7);
  for (let x = RIGHT - 150, k = 0; x < RIGHT; x += 3 + ((k * 7) % 5), k++) {
    context.fillRect(x, HEIGHT - 112, 1 + ((k * 5) % 3), 44);
  }
  return canvas;
}
