import type { GridItem, GridRowItem } from './albumGridLayout.ts';
import type { RowLayout } from '../cover-tile/tileGeometry.ts';
import { albumKeyOf, type Album, type AlbumKey } from '../../host/libraryContract.ts';

// 封面墙的下拉：单击一张封面，在它那一行下面插一条下拉，列出这张专辑的曲目。下拉是条目流里的一种
// 条目，插在被点那一行后面，不改列数算法：列数一变行重新切，下拉跟着那张专辑挂到它新的所在行后面。
// 纯函数，入参一律不改

/** 下拉面板的几何，CSS 像素 */
export const DROPDOWN_METRICS = {
  /** 曲目行高 */
  rowHeight: 44,
  /** 曲目行左右的内边距。曲目区往两边各伸出这么多，序号与时长才与标题、按键的边对齐 */
  rowInset: 8,
  /** 曲目区放不下时底边渐隐的高；末尾多留这么高，滚到底时最后一行停在渐隐上面 */
  tracksFade: 56,
  /** 作品名与它下一行的副信息 */
  workHeight: 52,
  /** 碟名小标题 */
  discHeight: 32,
  /** 同一栏里相邻两个作品之间：分隔线与上下留白 */
  workGap: 21,
  columnMin: 420,
  /** 只排一栏时最宽到这里；再宽就放得下两栏了 */
  columnMax: 880,
  columnGap: 40,
  maxColumns: 3,
  /** 面板高的上限是视口高减它：被点那一排图块的下半截与名字留在视野里 */
  viewportReserve: 200,
  /** 面板至少这么高：头部、几行曲目与上下内边距放得下 */
  minHeight: 280,
} as const;

/** 一档面板宽下的版式，CSS 像素 */
export interface DropdownFrame {
  /** 窄：封面缩小，按键落到名字下面，曲目排在封面下方、占满整宽 */
  readonly narrow: boolean;
  /** 封面边长；面板矮到放不下时由渲染层缩小 */
  readonly cover: number;
  /** 面板上下的内边距。左右与图块对齐，不另留 */
  readonly padding: number;
  /** 封面与右边内容的间距 */
  readonly gap: number;
  /** 内容顶边到曲目区顶边：头部（名字、标签与按键）连同它下面的间距 */
  readonly head: number;
}

/** 封面取图的档位：各档边长里最大的，每张专辑取同一档 */
export const DROPDOWN_COVER = 280;

export function dropdownFrame(panelWidth: number): DropdownFrame {
  if (panelWidth < 860) return { narrow: true, cover: 120, padding: 24, gap: 16, head: 136 };
  const cover = panelWidth < 1100 ? 220 : DROPDOWN_COVER;
  return { narrow: false, cover, padding: 36, gap: 36, head: 96 };
}

/** 下拉面板的宽：与图块行一样宽 */
export function dropdownPanelWidth(row: RowLayout): number {
  return row.perRow * row.tileSize + Math.max(0, row.perRow - 1) * row.spacing;
}

/** 曲目区的宽，含两边伸出的 `rowInset` */
export function dropdownTracksWidth(panelWidth: number): number {
  const { narrow, cover, gap } = dropdownFrame(panelWidth);
  const beside = narrow ? 0 : cover + gap;
  return Math.max(0, panelWidth - beside + 2 * DROPDOWN_METRICS.rowInset);
}

/** 一首曲目排栏要的：碟号（从 1 起）与所属作品，不成组时作品为 null */
export interface TrackShape {
  readonly disc: number;
  readonly work: string | null;
}

/** 曲名里作品名与乐章名之间的分隔 */
const WORK_SEPARATOR = ': ';

/** 曲名冒号前的部分；没有冒号或冒号在开头时为 null */
function workPrefix(title: string): string | null {
  const at = title.indexOf(WORK_SEPARATOR);
  return at > 0 ? title.slice(0, at) : null;
}

/**
 * 各首的碟号与作品。同一碟里连续两首以上曲名冒号前的部分相同，就算同一个作品；只有一首的不成组。
 * 宿主不给作品标签，只能按曲名认
 */
export function trackShapes(
  tracks: readonly { readonly title: string; readonly discNumber: number }[],
): TrackShape[] {
  const discs = tracks.map((track) => Math.max(1, Math.floor(track.discNumber) || 1));
  const prefixes = tracks.map((track) => workPrefix(track.title));
  const same = (a: number, b: number) =>
    discs[a] === discs[b] && prefixes[a] !== null && prefixes[a] === prefixes[b];
  return tracks.map((_, index) => ({
    disc: discs[index] ?? 1,
    work: same(index, index - 1) || same(index, index + 1) ? (prefixes[index] ?? null) : null,
  }));
}

/** 曲目还没到时按专辑行记的首数与碟数估：各碟首数均分，都不成组 */
export function estimatedShapes(trackCount: number, discCount: number): TrackShape[] {
  const count = Math.max(0, Math.floor(trackCount));
  const discs = Math.max(1, Math.floor(discCount));
  return Array.from({ length: count }, (_, index) => ({
    disc: Math.floor((index * discs) / count) + 1,
    work: null,
  }));
}

/** 排栏的单元：一个作品组整组一个，其余每首一个；单元不拆到两栏 */
export interface TrackUnit {
  /** 第一首的序号，从 0 起 */
  readonly first: number;
  readonly count: number;
  /** 挂在这一单元前面的碟名；多碟专辑每碟的第一个单元才有 */
  readonly disc: number | null;
  readonly work: string | null;
}

export function trackUnits(shapes: readonly TrackShape[]): TrackUnit[] {
  const multiDisc = new Set(shapes.map((shape) => shape.disc)).size > 1;
  const units: TrackUnit[] = [];
  let index = 0;
  while (index < shapes.length) {
    const shape = shapes[index]!;
    let end = index + 1;
    if (shape.work !== null) {
      while (
        end < shapes.length &&
        shapes[end]!.disc === shape.disc &&
        shapes[end]!.work === shape.work
      )
        end += 1;
    }
    const opensDisc = index === 0 || shapes[index - 1]!.disc !== shape.disc;
    units.push({
      first: index,
      count: end - index,
      disc: multiDisc && opensDisc ? shape.disc : null,
      work: shape.work,
    });
    index = end;
  }
  return units;
}

function unitHeight(unit: TrackUnit): number {
  const { rowHeight, workHeight, discHeight } = DROPDOWN_METRICS;
  return (
    (unit.disc === null ? 0 : discHeight) +
    (unit.work === null ? 0 : workHeight) +
    unit.count * rowHeight
  );
}

/** 曲目区分几栏：按宽放得下几栏就分几栏，但每栏至少摊到两个单元，几首曲目不横着排成一行 */
export function trackColumnCount(tracksWidth: number, units: readonly TrackUnit[]): number {
  const { columnMin, columnGap, maxColumns } = DROPDOWN_METRICS;
  const byWidth = Math.floor((tracksWidth + columnGap) / (columnMin + columnGap));
  return Math.max(1, Math.min(maxColumns, byWidth, Math.ceil(units.length / 2)));
}

/** 曲目区里一项的位置：栏从 0 起，上沿相对曲目区顶边 */
export type PlacedTrackItem =
  | { readonly kind: 'disc'; readonly disc: number; readonly column: number; readonly top: number }
  | {
      readonly kind: 'work';
      readonly work: string;
      readonly first: number;
      readonly count: number;
      readonly column: number;
      readonly top: number;
      /** 同一栏里上面紧挨着另一个作品：在这一项上方画分隔线 */
      readonly divided: boolean;
    }
  | {
      readonly kind: 'track';
      readonly index: number;
      readonly column: number;
      readonly top: number;
      /** 作品组里的乐章：缩进一格，只写冒号后的部分 */
      readonly movement: boolean;
    };

export interface TrackLayout {
  readonly items: readonly PlacedTrackItem[];
  readonly columns: number;
  /** 最高那一栏的高 */
  readonly height: number;
  /** 各首所在的栏与上沿，按曲目序号；键盘移动与滚到某一首用 */
  readonly tracks: readonly { readonly column: number; readonly top: number }[];
}

/**
 * 把单元按顺序排进 `columns` 栏：各栏的高尽量相同，先排满一栏再接下一栏。放进当前栏会让它超过平均高的
 * 一半以上时换到下一栏，最后一栏收下剩下的全部。同一栏里相邻两个作品之间留 `workGap` 画分隔线
 */
export function layoutTracks(units: readonly TrackUnit[], columns: number): TrackLayout {
  const { rowHeight, workHeight, discHeight, workGap } = DROPDOWN_METRICS;
  const count = Math.max(1, Math.floor(columns));
  const total = units.reduce((sum, unit) => sum + unitHeight(unit), 0);
  const target = total / count;
  const items: PlacedTrackItem[] = [];
  const tracks: { column: number; top: number }[] = [];
  const heights = [0];
  let previousWork = false;
  for (const unit of units) {
    const column = heights.length - 1;
    const height = unitHeight(unit);
    if (heights[column]! > 0 && column < count - 1 && heights[column]! + height / 2 > target) {
      heights.push(0);
      previousWork = false;
    }
    const at = heights.length - 1;
    let top = heights[at]!;
    const divided = unit.work !== null && previousWork && unit.disc === null;
    if (divided) top += workGap;
    if (unit.disc !== null) {
      items.push({ kind: 'disc', disc: unit.disc, column: at, top });
      top += discHeight;
    }
    if (unit.work !== null) {
      items.push({
        kind: 'work',
        work: unit.work,
        first: unit.first,
        count: unit.count,
        column: at,
        top,
        divided,
      });
      top += workHeight;
    }
    for (let index = unit.first; index < unit.first + unit.count; index += 1) {
      items.push({ kind: 'track', index, column: at, top, movement: unit.work !== null });
      tracks[index] = { column: at, top };
      top += rowHeight;
    }
    heights[at] = top;
    previousWork = unit.work !== null;
  }
  return { items, columns: heights.length, height: Math.max(0, ...heights), tracks };
}

/**
 * 面板的高：头部加曲目区，不矮于封面，外加上下内边距；不高于视口高减 `viewportReserve`，这个上限至少
 * `minHeight`。曲目区放不下时在面板里滚动
 */
export function dropdownPanelHeight(
  tracksHeight: number,
  panelWidth: number,
  viewport: number,
): number {
  const { cover, padding, head } = dropdownFrame(panelWidth);
  const { viewportReserve, minHeight } = DROPDOWN_METRICS;
  const ceiling = Math.max(minHeight, viewport - viewportReserve);
  const content = Math.max(cover, head + Math.ceil(tracksHeight));
  return Math.min(ceiling, content + 2 * padding);
}

/** 一张专辑在这么宽的面板、这么高的视口里的面板高；曲目没到时传估出来的 `shapes` */
export function dropdownPanelFor(
  shapes: readonly TrackShape[],
  panelWidth: number,
  viewport: number,
): number {
  const units = trackUnits(shapes);
  const columns = trackColumnCount(dropdownTracksWidth(panelWidth), units);
  return dropdownPanelHeight(layoutTracks(units, columns).height, panelWidth, viewport);
}

/** 条目流里的一条下拉 */
export interface GridDropdownItem {
  readonly kind: 'dropdown';
  /** 这一条下拉的身份：同一行里换一张专辑不换，渲染键与动画都按它认 */
  readonly id: number;
  readonly album: Album;
  readonly sectionKey: string | null;
  /** 被点那张在它那一行里是第几块，箭头指着它 */
  readonly column: number;
  /** 在条目流里占的高：面板高加一个行间距，与图块行底下留的行间距一样 */
  readonly size: number;
}

/** 要插的一条：哪张专辑（在哪一节里被点的）、面板多高 */
export interface DropdownPlacement {
  readonly id: number;
  readonly album: Album;
  readonly sectionKey: string | null;
  readonly panel: number;
}

/** 专辑所在的行：先找 `section` 那一节的，没有再取第一块所在的行（按艺术家分节时一张在几节里各一块） */
export function rowHolding(
  items: readonly GridItem[],
  key: AlbumKey,
  section: string | null,
): { index: number; column: number; row: GridRowItem } | undefined {
  let fallback: { index: number; column: number; row: GridRowItem } | undefined;
  for (const [index, item] of items.entries()) {
    if (item.kind !== 'row') continue;
    const column = item.albums.findIndex((album) => albumKeyOf(album) === key);
    if (column < 0) continue;
    const hit = { index, column, row: item };
    if (item.sectionKey === section) return hit;
    fallback ??= hit;
  }
  return fallback;
}

/**
 * 把下拉插进条目流，每条插在它那张专辑所在行的后面。换到别的行时新旧两条同时在流里（旧的在收、新的
 * 在展），所以入参是个列表，排在前面的优先：同一行里至多挂一条，后来的那条不插。专辑被折叠、被过滤掉
 * 或不在清单里时那一条不插。`gap` 是行间距
 */
export function withDropdowns(
  items: readonly GridItem[],
  placements: readonly DropdownPlacement[],
  gap: number,
): GridItem[] {
  if (placements.length === 0) return [...items];
  const after = new Map<number, GridDropdownItem>();
  for (const placement of placements) {
    const hit = rowHolding(items, albumKeyOf(placement.album), placement.sectionKey);
    if (!hit || after.has(hit.index)) continue;
    after.set(hit.index, {
      kind: 'dropdown',
      id: placement.id,
      album: placement.album,
      sectionKey: hit.row.sectionKey,
      column: hit.column,
      size: placement.panel + gap,
    });
  }
  return items.flatMap((item, index) => {
    const dropdown = after.get(index);
    return dropdown ? [item, dropdown] : [item];
  });
}

/** 一个条目在条目流里占多高：图块行与节头按显示样式的几何，下拉按自己带的高 */
export function flowItemSize(item: GridItem, rowHeight: number, headerHeight: number): number {
  if (item.kind === 'dropdown') return item.size;
  return item.kind === 'header' ? headerHeight : rowHeight;
}

/** 条目在条目流里各自的上沿，末尾多一项是总高 */
export function itemTops(items: readonly GridItem[], sizeOf: (item: GridItem) => number): number[] {
  const tops = [0];
  let top = 0;
  for (const item of items) {
    top += sizeOf(item);
    tops.push(top);
  }
  return tops;
}

/** 条目流的几何：图块行高、节头高与行间距，CSS 像素 */
export interface FlowMetrics {
  readonly rowHeight: number;
  readonly headerHeight: number;
  readonly gap: number;
}

/** 插上这几条下拉之后的条目流与各条目的上沿（末尾多一项是总高） */
export function flowWith(
  items: readonly GridItem[],
  placements: readonly DropdownPlacement[],
  metrics: FlowMetrics,
): { readonly flow: GridItem[]; readonly tops: number[] } {
  const flow = withDropdowns(items, placements, metrics.gap);
  const tops = itemTops(flow, (item) =>
    flowItemSize(item, metrics.rowHeight, metrics.headerHeight),
  );
  return { flow, tops };
}

/**
 * 下拉 `id` 在条目流里的位置：它那一行的上沿、它自己的上沿与下一个条目的上沿（含底下的行间距）；
 * 没插进去时答 undefined
 */
export function dropdownSpan(
  flow: readonly GridItem[],
  tops: readonly number[],
  id: number,
): { readonly rowTop: number; readonly top: number; readonly next: number } | undefined {
  const at = flow.findIndex((item) => item.kind === 'dropdown' && item.id === id);
  if (at < 1) return undefined;
  return { rowTop: tops[at - 1] ?? 0, top: tops[at] ?? 0, next: tops[at + 1] ?? 0 };
}

export interface ScrollTargetInput {
  readonly scrollTop: number;
  /** 视口高 */
  readonly viewport: number;
  /** 被点那一行的上沿与下拉面板的上下沿，按动画结束后的条目流算 */
  readonly rowTop: number;
  readonly dropdownTop: number;
  readonly dropdownBottom: number;
  /** 行间距：下拉底边离视口底边至少留这么多 */
  readonly gap: number;
  /** 动画结束后能滚到的最低处 */
  readonly maxScroll: number;
}

/**
 * 展开时视口要滚到哪。被点那一行与下拉都完整落在视口里、下拉底边离视口底边还留一个行间距时不滚；
 * 否则滚到下拉底边（连同那个行间距）贴视口底边。行与下拉放得下时被点那一行的上沿不滚出视口，往上滚
 * 也只滚到行顶露出来为止；放不下时行顶可以滚出去，下拉上面至少留出 `viewportReserve` 减行间距那么高，
 * 露出那一行的下半截与名字
 */
export function scrollTargetFor(input: ScrollTargetInput): number {
  const { scrollTop, viewport, rowTop, dropdownTop, dropdownBottom, gap, maxScroll } = input;
  const fits = rowTop >= scrollTop && dropdownBottom + gap <= scrollTop + viewport;
  if (fits) return scrollTop;
  const bottomAligned = dropdownBottom + gap - viewport;
  const tall = dropdownBottom + gap - rowTop > viewport;
  const keep = DROPDOWN_METRICS.viewportReserve - gap;
  const limit = tall ? Math.max(rowTop, dropdownTop - keep) : rowTop;
  const target = Math.min(limit, Math.max(scrollTop, bottomAligned));
  return Math.max(0, Math.min(Math.max(0, maxScroll), target));
}

/** 算下拉动画的滚动目标要的几何：此刻的条目流（不含下拉）与滚动容器 */
export interface FoldGeometry extends FlowMetrics {
  readonly items: readonly GridItem[];
  readonly scrollTop: number;
  readonly viewport: number;
  /** 滚动容器上下内边距之和：能滚到的最低处是总高加它再减视口高 */
  readonly padding: number;
}

/**
 * 下拉动完之后视口该在哪，按动完的条目流（只插还开着的 `placements`）算。给了 `reveal`（展开或改高
 * 的那条）就照 `scrollTargetFor` 让它那一行与面板露出来，它不在条目流里答 undefined；不给是只有收起，
 * 内容变短时视口被迫上移到能滚到的最低处，否则不动
 */
export function foldScrollTarget(
  geometry: FoldGeometry,
  placements: readonly DropdownPlacement[],
  reveal: { readonly id: number; readonly panel: number } | null,
): number | undefined {
  const { flow, tops } = flowWith(geometry.items, placements, geometry);
  const maxScroll = (tops[tops.length - 1] ?? 0) + geometry.padding - geometry.viewport;
  const { scrollTop, viewport, gap } = geometry;
  if (!reveal) return Math.max(0, Math.min(scrollTop, maxScroll));
  const span = dropdownSpan(flow, tops, reveal.id);
  if (!span) return undefined;
  const dropdownBottom = span.top + reveal.panel;
  return scrollTargetFor({
    scrollTop,
    viewport,
    rowTop: span.rowTop,
    dropdownTop: span.top,
    dropdownBottom,
    gap,
    maxScroll,
  });
}
