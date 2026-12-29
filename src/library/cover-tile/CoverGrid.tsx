import { useAtomValueRawSync } from 'jotai/react';
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { useElementWidth } from '../../kit/useElementWidth.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import styles from './CoverGrid.module.css';
import {
  flatHeight,
  flatPlace,
  gridRowHeight,
  layoutRow,
  STANDARD_TILE_METRICS,
  STANDARD_TILE_SIZE,
  tailShift,
  type TileMetrics,
} from './tileGeometry.ts';
import { REFLOW_KEY_ATTR, tileReflowKey, type ReflowPlace } from './tileReflow.ts';
import { scrollAreaOf, useGridWindow } from './useGridWindow.ts';
import { useTileReflow } from './useTileReflow.ts';

/** 条目超过这么多才开窗口：几十块全画比量位置、卸装图块更省，也少一层行为 */
const WINDOW_FROM = 200;

/** 平铺网格几何规范：`size` 是目标边长，其余属性继承 `TileMetrics` */
export interface CoverGridShape extends TileMetrics {
  readonly size: number;
  /** 画面的高宽比，缺省为 1（方形）；行高按实际边长乘它再加文字算 */
  readonly ratio?: number;
}

/** 方形图块网格规范（用于专辑、歌单等）：目标边长固定，间距与文字区沿用封面墙默认档 */
export const STANDARD_GRID_SHAPE: CoverGridShape = {
  ...STANDARD_TILE_METRICS,
  size: STANDARD_TILE_SIZE,
};

export interface CoverGridProps<T> {
  readonly shape: CoverGridShape;
  readonly items: readonly T[];
  /** 条目稳定唯一标识，用于在换列位移动画中匹配 DOM 元素起点 */
  keyOf(item: NoInfer<T>): string;
  /** 渲染单个图块内容；单元格由网格绝对定位，宽度对应边长，高度由内容自适应。`tileSize` 是此刻的边长，按它取图 */
  render(item: T, tileSize: number): ReactNode;
  readonly label?: string;
  /**
   * 条目很多（超过 `WINDOW_FROM`）时只画视口里与上下几行的图块（`useGridWindow`），离开视口的图块卸掉，
   * 它们的悬停与图片加载状态不留。视口按这个滚动区算，还没挂上时给 null；
   * 不给就用最近的纵向滚动祖先，没有这样的祖先时全画
   */
  readonly scroller?: HTMLElement | null;
  /** 只画前这么多行，其余不画（概览里的预览）；不给就全画 */
  readonly previewRows?: number;
  /** 最后一行不满时整行居中；不给就靠左对齐网格列 */
  readonly centerTail?: boolean;
  /** 画在网格上面的一块（节头之类）：拿到网格有没有超出 `previewRows` 行，也就是还有没露出的 */
  readonly header?: (state: { readonly overflow: boolean }) => ReactNode;
}

interface TileContentProps<T> {
  readonly item: T;
  readonly size: number;
  render(item: T, tileSize: number): ReactNode;
}

function TileContent<T>({ item, size, render }: TileContentProps<T>) {
  return render(item, size);
}

/** 开窗的网格随滚动重渲染时，留在窗口里的图块不重画；页面重渲染会换掉 `render`，图块照常重画 */
const MemoTileContent = memo(TileContent) as typeof TileContent;

/**
 * 平铺封面网格组件，布局与换列位移动画沿用封面墙规范（`layoutRow`、`tileReflow.ts`）
 * 图块铺满整行，边长随宽度在目标边长上下浮动；未满一行时靠左对齐网格列
 * 换列时视口内元素平滑位移，跨度超过一屏的元素原地淡入；减弱动效时直接到位
 *
 * 条目超过 `WINDOW_FROM` 时按行开窗口，见 `scroller`
 */
export function CoverGrid<T>({
  shape,
  items: all,
  keyOf,
  render,
  label,
  scroller,
  previewRows,
  centerTail = false,
  header,
}: CoverGridProps<T>) {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [width, setWidth] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  // 容器宽度变化时同步刷新状态。ResizeObserver 在排版后绘制前触发，若走常规 React 调度会延迟至绘制后渲染，导致拖动窗口调整宽度时图块落后一帧
  const measure = useElementWidth<HTMLDivElement>((next) => flushSync(() => setWidth(next)));
  const row = layoutRow(width, shape.size, shape);
  const rowHeight = gridRowHeight(Math.round(row.tileSize * (shape.ratio ?? 1)), shape);
  const cap = previewRows === undefined ? all.length : previewRows * row.perRow;
  const overflow = all.length > cap;
  const items = overflow ? all.slice(0, cap) : all;
  const many = items.length > WINDOW_FROM;
  /** 没给滚动区时找到的那一个：null 是还没找，undefined 是没有可滚动的祖先 */
  const [nearest, setNearest] = useState<HTMLElement | null | undefined>(null);
  useLayoutEffect(() => {
    if (scroller === undefined && many) setNearest(scrollAreaOf(list.current) ?? undefined);
  }, [scroller, many]);
  const area = scroller !== undefined ? scroller : nearest;
  const windowed = many && area !== undefined;
  const view = useGridWindow({
    scroller: windowed ? area : undefined,
    list,
    rowCount: Math.ceil(items.length / row.perRow),
    perRow: row.perRow,
    rowHeight,
  });
  const from = view.first * row.perRow;
  const shown = items.slice(from, view.last * row.perRow);
  const placeOf = (index: number) =>
    flatPlace(index, row, rowHeight, centerTail ? tailShift(index, items.length, row.perRow) : 0);
  const places = new Map<string, ReflowPlace>();
  shown.forEach((item, offset) => {
    const { x, y } = placeOf(from + offset);
    places.set(tileReflowKey(keyOf(item)), { x, y });
  });
  const scrollRef = useMemo(() => ({ current: area ?? null }), [area]);
  useTileReflow({
    rows: list,
    ...(windowed ? { scroller: scrollRef } : {}),
    places,
    columns: width > 0 ? row.perRow : 0,
    animate: !reduced,
    scrollBefore: windowed ? view.scrollBefore : null,
  });
  const vars: CSSProperties & Record<`--${string}`, string> = {
    '--tile-size': `${row.tileSize}px`,
    '--tile-line': `${shape.lineHeight}px`,
    // 单元格横坐标由 CSS 变量在样式中计算，块间距随宽度变化时图块不必逐个更新
    '--tile-pitch': `${row.tileSize + row.spacing}px`,
  };
  return (
    <div className={styles.root}>
      {header?.({ overflow })}
      {/* 使用高度为 0 的独立标记元素测量宽度，避免因网格自身高度随内容变化引发循环尺寸观测 */}
      <div ref={measure} aria-hidden />
      <div
        ref={list}
        role="list"
        aria-label={label}
        className={styles.list}
        style={{ ...vars, height: flatHeight(items.length, row.perRow, rowHeight, shape.gap) }}
      >
        {shown.map((item, offset) => {
          const index = from + offset;
          const key = keyOf(item);
          const { column, y } = placeOf(index);
          return (
            <div
              key={key}
              role="listitem"
              {...(windowed ? { 'aria-setsize': items.length, 'aria-posinset': index + 1 } : {})}
              className={styles.cell}
              {...{ [REFLOW_KEY_ATTR]: tileReflowKey(key) }}
              style={{ '--tile-column': String(column), '--tile-y': `${y}px` } as CSSProperties}
            >
              <MemoTileContent item={item} size={row.tileSize} render={render} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
