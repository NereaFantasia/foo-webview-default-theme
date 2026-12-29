import { hexFromArgb } from '@material/material-color-utilities';
import { analyzeCoverPixels, SAMPLE_SIZE } from '../../../theme/coverColor.ts';
import type { PrintAlbum } from './printBack.ts';
import { printColors, type PrintColors } from './printColors.ts';

/** 书脊纸的磨损参数。种子相同时磨损效果相同 */
export interface Wear {
  readonly seed: number;
  /** 两条折线的横坐标（像素） */
  readonly folds: readonly [number, number];
  /** 每毫米的像素数，用于换算磨损范围与噪声尺度 */
  readonly pxPerMm: number;
}

export interface SpinePrint {
  /** 未添加磨损的书脊纸，高 117 mm，原点在左上。三面从左到右为背面一折、书脊、正面一折，宽度比为 9.7 : 8.4 : 11.5 */
  readonly canvas: HTMLCanvasElement;
  /** 应传给 `printBack`，使封底与书脊的纸张一致 */
  readonly colors: PrintColors;
  /** 显示前由舞台按此参数添加磨损 */
  readonly wear: Wear;
}

// 尺寸取自模型，每毫米对应 MM 个 CSS 像素，绘制时再放大 SCALE 倍
const MM = 5.5;
const SCALE = 2;
const BACK_FOLD = Math.round(9.7 * MM);
const SPINE = Math.round(8.4 * MM);
const FRONT_FOLD = Math.round(11.5 * MM);
const FACES = [BACK_FOLD, SPINE, FRONT_FOLD];
const WIDTH = BACK_FOLD + SPINE + FRONT_FOLD;
const HEIGHT = Math.round(117 * MM);
/** 每面顶部封面图的高度。封面图横向铺满各面，两侧超出的部分裁切 */
const ART = Math.round(13 * MM);
// 以下三项为版面间距（CSS 像素）。版面绘制在 SVG 图片中，无法使用 Fluent token
/** 封面图与题名之间 */
const FACE_GAP = 12;
/** 艺人与下端之间 */
const FACE_END = 10;
/** 细线两端与文字之间 */
const DASH_END = 10;
/** 题名的初始字号相对书脊宽度的比例，无法容纳时逐步缩小 */
const TITLE_SIZE = 0.56;
const TITLE_START = Math.round(SPINE * TITLE_SIZE);
const TITLE_MIN = 11;
/** 艺人字号的下限。艺人字号为题名的一半 */
const BYLINE_MIN = 8;

const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const TEXT =
  '"Segoe UI Variable Text", "Segoe UI", "Yu Gothic UI", "Microsoft YaHei UI", sans-serif';
const GOTHIC = '"Yu Gothic UI", "Microsoft YaHei UI", sans-serif';
/** 题名的四种字体，按题名的散列值选取 */
const TREATMENTS = ['t-bold', 't-serif', 't-light', 't-narrow'];

// 竖排时中日韩文字直立，拉丁字母横置。艺人的规则写在各字体规则之后，优先级相同时后者生效
const CSS = `
.sw { display: flex; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; font-size: 16px; }
.sw .face { height: 100%; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: ${FACE_GAP}px; padding-bottom: ${FACE_END}px; overflow: hidden; }
.sw .art { width: 100%; height: ${ART}px; flex: none; }
.sw .titles { flex: 1; min-height: 0; writing-mode: vertical-rl; text-orientation: mixed; display: flex; justify-content: space-between; align-items: center; }
.sw .titles > * { flex: 0 1 auto; min-height: 0; }
.sw .main { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-height: 100%; line-height: 1.12; }
.sw .num { color: var(--accent); }
.sw .t-bold .main { font: 800 1em "Segoe UI Variable Display", "Segoe UI", sans-serif; }
.sw .t-bold .main.cjk { font-family: ${GOTHIC}; font-weight: 700; }
.sw .t-serif .main { font: 400 1em Georgia, "Times New Roman", serif; letter-spacing: 0.2em; text-transform: uppercase; }
.sw .t-serif .main.cjk { font-family: "Yu Mincho", "游明朝", "SimSun", serif; font-weight: 600; letter-spacing: 0.08em; }
.sw .t-light .main { font: 300 1em "Segoe UI Variable Display", "Segoe UI", sans-serif; letter-spacing: 0.16em; }
.sw .t-light .main.cjk { font-family: ${GOTHIC}; font-weight: 300; letter-spacing: 0.08em; }
.sw .t-narrow .main { font: 700 1em Bahnschrift, "Segoe UI", sans-serif; font-stretch: 75%; letter-spacing: 0.02em; text-transform: uppercase; }
.sw .t-narrow .main.cjk { font-family: ${GOTHIC}; font-stretch: normal; }
.sw .titles .main.by { font: 600 1em ${TEXT}; letter-spacing: 0.12em; text-transform: uppercase; color: var(--by); }
.sw .titles .dash { flex: 1 1 auto; width: 1px; margin: ${DASH_END}px 0; background: var(--accent); opacity: 0.7; }
`;

/** FNV-1a 散列 */
function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function el(tag: 'div' | 'span', className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 为题名末尾的期数（如 3.5、4、III）设置强调色。罗马数字前需要有空格，整个题名为数字时不设置 */
function setTitle(node: HTMLElement, title: string): void {
  const match = /^(.*?)(\d+(?:\.\d+)?|(?<=\s)[IVX]{1,4})$/.exec(title);
  const head = match?.[1] ?? '';
  const number = match?.[2];
  if (!number || !head.trim()) node.textContent = title;
  else node.append(head, el('span', 'num', number));
}

async function coverColors(cover: CanvasImageSource): Promise<PrintColors> {
  const canvas = new OffscreenCanvas(SAMPLE_SIZE, SAMPLE_SIZE);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('无法读取封面像素');
  context.imageSmoothingQuality = 'high';
  context.drawImage(cover, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  return printColors(await analyzeCoverPixels(pixels));
}

interface Column {
  readonly face: HTMLElement;
  readonly box: HTMLElement;
  readonly title: HTMLElement;
  readonly byline: HTMLElement;
}

/** 设置题名字号 `size`，艺人字号为其一半 */
function sizeTo({ title, byline }: Column, size: number): void {
  title.style.fontSize = `${size}px`;
  byline.style.fontSize = `${Math.max(BYLINE_MIN, size * 0.5)}px`;
}

/**
 * 确定能够容纳题名与艺人的最大字号并返回。题名靠上、艺人靠下，中间的细线至少保留两个字的长度。
 * 多数题名用初始字号就能放下。长题名先每隔 3 像素试一组，再在相邻两档间按 0.5 像素细选。
 * 每组先放好所有候选，再一起读高度，避免每改一次字号就让页面重新排版
 */
function fit(first: Column, sample: (size: number) => Column): number {
  const room = first.box.clientHeight;
  const fits = ({ title, byline }: Column, size: number) =>
    title.scrollHeight + byline.scrollHeight + size * 2 + DASH_END * 2 <= room + 0.5;
  if (fits(first, TITLE_START)) return TITLE_START;
  const choose = (high: number, low: number, step: number) => {
    const candidates = [];
    for (let size = high - step; size > low; size -= step)
      candidates.push({ size, column: sample(size) });
    return candidates.find(({ column, size }) => fits(column, size))?.size ?? low;
  };
  const stride = 3;
  const coarse = choose(TITLE_START, TITLE_MIN, stride);
  return choose(Math.min(TITLE_START, coarse + stride), coarse, 0.5);
}

/** 排版三面并返回带内联样式的标记。需要先将版面加入页面测量文字长度，才能确定字号 */
async function typeset(
  album: Pick<PrintAlbum, 'title' | 'artist'>,
  colors: PrintColors,
): Promise<string> {
  const root = el('div', 'sw');
  root.style.background = hexFromArgb(colors.ground);
  root.style.color = hexFromArgb(colors.ink);
  root.style.setProperty('--accent', hexFromArgb(colors.accent));
  root.style.setProperty('--by', hexFromArgb(colors.byline));
  const treatment = TREATMENTS[hash(album.title) % TREATMENTS.length];
  const columnOf = (width: number, size: number): Column => {
    const face = el('div', 'face');
    face.style.width = `${width}px`;
    const box = el('div', `titles ${treatment}`);
    const title = el('div', 'main');
    setTitle(title, album.title);
    const byline = el('div', 'main by', album.artist);
    if (CJK.test(album.title)) title.classList.add('cjk');
    if (CJK.test(album.artist)) byline.classList.add('cjk');
    box.append(title, el('div', 'dash'), byline);
    face.append(el('div', 'art'), box);
    const column = { face, box, title, byline };
    sizeTo(column, size);
    return column;
  };
  // 三面的文字与可用高度相同，竖排不换行。只把一面放进测量区，其余两面直接按选定的字号印刷
  const strip = el('div', 'sw');
  const sample = (size: number) => {
    const column = columnOf(BACK_FOLD, size);
    column.face.style.flex = 'none';
    strip.append(column.face);
    return column;
  };
  const first = sample(TITLE_START);
  typesetStage().append(strip);
  try {
    await document.fonts.ready;
    const size = fit(first, sample);
    for (const width of FACES) root.append(columnOf(width, size).face);
    return new XMLSerializer().serializeToString(root);
  } finally {
    strip.remove();
  }
}

let stage: ShadowRoot | null = null;
/**
 * 用于测量版面的 shadow root，位于屏幕外，创建后一直保留。每次向页面插入或删除样式都会使整页重新计算样式，
 * 切歌时一次可达数十毫秒，因此版面样式只插入一次
 */
function typesetStage(): ShadowRoot {
  if (stage?.host.isConnected) return stage;
  const host = el('div', '');
  host.style.cssText = `position: fixed; left: -20000px; top: 0; width: ${WIDTH}px; height: ${HEIGHT}px; contain: strict; pointer-events: none;`;
  document.body.append(host);
  stage = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  stage.append(style);
  return stage;
}

/** 将封面拉伸为正方形并缩放到封面图的高度，再居中裁切到各面的宽度 */
function drawArt(context: CanvasRenderingContext2D, cover: CanvasImageSource): void {
  const side = ART * SCALE;
  const square = new OffscreenCanvas(side, side);
  // 存放在内存中。书脊的 canvas 同样在内存中，若从显卡上的 canvas 绘制，需要等待显卡完成当前帧才能回读像素
  const pen = square.getContext('2d', { willReadFrequently: true });
  if (!pen) return;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(cover, 0, 0, side, side);
  let x = 0;
  for (const face of FACES) {
    const width = face * SCALE;
    context.drawImage(square, (side - width) / 2, 0, width, side, x, 0, width, side);
    x += width;
  }
}

/**
 * 印刷书脊纸。三面采用相同的版面，顶部为封面图，下方竖排题名与艺人，底色取自封面。磨损在显示前由显卡添加
 *
 * 未提供 `known` 时，在 Worker 中从封面取色。封面受跨源限制无法读取像素时 reject。
 * 排版需要等待系统字体就绪，因此结果是异步的。专辑、封面与配色相同时，每次印刷的结果相同
 */
export async function printSpine(
  album: Pick<PrintAlbum, 'title' | 'artist'>,
  cover: CanvasImageSource,
  known?: PrintColors,
): Promise<SpinePrint> {
  const colors = known ?? (await coverColors(cover));
  const markup = await typeset(album, colors);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH * SCALE}" height="${HEIGHT * SCALE}" viewBox="0 0 ${WIDTH} ${HEIGHT}">` +
    `<foreignObject width="${WIDTH}" height="${HEIGHT}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${CSS}</style>${markup}</div></foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = HEIGHT * SCALE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('无法创建书脊画布');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  drawArt(context, cover);
  const wear: Wear = {
    seed: hash(`${album.title}\u0000${album.artist}`),
    folds: [BACK_FOLD * SCALE, (BACK_FOLD + SPINE) * SCALE],
    pxPerMm: MM * SCALE,
  };
  return { canvas, colors, wear };
}
