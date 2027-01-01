import { ChevronRight16Regular } from '@fluentui/react-icons';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useElementWidth } from '../../../kit/useElementWidth.ts';
import {
  STANDARD_TILE_METRICS,
  STANDARD_TILE_SIZE,
  tilesPerRow,
} from '../../cover-tile/tileGeometry.ts';
import { ARTIST_GRID_SHAPE } from '../../cover-tile/ObjectTile.tsx';
import { HomeRail, RailPagerContext, TILE_VARS } from '../../home/HomeRail.tsx';
import { peekShape, RAIL_GAP, railLayout } from '../../home/homeRail.ts';
import { HomeRow } from '../../home/HomeRow.tsx';
import styles from './Overview.module.css';

/** 首帧估算用的宽度，挂上后按实际宽度重排 */
const INITIAL_WIDTH = 700;

/**
 * 一个来源的结果区。媒体库与在线平台合看时各占一区，带区标题；只看一边时不给 `title`，页头已写明是哪一边
 */
export function ResultZone({
  title,
  mark,
  counts = [],
  onOpen,
  busy = false,
  dataset,
  children,
}: {
  readonly title?: string | undefined;
  /** 标题前的标志，20 像素 */
  readonly mark?: ReactNode;
  /** 标题后各类的个数，灰色小字 */
  readonly counts?: readonly string[];
  /** 点标题只看这一边 */
  onOpen?(): void;
  readonly busy?: boolean;
  readonly dataset?: Readonly<Record<`data-${string}`, string | true | undefined>>;
  readonly children: ReactNode;
}) {
  return (
    <section className={styles.zone} aria-label={title} aria-busy={busy || undefined} {...dataset}>
      {title && (
        <header className={styles.zoneHead}>
          <h2>
            <span className={styles.mark} aria-hidden>
              {mark}
            </span>
            {onOpen ? (
              <button type="button" className={styles.link} onClick={onOpen}>
                {title}
                <ChevronRight16Regular aria-hidden />
              </button>
            ) : (
              title
            )}
          </h2>
          <span className={styles.counts}>
            {counts.map((count) => (
              <span key={count}>{count}</span>
            ))}
          </span>
        </header>
      )}
      {children}
    </section>
  );
}

/** 不宽于这么多像素时两栏改成上下排，与 `Overview.module.css` 的断点一致 */
const STACKED_WIDTH = 760;

/** 并排的两栏里，左栏头像一共多高（像素）：头像报上来，右边的封面照它定边长。上下排时为 null */
const FacesHeightContext = createContext<{
  readonly height: number | null;
  report(height: number | null): void;
} | null>(null);

/** 左窄右宽的两栏；缺一栏时另一栏占满，两栏都没有时不出。容器窄时上下排 */
export function OverviewSplit({
  side,
  main,
  keepSide = false,
}: {
  readonly side: ReactNode;
  readonly main: ReactNode;
  /** 缺右栏时左栏不占满，仍是左栏的宽度 */
  readonly keepSide?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const [height, report] = useState<number | null>(null);
  const measure = useElementWidth<HTMLDivElement>(setWidth);
  const beside = Boolean(side && main) && width > STACKED_WIDTH;
  const faces = useMemo(() => ({ height: beside ? height : null, report }), [beside, height]);
  if (!side && !main) return null;
  return (
    <FacesHeightContext value={faces}>
      <div
        ref={measure}
        className={styles.split}
        data-single={!(side && (main || keepSide)) || undefined}
      >
        {side && <div>{side}</div>}
        {main && <div>{main}</div>}
      </div>
    </FacesHeightContext>
  );
}

/**
 * 一节封面横排，放不下时翻页键在节标题右端；没有条目时整节不出。与两排头像并排时放大到同高，
 * 最后一行字的下缘对齐
 */
export function TileRail<T>({
  id,
  title,
  items,
  size = STANDARD_TILE_SIZE,
  aligned = false,
  loading = false,
  onOpen,
  keyOf,
  render,
}: {
  /** 同一页里唯一 */
  readonly id: string;
  readonly title: string;
  readonly items: readonly T[];
  /** 图块的目标边长，CSS 像素 */
  readonly size?: number;
  /** 图块与目标边长相同、铺满整行的封面网格同宽，一屏正好整数张；放在这样的网格上方时各列对齐 */
  readonly aligned?: boolean;
  /** 里面是占位：标题不可点，也不出翻页键 */
  readonly loading?: boolean;
  onOpen?(): void;
  keyOf(item: NoInfer<T>): string;
  /** `side` 是图块此刻的边长，CSS 像素，按它取图 */
  render(item: NoInfer<T>, side: number): ReactNode;
}) {
  const [width, setWidth] = useState(INITIAL_WIDTH);
  const measure = useElementWidth<HTMLDivElement>(setWidth);
  const faces = useContext(FacesHeightContext)?.height ?? 0;
  const matched = aligned
    ? (width + RAIL_GAP) / tilesPerRow(width, size, RAIL_GAP) - RAIL_GAP
    : faces - STANDARD_TILE_METRICS.textHeight;
  const shape = useMemo(
    () =>
      aligned || matched > size
        ? { min: matched, max: matched, per: 1 }
        : peekShape(width, items.length, size),
    [width, items.length, size, aligned, matched],
  );
  if (!items.length) return null;
  const side = railLayout(width, items.length, shape, RAIL_GAP).width;
  return (
    <div ref={measure} className={styles.section}>
      <HomeRow section={id} title={title} loading={loading} {...(onOpen ? { onOpen } : {})}>
        <HomeRail
          id={id}
          label={title}
          rowWidth={width}
          shape={shape}
          items={items}
          keyOf={keyOf}
          render={(item) => <div style={TILE_VARS}>{render(item, side)}</div>}
        />
      </HomeRow>
    </div>
  );
}

/** 头像的目标边长与间距，CSS 像素。左栏里一排三位 */
const FACE_SIZE = 96;
const FACE_GAP = 24;
const FACE_ROWS = 2;
/** 两排之间，CSS 像素 */
const FACE_ROW_GAP = 12;

/** 艺人一节：头像排两排，只排完整的，多出来的翻页看 */
export function ArtistFaces<T>({
  id,
  title,
  items,
  loading = false,
  onOpen,
  keyOf,
  render,
}: {
  readonly id: string;
  readonly title: string;
  readonly items: readonly T[];
  /** 里面是占位：标题不可点 */
  readonly loading?: boolean;
  onOpen?(): void;
  keyOf(item: NoInfer<T>): string;
  render(item: NoInfer<T>): ReactNode;
}) {
  if (!items.length) return null;
  return (
    <div className={styles.section}>
      <HomeRow section={id} title={title} loading={loading} {...(onOpen ? { onOpen } : {})}>
        <Faces label={title} items={items} keyOf={keyOf} render={render} />
      </HomeRow>
    </div>
  );
}

function Faces<T>({
  label,
  items,
  keyOf,
  render,
}: {
  readonly label: string;
  readonly items: readonly T[];
  keyOf(item: T): string;
  render(item: T): ReactNode;
}) {
  const [width, setWidth] = useState(FACE_SIZE * 3 + FACE_GAP * 2);
  const [asked, setPage] = useState(0);
  const measure = useElementWidth<HTMLDivElement>(setWidth);
  const columns = Math.max(1, Math.round((width + FACE_GAP) / (FACE_SIZE + FACE_GAP)));
  const side = Math.floor((width + FACE_GAP) / columns - FACE_GAP);
  const size = columns * FACE_ROWS;
  const total = Math.ceil(items.length / size);
  // 变宽后页数变少，停在最后一页
  const page = Math.min(asked, total - 1);
  const rows = Math.min(FACE_ROWS, Math.ceil(items.length / columns));
  const height = rows * (side + ARTIST_GRID_SHAPE.textHeight) + (rows - 1) * FACE_ROW_GAP;
  const report = useContext(FacesHeightContext)?.report;
  useLayoutEffect(() => {
    report?.(height);
    return () => report?.(null);
  }, [report, height]);
  const publish = useContext(RailPagerContext);
  useLayoutEffect(() => {
    if (!publish) return;
    publish(
      total > 1
        ? {
            start: page === 0,
            end: page === total - 1,
            index: page + 1,
            total,
            page: (direction) => setPage(Math.max(0, Math.min(total - 1, page + direction))),
          }
        : null,
    );
    return () => publish(null);
  }, [publish, page, total]);
  return (
    <div
      ref={measure}
      role="list"
      aria-label={label}
      className={styles.faces}
      style={{
        gridTemplateColumns: `repeat(${columns}, ${side}px)`,
        columnGap: FACE_GAP,
        rowGap: FACE_ROW_GAP,
        ...{ '--tile-size': `${side}px`, '--tile-line': '16px' },
      }}
    >
      {items.slice(page * size, (page + 1) * size).map((item) => (
        <div key={keyOf(item)} role="listitem">
          {render(item)}
        </div>
      ))}
    </div>
  );
}
