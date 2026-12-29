import {
  bookletCandidates,
  discShaped,
  pageShapeOf,
  type ImageSize,
  type PageShape,
} from './scanArt.ts';
import type { StageSize } from './formation.ts';

/** 歌词本的一页图片 */
export interface BookletPage {
  readonly path: string;
  readonly size: ImageSize;
  readonly shape: PageShape;
}

/**
 * 从专辑目录的图片中识别歌词本各页，没有歌词本时返回空表
 *
 * - 每个目录采用能按名称排序的各页，以及其余图片中从开头起连续的歌词本页，遇到第一张不符合的图片时停止
 * - 连续部分末尾接近正方形的单页，逐张用 `isDisc` 检查，排除碟片
 * - 多个目录都有歌词本时，采用页数最多的一个
 * - 只识别出一张单页或竖长页时，通常是专辑封面，不视为歌词本
 *
 * `sizeOf` 读取图片的像素尺寸，无法读取时为 null，视为不符合。`isDisc` 解码图片并判断是否为碟片
 */
export async function collectPages(
  paths: readonly string[],
  sizeOf: (path: string) => Promise<ImageSize | null>,
  isDisc: (page: BookletPage) => Promise<boolean>,
): Promise<BookletPage[]> {
  let best: BookletPage[] = [];
  for (const group of bookletCandidates(paths)) {
    const pages: BookletPage[] = [];
    const add = async (path: string) => {
      const size = await sizeOf(path);
      const shape = size && pageShapeOf(size);
      if (size && shape) pages.push({ path, size, shape });
      return Boolean(shape);
    };
    for (const path of group.named) await add(path);
    const named = pages.length;
    for (const path of group.rest) if (!(await add(path))) break;
    // 按编号扫描时，碟片两面通常紧跟在小册子之后，宽高比与单页相同
    while (pages.length > named) {
      const tail = pages.at(-1);
      if (!tail || !discShaped(tail.size) || !(await isDisc(tail))) break;
      pages.pop();
    }
    for (const path of group.last) await add(path);
    if (pages.length > best.length) best = pages;
  }
  const only = best.length === 1 ? best[0]?.shape : undefined;
  return only === 'single' || only === 'tall' ? [] : best;
}

/** 版面的一半：一张单页，或跨页图的左半、右半。`page` 是图片序号 */
export interface Leaf {
  readonly page: number;
  readonly half: 'whole' | 'left' | 'right';
}

/**
 * 一个版面。`open` 为翻开的左右两页，其中一侧可以为空。`loose` 为单独显示、不绘制书脊的长折页或竖长页。
 * `first` 与 `last` 是版面的起止页码，从 1 开始
 */
export type Sheet =
  | {
      readonly kind: 'open';
      readonly left: Leaf | null;
      readonly right: Leaf | null;
      readonly first: number;
      readonly last: number;
    }
  | {
      readonly kind: 'loose';
      readonly page: number;
      readonly first: number;
      readonly last: number;
    };

type Unnumbered =
  | { readonly kind: 'open'; readonly left: Leaf | null; readonly right: Leaf | null }
  | { readonly kind: 'loose'; readonly page: number };

const whole = (page: number): Leaf => ({ page, half: 'whole' });

/** 一张图片包含的页数。跨页为 2 页，长折页按宽高比四舍五入，其余为 1 页 */
function pageCount(page: BookletPage): number {
  if (page.shape === 'spread') return 2;
  return page.shape === 'fold' ? Math.round(page.size.width / page.size.height) : 1;
}

/** 歌词本的总页数，显示在分页器上 */
export function pageTotal(pages: readonly BookletPage[]): number {
  return pages.reduce((sum, page) => sum + pageCount(page), 0);
}

/**
 * 将各页排成版面。第一个版面为外封，封面在右页，封底（最后一页）在左页，两者通常是同一张纸
 *
 * - 第一张是单页时，视为封面。其后紧跟一张单页、再后是跨页、且末尾不是单页时，紧跟的单页视为封底
 * - 第一张是跨页且还有其他图片时，视为外封，右半为封面，左半为封底
 * - 其余的跨页、长折页与竖长页各自成为一个版面。连续的单页两两组成左右页，剩余的单页放在左页
 * - 最后一个版面只有左页时，该页视为封底，合并到封面左侧
 *
 * 页码按 `pageCount` 累计，外封只计封面的页码
 */
export function sheetsOf(pages: readonly BookletPage[]): Sheet[] {
  const order = pages.map((_, index) => index);
  const shapeAt = (at: number) => {
    const index = order[at];
    return index === undefined ? undefined : pages[index]?.shape;
  };
  const sheets: Sheet[] = [];
  let next = 1;
  const push = (sheet: Unnumbered, count: number) => {
    sheets.push({ ...sheet, first: next, last: next + count - 1 });
    next += count;
  };
  let at = 0;
  let tail: Leaf | undefined;
  if (shapeAt(0) === 'single') {
    push({ kind: 'open', left: null, right: whole(0) }, 1);
    at = 1;
    if (
      shapeAt(1) === 'single' &&
      shapeAt(2) === 'spread' &&
      shapeAt(order.length - 1) !== 'single'
    )
      tail = whole(order.splice(1, 1)[0] ?? 0);
  } else if (shapeAt(0) === 'spread' && order.length > 1) {
    push({ kind: 'open', left: null, right: { page: 0, half: 'right' } }, 1);
    tail = { page: 0, half: 'left' };
    at = 1;
  }
  while (at < order.length) {
    const index = order[at] ?? 0;
    const page = pages[index];
    at++;
    if (!page) continue;
    if (page.shape === 'spread') {
      push(
        {
          kind: 'open',
          left: { page: index, half: 'left' },
          right: { page: index, half: 'right' },
        },
        2,
      );
    } else if (page.shape !== 'single') {
      push({ kind: 'loose', page: index }, pageCount(page));
    } else if (shapeAt(at) === 'single') {
      push({ kind: 'open', left: whole(index), right: whole(order[at] ?? 0) }, 2);
      at++;
    } else push({ kind: 'open', left: whole(index), right: null }, 1);
  }
  if (tail) push({ kind: 'open', left: tail, right: null }, 1);
  const head = sheets[0];
  const end = sheets.at(-1);
  if (
    sheets.length > 1 &&
    head?.kind === 'open' &&
    !head.left &&
    end?.kind === 'open' &&
    !end.right
  ) {
    sheets.pop();
    sheets[0] = { ...head, left: end.left };
  }
  return sheets;
}

/** 分页器显示的页码，如「4–5 / 14」 */
export function pageLabel(sheet: Sheet, total: number): string {
  const range = sheet.first === sheet.last ? `${sheet.first}` : `${sheet.first}–${sheet.last}`;
  return `${range} / ${total}`;
}

/** 舞台上的矩形区域（CSS 像素） */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 版面上下的留白（CSS 像素）。上方供顶栏的按键使用，下方供分页器与播放栏使用 */
const TOP = 96;
const BOTTOM = 164;

/** 翻开时每页的边长（CSS 像素）。两页并排，左右各留 100，上下共留 260 */
export function pageSide(stage: StageSize): number {
  return Math.max(120, Math.floor(Math.min(stage.height - TOP - BOTTOM, (stage.width - 200) / 2)));
}

/** 版面在舞台上的位置。翻开的版面宽度为两页，长折页与竖长页按原比例放入同样大小的区域 */
export function sheetRect(sheet: Sheet, pages: readonly BookletPage[], stage: StageSize): Rect {
  const side = pageSide(stage);
  const size = sheet.kind === 'loose' ? pages[sheet.page]?.size : undefined;
  const ratio = size ? size.width / size.height : 2;
  const width = Math.min(2 * side, side * ratio);
  const height = width / ratio;
  return {
    x: (stage.width - width) / 2,
    y: TOP + (stage.height - TOP - BOTTOM - height) / 2,
    width,
    height,
  };
}

/** 版面中各图片的显示宽度（CSS 像素），用于确定解码尺寸。单页为一页宽，跨页图为两页宽，长折页与竖长页为版面宽度 */
export function pageWidths(
  sheet: Sheet,
  pages: readonly BookletPage[],
  stage: StageSize,
): { readonly page: number; readonly width: number }[] {
  if (sheet.kind === 'loose')
    return [{ page: sheet.page, width: sheetRect(sheet, pages, stage).width }];
  const side = pageSide(stage);
  const widths = new Map<number, number>();
  for (const leaf of [sheet.left, sheet.right]) {
    if (leaf) widths.set(leaf.page, leaf.half === 'whole' ? side : 2 * side);
  }
  return [...widths].map(([page, width]) => ({ page, width }));
}

/** 小册子取出后的落点。第一个版面有右页时为右页，否则为左页。长折页与竖长页为整个版面 */
export function landingRect(sheet: Sheet, pages: readonly BookletPage[], stage: StageSize): Rect {
  const rect = sheetRect(sheet, pages, stage);
  if (sheet.kind === 'loose') return rect;
  const half = rect.width / 2;
  return { ...rect, x: sheet.right ? rect.x + half : rect.x, width: half };
}

/** 阅读时的缩放与平移。`zoom` 以适应窗口为 1，`x` 与 `y` 是版面中心相对适应窗口时的偏移（CSS 像素） */
export interface View {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}

export const FIT: View = { zoom: 1, x: 0, y: 0 };
export const MAX_ZOOM = 4;

/** 限制一个方向上的平移。版面大于舞台时不露出舞台边缘，小于舞台时不超出舞台 */
function clampAxis(offset: number, center: number, size: number, extent: number) {
  const a = size / 2 - center;
  const b = extent - center - size / 2;
  return Math.min(Math.max(offset, Math.min(a, b)), Math.max(a, b));
}

/** 将平移限制在允许范围内。缩放不大于 1 时恢复为适应窗口 */
export function clampView(view: View, rect: Rect, stage: StageSize): View {
  if (view.zoom <= 1) return FIT;
  return {
    zoom: Math.min(view.zoom, MAX_ZOOM),
    x: clampAxis(view.x, rect.x + rect.width / 2, rect.width * view.zoom, stage.width),
    y: clampAxis(view.y, rect.y + rect.height / 2, rect.height * view.zoom, stage.height),
  };
}

/** 以舞台上的 (px, py) 为中心缩放到 `zoom`，该点对应的内容保持在原处 */
export function zoomAt(
  view: View,
  zoom: number,
  px: number,
  py: number,
  rect: Rect,
  stage: StageSize,
): View {
  const next = Math.min(Math.max(zoom, 1), MAX_ZOOM);
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const k = next / view.zoom;
  return clampView(
    { zoom: next, x: px - cx - (px - cx - view.x) * k, y: py - cy - (py - cy - view.y) * k },
    rect,
    stage,
  );
}

/** 版面当前可见的区域，按版面宽高归一化到 0 到 1，对应小地图中的方框 */
export function visiblePart(view: View, rect: Rect, stage: StageSize): Rect {
  const part = (offset: number, start: number, size: number, extent: number) => {
    const scaled = size * view.zoom;
    const from = start + size / 2 + offset - scaled / 2;
    const a = Math.min(Math.max(-from / scaled, 0), 1);
    const b = Math.min(Math.max((extent - from) / scaled, 0), 1);
    return [a, b - a] as const;
  };
  const [x, width] = part(view.x, rect.x, rect.width, stage.width);
  const [y, height] = part(view.y, rect.y, rect.height, stage.height);
  return { x, y, width, height };
}
