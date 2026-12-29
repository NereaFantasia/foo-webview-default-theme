import { BACK_PANEL } from './caseModel.ts';
import { tiffSize } from './tiff.ts';

/** 图片的像素尺寸 */
export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/** 封底图绘制到纸面的密度（像素每毫米），与生成的封底相同 */
const BACK_PX_PER_MM = 8;
/** 带书脊的封底图的宽高比范围。不带书脊的范围与之相邻，数值较小 */
const SPINED = [1.24, 1.34] as const;
const PLAIN = [1.12, 1.24] as const;
/** 无法识别折线时，一条书脊占整张宽度的比例 */
const SPINE_SHARE = 0.043;
/** 碟面图的宽高比与 1 的最大差值 */
const DISC_SLACK = 0.08;

/** 可以解码的扫描件。JPEG 与 PNG 由浏览器解码，TIFF 由 `tiff.ts` 解码 */
const SCAN_IMAGE = /\.(?:jpe?g|png|tiff?)$/i;
/** 可能存放扫描件的子目录名 */
const SCAN_DIR = /scan|bk|book|image|artwork|jacket|cover|ジャケット/i;
/** 碟号，如 CD1、Disc 2、DVD-1 */
const DISC_NUMBER = /(?:cd|dis[ck]|dvd)\s*[-_.]?\s*(\d+)(?!\d)/i;
/** 文件名含有这些词的不视为封底或碟面，包括内托、侧标、小册子与附赠卡片 */
const NOT_CASE = ['inner', 'tray', 'inlay', 'obi', 'booklet', 'card'];
const DISC_WORDS = ['disc', 'disk', 'cd', 'dvd', 'label'];
/** 文件名含有这些词的视为封面或碟面。名称中没有 back 时，不作为封底候选 */
const FACE_WORDS = ['front', 'cover', 'folder', 'jacket', ...DISC_WORDS];
/** 文件名含有这些词的不视为碟面 */
const NOT_DISC = [...NOT_CASE, 'back', 'front', 'cover', 'folder', 'jacket'];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const nameOf = (path: string) => path.slice(path.lastIndexOf('\\') + 1);

/** 文件名（不含扩展名）中的单词，转为小写。数字与符号视为分隔符 */
function wordsOf(path: string): ReadonlySet<string> {
  const stem = nameOf(path).replace(/\.[^.]*$/, '');
  return new Set(stem.toLowerCase().match(/\p{L}+/gu) ?? []);
}

const hasAny = (words: ReadonlySet<string>, list: readonly string[]) =>
  list.some((word) => words.has(word));

/** 按宽高比识别封底图是否带书脊，两种比例都不符时为 null */
function backShapeOf({ width, height }: ImageSize): 'spined' | 'plain' | null {
  const ratio = width / height;
  if (ratio >= SPINED[0] && ratio <= SPINED[1]) return 'spined';
  if (ratio >= PLAIN[0] && ratio < PLAIN[1]) return 'plain';
  return null;
}

/** 宽高比是否符合封底图 */
export const isBackShape = (size: ImageSize) => backShapeOf(size) !== null;

/** 是否接近正方形。只有接近正方形的图片才印到碟面上 */
export const isDiscImage = ({ width, height }: ImageSize) =>
  Math.abs(width / height - 1) <= DISC_SLACK;

/**
 * 识别带书脊的封底图两侧的折线，返回左、右书脊各占整张宽度的比例。
 * 在距边缘 2% 到 7.5% 的范围内，取相邻两列颜色差异最大处。差异未超过该范围中位数的 3 倍或未超过 12 时，采用 `SPINE_SHARE`
 */
function foldsOf(image: ImageBitmap): readonly [number, number] {
  const width = 600;
  const height = 120;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return [SPINE_SHARE, SPINE_SHARE];
  context.drawImage(image, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  // 每列三个通道的平均值
  const columns = new Float32Array(width * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++)
        columns[x * 3 + c] += (data[(y * width + x) * 4 + c] ?? 0) / height;
    }
  }
  const step = (x: number) =>
    Math.hypot(
      (columns[x * 3 + 3] ?? 0) - (columns[x * 3] ?? 0),
      (columns[x * 3 + 4] ?? 0) - (columns[x * 3 + 1] ?? 0),
      (columns[x * 3 + 5] ?? 0) - (columns[x * 3 + 2] ?? 0),
    );
  const search = (from: number, to: number): number | null => {
    const steps: number[] = [];
    for (let x = Math.round(from * width); x < Math.round(to * width); x++) steps.push(step(x));
    const median = [...steps].sort((a, b) => a - b)[steps.length >> 1] ?? 0;
    let best = 0;
    for (let k = 1; k < steps.length; k++) if ((steps[k] ?? 0) > (steps[best] ?? 0)) best = k;
    return (steps[best] ?? 0) > Math.max(12, median * 3)
      ? Math.round(from * width) + best + 1
      : null;
  };
  const left = search(0.02, 0.075);
  const right = search(0.925, 0.98);
  return [
    left === null ? SPINE_SHARE : left / width,
    right === null ? SPINE_SHARE : 1 - right / width,
  ];
}

/**
 * 将封底图绘制到封底纸上，铺满标准封底卡的正面。带书脊的先裁去两侧书脊。
 * 宽高比不符合封底图时返回 null，调用方应改用生成的封底
 */
export function backPrintOf(image: ImageBitmap): HTMLCanvasElement | null {
  const shape = backShapeOf(image);
  if (!shape) return null;
  const [left, right] = shape === 'spined' ? foldsOf(image) : [0, 0];
  const [x0, x1, y0, y1] = BACK_PANEL;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((x1 - x0) * BACK_PX_PER_MM);
  canvas.height = Math.round((y1 - y0) * BACK_PX_PER_MM);
  canvas
    .getContext('2d')
    ?.drawImage(
      image,
      image.width * left,
      0,
      image.width * (1 - left - right),
      image.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  return canvas;
}

/** 是否为可以解码的图片文件 */
export const isScanImage = (name: string) => SCAN_IMAGE.test(name);

/** 是否为可能存放扫描件的子目录 */
export const isScanDir = (name: string) => SCAN_DIR.test(name);

/** 按碟分设的目录（如 CD1、Disc 2 - 标题）的碟号，其他目录为 null。这类目录的扫描件常存放在上一级目录 */
export function discOfDir(name: string): number | null {
  const match = DISC_NUMBER.exec(name);
  return match?.index === 0 ? Number(match[1]) : null;
}

/**
 * 封底候选，按读取尺寸的先后排列：文件名含有 back 的在前，其余按文件名自然顺序的倒序排列。
 * 按编号命名的扫描件通常先内托、后封底，倒序查找时首个宽高比相符的通常就是封底
 */
export function backCandidates(paths: readonly string[]): string[] {
  const named: string[] = [];
  const rest: string[] = [];
  for (const path of [...paths].sort(collator.compare)) {
    const words = wordsOf(path);
    if (hasAny(words, NOT_CASE)) continue;
    if (words.has('back')) named.push(path);
    else if (!hasAny(words, FACE_WORDS)) rest.push(path);
  }
  return [...named, ...rest.reverse()];
}

/**
 * 碟面候选，只按文件名（Disc、CD、Label、DVD）识别，按自然顺序排列。白底的小册子页与碟面的图像特征相近，因此不按图像内容识别。
 * `disc` 是曲目所在目录的碟号。碟号不同的候选会排除，碟号相同的排在没有碟号的之前
 */
export function discCandidates(paths: readonly string[], disc: number | null): string[] {
  const numberOf = (path: string) => {
    const match = DISC_NUMBER.exec(nameOf(path));
    return match ? Number(match[1]) : null;
  };
  const own = (path: string) => disc !== null && numberOf(path) === disc;
  return [...paths]
    .sort(collator.compare)
    .filter((path) => {
      const words = wordsOf(path);
      if (!hasAny(words, DISC_WORDS) || hasAny(words, NOT_DISC)) return false;
      const number = numberOf(path);
      return disc === null || number === null || number === disc;
    })
    .sort((a, b) => Number(own(b)) - Number(own(a)));
}

/** 歌词本页的形状：单页、跨页、长折页、竖长页 */
export type PageShape = 'single' | 'spread' | 'fold' | 'tall';

/** 按宽高比识别歌词本页的形状。其他比例为 null，如侧标、内托与封底 */
export function pageShapeOf({ width, height }: ImageSize): PageShape | null {
  const ratio = width / height;
  if (ratio >= 0.9 && ratio <= 1.1) return 'single';
  if (ratio >= 1.8 && ratio <= 2.2) return 'spread';
  if (ratio >= 2.4) return 'fold';
  if (ratio >= 0.6 && ratio <= 0.82) return 'tall';
  return null;
}

/** 宽高比是否符合碟面图。按编号命名的碟片扫描件没有可识别的文件名，还需按图像判断，见 `hubRingScore` */
export function discShaped({ width, height }: ImageSize): boolean {
  return Math.abs(width / height - 1) <= DISC_SLACK;
}

/** 检测碟片前，图片缩放到的正方形边长（像素）。碟片直径 120 毫米，即每毫米 2 像素 */
export const DISC_PROBE = 240;
/** 判定为碟片的最低得分。碟片扫描件的得分在 0.9 以上，歌词本页在 0.3 以下 */
export const DISC_RING = 0.8;

/**
 * 碟片中心孔边缘暗环的得分，用于识别碟片扫描件。`rgba` 是边长为 `DISC_PROBE` 的正方形像素。
 * 在距圆心 2 到 15 毫米的范围内，每 0.25 毫米测量一圈亮度。某一圈比内外各 1 毫米处都暗、且整圈亮度均匀时，得分较高
 */
export function hubRingScore(rgba: Uint8ClampedArray): number {
  const size = DISC_PROBE;
  const pxPerMm = size / 120;
  const clampPx = (value: number) => Math.min(size - 1, Math.max(0, Math.trunc(value)));
  const ring = (mm: number) => {
    const values: number[] = [];
    for (let k = 0; k < 120; k++) {
      const angle = (k * Math.PI) / 60;
      const x = clampPx(size / 2 + mm * pxPerMm * Math.cos(angle));
      const y = clampPx(size / 2 + mm * pxPerMm * Math.sin(angle));
      const at = 4 * (y * size + x);
      values.push(0.3 * (rgba[at] ?? 0) + 0.59 * (rgba[at + 1] ?? 0) + 0.11 * (rgba[at + 2] ?? 0));
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const spread = Math.sqrt(
      values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length,
    );
    return { mean, spread };
  };
  const profile = Array.from({ length: 53 }, (_, i) => ring((i + 8) / 4));
  let best = 0;
  for (let i = 4; i < profile.length - 4; i++) {
    const { mean, spread } = profile[i] ?? { mean: 0, spread: 0 };
    const around = Math.min(profile[i - 4]?.mean ?? 0, profile[i + 4]?.mean ?? 0);
    best = Math.max(best, (around - mean) / (spread + 4));
  }
  return best;
}

/** 文件名含有这些词的不视为歌词本页，包括封面、碟面、侧标、内托与封底 */
const NOT_PAGE = ['cover', 'folder', 'disc', 'disk', 'cd', 'dvd', 'label', 'obi', 'inlay', 'tray'];
const INSIDE = ['inner', 'inside'];

/**
 * 按文件名确定的歌词本页次序：front → front_inner（或 front_inside）→ booklet → back_inner。
 * 含有 booklet 的，再按 front、cover、back 区分小册子的封面与封底。名称中没有这些词时为 null。
 * 封面、碟面、侧标、内托与封底不是歌词本页，为 -1
 */
function namedRank(words: ReadonlySet<string>): number | null {
  const inside = hasAny(words, INSIDE);
  if (words.has('booklet')) {
    if (words.has('back')) return 3;
    return words.has('front') || words.has('cover') ? 0 : 2;
  }
  if (hasAny(words, NOT_PAGE)) return -1;
  if (words.has('back')) return inside ? 3 : -1;
  if (words.has('front')) return inside ? 1 : 0;
  return null;
}

/** 一个目录中的歌词本候选。能按名称排序的在前，其余按文件名自然顺序排列 */
export interface BookletCandidates {
  /** front、front_inner 与 booklet 各页，按名称排序 */
  readonly named: readonly string[];
  /** 其余图片，按文件名自然顺序排列。只采用从开头起连续的歌词本页 */
  readonly rest: readonly string[];
  /** back_inner 与 booklet 的封底，排在最后 */
  readonly last: readonly string[];
}

/** 将图片按所在目录分组，每组整理为歌词本候选，并排除名称表明不是歌词本页的图片 */
export function bookletCandidates(paths: readonly string[]): BookletCandidates[] {
  const groups = new Map<string, { named: [number, string][]; rest: string[] }>();
  for (const path of [...paths].sort(collator.compare)) {
    const rank = namedRank(wordsOf(path));
    if (rank === -1) continue;
    const directory = path.slice(0, path.lastIndexOf('\\'));
    const group = groups.get(directory) ?? { named: [], rest: [] };
    groups.set(directory, group);
    if (rank === null) group.rest.push(path);
    else group.named.push([rank, path]);
  }
  return [...groups.values()].map(({ named, rest }) => {
    // sort 是稳定排序，次序相同时保持文件名的自然顺序
    const ranked = named.sort((a, b) => a[0] - b[0]);
    return {
      named: ranked.filter(([rank]) => rank < 3).map(([, path]) => path),
      rest,
      last: ranked.filter(([rank]) => rank === 3).map(([, path]) => path),
    };
  });
}

/**
 * 从文件头读取图片的像素尺寸。JPEG 取第一个帧头，PNG 取 IHDR，TIFF 取第一个目录。无法读取时为 null。
 * TIFF 的目录可能位于文件末尾，不在 `bytes` 中时需要另行读取，见 `tiffSize`
 */
export function imageSize(bytes: Uint8Array): ImageSize | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = (width: number, height: number) =>
    width > 0 && height > 0 ? { width, height } : null;
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452)
    return size(view.getUint32(16), view.getUint32(20));
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return tiffSize(bytes);
  let at = 2;
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    // 段标记前的填充字节
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // 不带长度的标记
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // 帧头 SOF0 到 SOF15。C4、C8、CC 分别为哈夫曼表、保留标记与算术编码表
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return size(view.getUint16(at + 7), view.getUint16(at + 5));
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}
