import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useCommand } from '../../nav/useCommand.ts';
import { LocateKey } from '../../table/LocateKey.tsx';
import { useScrollFrame } from '../../table/useScrollFrame.ts';
import { useStickyViewport } from '../../table/useStickyViewport.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { CoverGridShape } from '../cover-tile/CoverGrid.tsx';
import { gridRowHeight, layoutRow } from '../cover-tile/tileGeometry.ts';
import { searchOptionId } from './searchSuggestions.ts';
import styles from './SearchResultList.module.css';
import {
  activate as activateSelection,
  emptySelection,
  menuSelection,
  pruneSelection,
  selectAll,
  type Modifiers,
} from '../../kit/keyedSelection.ts';

/** 列表交给每一项的状态与回调；项自己决定画成行还是图块 */
export interface SearchListItemProps<T> {
  readonly id: string;
  readonly selected: boolean;
  readonly focused: boolean;
  readonly position: number;
  readonly total: number;
  onActivate(item: T, play: boolean): void;
  onSelect(item: T, modifiers: Modifiers): void;
  onMenu(item: T, at: TablePoint): void;
  /** 从这一项起拖：答要拖的各项，按列表次序。它在选中的几项里时是整批，否则先只选中它 */
  lift(item: T): readonly T[];
}

export interface SearchResultListProps<T> {
  readonly items: readonly T[];
  keyOf(item: T): string;
  /**
   * 排成行时给行高，像素；排成图块时给图块的几何，列数、列距与行高按封面墙的算法（`layoutRow`）出，
   * 图块铺满整行，图块的边长与字行高经 `--tile-size`、`--tile-line` 交给图块
   */
  readonly cell:
    | {
        readonly width: null;
        readonly height: number;
        readonly stretch: boolean;
        /** 每行并排几项，缺省一项；几项之间隔一条细线，次序仍是先横后竖 */
        readonly columns?: number;
      }
    | { readonly shape: CoverGridShape };
  /** 回车时是起播还是打开 */
  playsOnEnter(item: T): boolean;
  renderItem(item: T, props: SearchListItemProps<T>): ReactNode;
  readonly scroller: HTMLElement | null;
  readonly label: string;
  /** 写进 `data-search-view`：列表、图块或在线结果的哪一类 */
  readonly view: string;
  readonly active: string | null;
  onActive(key: string | null): void;
  onActivate(item: T, play: boolean): void;
  onMenu(item: T, at: TablePoint, selection: readonly T[]): void;
  onAll(): Promise<readonly T[] | null>;
  /**
   * 列头：行跟着页面滚时吸在滚动元素的顶上，行的可见区从它下面开始，行不会从它底下透出来，所以它不用铺底
   */
  readonly header?: ReactNode;
  /** 放在某一项上方的标题，键是那一项的键，与行一样高；只用于每行一项的列表 */
  readonly headings?: ReadonlyMap<string, ReactNode> | undefined;
  /** 选中的项变了：按列表次序交出此刻选着的那些（收藏页据此换命令栏）；不给就不报 */
  onSelected?(items: readonly T[]): void;
  /** 用户用单击、方向键或右键落到了这一项；定位、起拖与起播不报 */
  onLand?(item: T): void;
  /** 这一项出现时滚到视口中央，只滚一次，如进来时要定位的曲目；不改焦点与选中 */
  readonly reveal?: string | null;
  /**
   * 给了就出定位键（见 `table/LocateKey.tsx`），只用于每行一项的列表。`playing` 是正在播放的那一首的键，
   * 停止时为空串；`playingKeyOf` 取一项的同一套键，要是固定的函数
   */
  readonly locate?: { readonly playing: string; playingKeyOf(item: T): string };
}

interface ListItemProps<T> extends SearchListItemProps<T> {
  readonly hit: T;
  renderItem(hit: T, props: SearchListItemProps<T>): ReactNode;
}

function ListItem<T>({ hit, renderItem, ...props }: ListItemProps<T>) {
  return renderItem(hit, props);
}

/** 列表随滚动重渲染时，传参没变的项不重画；页面重渲染会换掉 `renderItem`，各项照常重画 */
const MemoListItem = memo(ListItem) as typeof ListItem;

export function SearchResultList<T>({
  items: hits,
  keyOf,
  cell,
  playsOnEnter,
  renderItem,
  scroller,
  label,
  view,
  active,
  onActive,
  onActivate,
  onMenu,
  onAll,
  header,
  headings,
  onSelected,
  onLand,
  reveal = null,
  locate,
}: SearchResultListProps<T>) {
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const order = useMemo(() => hits.map(keyOf), [hits, keyOf]);
  const [stored, setSelection] = useState(() => emptySelection<string>());
  const selection = pruneSelection(stored, order);
  if (selection !== stored) setSelection(selection);
  // 选中的项变了才报；用最新的列表与回调，不因它们换了身份重报
  const reported = useRef({ hits, keyOf, onSelected });
  useEffect(() => {
    reported.current = { hits, keyOf, onSelected };
  });
  useEffect(() => {
    const { hits: current, keyOf: key, onSelected: report } = reported.current;
    report?.(current.filter((hit) => selection.selected.has(key(hit))));
  }, [selection.selected]);
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const { scroller: scrolling, frame } = useScrollFrame(scroller, body, root);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !scroller) return;
    const measure = () =>
      setSize((last) => {
        const next = { width: element.clientWidth, height: scroller.clientHeight };
        return last.width === next.width && last.height === next.height ? last : next;
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);
  const id = useId();
  const index = hits.findIndex((hit) => keyOf(hit) === active);
  const shape = 'shape' in cell ? cell.shape : null;
  const grid = shape && layoutRow(size.width, shape.size, shape);
  const columns = grid ? grid.perRow : 'columns' in cell ? (cell.columns ?? 1) : 1;
  const rowHeight =
    'shape' in cell ? gridRowHeight(grid?.tileSize ?? cell.shape.size, cell.shape) : cell.height;
  const tileVars: (CSSProperties & Record<`--${string}`, string>) | undefined =
    shape && grid
      ? { '--tile-size': `${grid.tileSize}px`, '--tile-line': `${shape.lineHeight}px` }
      : undefined;
  const virtual = useVirtualizer({
    count: Math.ceil(hits.length / columns),
    getScrollElement: () => scroller,
    estimateSize: (at) => {
      const hit = headings?.size ? hits[at] : undefined;
      return hit && headings?.has(keyOf(hit)) ? rowHeight * 2 : rowHeight;
    },
    // 虚拟滚动挂上时会把滚动区滚到这个位置，缺省是 0：列表嵌在已经滚动的页面里时会把整页拉回顶上
    initialOffset: () => scroller?.scrollTop ?? 0,
    getItemKey: (at) => {
      const hit = hits[at * columns];
      return hit ? keyOf(hit) : at;
    },
    scrollMargin: frame.margin,
    scrollPaddingStart: frame.stickyTop,
    scrollPaddingEnd: frame.bottomInset,
    overscan: 5,
    rangeExtractor: (range) =>
      [
        ...new Set([
          ...defaultRangeExtractor(range),
          ...(index >= 0 ? [Math.floor(index / columns)] : []),
        ]),
      ].sort((a, b) => a - b),
  });
  const previous = useRef({ columns, rowHeight });
  useLayoutEffect(() => {
    const before = previous.current;
    if (before.columns === columns && before.rowHeight === rowHeight) return;
    previous.current = { columns, rowHeight };
    const row = Math.floor(
      Math.max(0, (scroller?.scrollTop ?? 0) - frame.margin) / before.rowHeight,
    );
    const first = row * before.columns;
    virtual.measure();
    // 列表的开头还露着：没有要保持的行，也不把上面的内容滚走
    if (row === 0) return;
    if (before.columns === columns) {
      // 只有行高变了：视口顶上那一行露出多少保持不变
      if (scroller) scroller.scrollTop += row * (rowHeight - before.rowHeight);
      return;
    }
    if (hits.length)
      virtual.scrollToIndex(Math.floor(Math.min(first, hits.length - 1) / columns), {
        align: 'start',
      });
  }, [columns, rowHeight, virtual, scroller, frame.margin, hits.length]);
  const revealed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!reveal || revealed.current === reveal || size.height === 0) return;
    const at = hits.findIndex((hit) => keyOf(hit) === reveal);
    if (at < 0) return;
    revealed.current = reveal;
    virtual.scrollToIndex(Math.floor(at / columns), { align: 'center' });
  }, [reveal, hits, keyOf, columns, virtual, size.height]);
  useStickyViewport(scrolling, viewport, strip, {
    ...frame,
    total: virtual.getTotalSize(),
    height: Math.max(0, size.height - frame.stickyTop),
  });
  const activate = useCallback(
    (hit: T, play: boolean) => {
      request.current++;
      onActive(keyOf(hit));
      root.current?.focus({ preventScroll: true });
      onActivate(hit, play);
    },
    [onActive, onActivate, keyOf],
  );
  const select = useCallback(
    (hit: T, modifiers: Modifiers) => {
      request.current++;
      const key = keyOf(hit);
      setSelection(activateSelection(selection, order, key, modifiers));
      onActive(key);
      onLand?.(hit);
      root.current?.focus({ preventScroll: true });
    },
    [selection, order, onActive, onLand, keyOf],
  );
  /** 右键与起拖作用于哪几项：点在选中的几项里是整批，否则先只选中点的那一项 */
  const aim = useCallback(
    (hit: T) => {
      request.current++;
      const key = keyOf(hit);
      const picked = menuSelection(selection, order, key);
      const wanted = new Set(picked.targets);
      setSelection(picked.selection);
      onActive(key);
      root.current?.focus({ preventScroll: true });
      return hits.filter((item) => wanted.has(keyOf(item)));
    },
    [selection, order, hits, onActive, keyOf],
  );
  const menu = useCallback(
    (hit: T, at: TablePoint) => {
      onLand?.(hit);
      onMenu(hit, at, aim(hit));
    },
    [aim, onLand, onMenu],
  );
  // 定位键落到这一项：焦点移到它并滚到视口中央，选中不变
  const locateAt = useCallback(
    (at: number) => {
      const hit = hits[at];
      if (!hit) return false;
      onActive(keyOf(hit));
      virtual.scrollToIndex(at, { align: 'center' });
      return true;
    },
    [hits, keyOf, onActive, virtual],
  );
  const enabled = () =>
    document.activeElement === root.current && !root.current?.closest('[inert]');
  const go = (at: number, shift = false) => {
    const next = Math.max(0, Math.min(hits.length - 1, at));
    const hit = hits[next];
    if (hit) {
      select(hit, { ctrl: false, shift });
      virtual.scrollToIndex(Math.floor(next / columns), { align: 'auto' });
    }
  };
  useCommand({
    id: `${id}.all`,
    layer: 'widget',
    keys: [{ key: 'a', ctrl: true }],
    enabled,
    run: () => {
      const mine = ++request.current;
      void onAll().then((all) => {
        if (!all || mine !== request.current) return;
        const keys = all.map(keyOf);
        setSelection(selectAll(keys));
        if (index < 0) onActive(keys[0] ?? null);
      });
    },
  });
  useCommand({
    id: `${id}.extendDown`,
    layer: 'widget',
    keys: [{ key: 'ArrowDown', shift: true }],
    enabled,
    run: () => go(index < 0 ? 0 : index + columns, true),
  });
  useCommand({
    id: `${id}.extendUp`,
    layer: 'widget',
    keys: [{ key: 'ArrowUp', shift: true }],
    enabled,
    run: () => go(index < 0 ? hits.length - 1 : index - columns, true),
  });
  useCommand({
    id: `${id}.extendLeft`,
    layer: 'widget',
    keys: [{ key: 'ArrowLeft', shift: true }],
    enabled,
    run: () => go(index - 1, true),
  });
  useCommand({
    id: `${id}.extendRight`,
    layer: 'widget',
    keys: [{ key: 'ArrowRight', shift: true }],
    enabled,
    run: () => go(index + 1, true),
  });
  useCommand({
    id: `${id}.extendHome`,
    layer: 'widget',
    keys: [{ key: 'Home', shift: true }],
    enabled,
    run: () => go(0, true),
  });
  useCommand({
    id: `${id}.extendEnd`,
    layer: 'widget',
    keys: [{ key: 'End', shift: true }],
    enabled,
    run: () => go(hits.length - 1, true),
  });
  useCommand({
    id: `${id}.extendPageDown`,
    layer: 'widget',
    keys: [{ key: 'PageDown', shift: true }],
    enabled,
    run: () => go(index + Math.max(1, Math.floor(size.height / rowHeight)) * columns, true),
  });
  useCommand({
    id: `${id}.extendPageUp`,
    layer: 'widget',
    keys: [{ key: 'PageUp', shift: true }],
    enabled,
    run: () => go(index - Math.max(1, Math.floor(size.height / rowHeight)) * columns, true),
  });
  useCommand({
    id: `${id}.down`,
    layer: 'widget',
    keys: [{ key: 'ArrowDown' }],
    enabled,
    run: () => go(index < 0 ? 0 : index + columns),
  });
  useCommand({
    id: `${id}.up`,
    layer: 'widget',
    keys: [{ key: 'ArrowUp' }],
    enabled,
    run: () => go(index < 0 ? hits.length - 1 : index - columns),
  });
  useCommand({
    id: `${id}.left`,
    layer: 'widget',
    keys: [{ key: 'ArrowLeft' }],
    enabled,
    run: () => go(index - 1),
  });
  useCommand({
    id: `${id}.right`,
    layer: 'widget',
    keys: [{ key: 'ArrowRight' }],
    enabled,
    run: () => go(index + 1),
  });
  useCommand({
    id: `${id}.pageDown`,
    layer: 'widget',
    keys: [{ key: 'PageDown' }],
    enabled,
    run: () => go(index + Math.max(1, Math.floor(size.height / rowHeight)) * columns),
  });
  useCommand({
    id: `${id}.pageUp`,
    layer: 'widget',
    keys: [{ key: 'PageUp' }],
    enabled,
    run: () => go(index - Math.max(1, Math.floor(size.height / rowHeight)) * columns),
  });
  useCommand({
    id: `${id}.menu`,
    layer: 'widget',
    keys: [{ key: 'ContextMenu' }, { key: 'F10', shift: true }],
    enabled,
    run: () => {
      const hit = hits[index];
      const node = document.getElementById(`${id}-${searchOptionId(active ?? '')}`);
      if (!hit || !node) return;
      const rect = node.getBoundingClientRect();
      menu(hit, {
        x: rect.left + 16,
        y: Math.max(rect.top, scroller?.getBoundingClientRect().top ?? 0) + 24,
      });
    },
  });
  useCommand({
    id: `${id}.home`,
    layer: 'widget',
    keys: [{ key: 'Home' }],
    enabled,
    run: () => go(0),
  });
  useCommand({
    id: `${id}.end`,
    layer: 'widget',
    keys: [{ key: 'End' }],
    enabled,
    run: () => go(hits.length - 1),
  });
  useCommand({
    id: `${id}.enter`,
    layer: 'widget',
    keys: [{ key: 'Enter' }],
    enabled,
    run: () => {
      const hit = hits[index];
      if (hit) activate(hit, playsOnEnter(hit));
    },
  });
  return (
    <div
      ref={root}
      role="listbox"
      aria-multiselectable
      aria-label={label}
      tabIndex={0}
      className={styles.root}
      aria-activedescendant={index >= 0 && active ? `${id}-${searchOptionId(active)}` : undefined}
      data-search-list
      data-search-view={view}
      style={tileVars}
    >
      {header && <div className={styles.head}>{header}</div>}
      <div ref={body} style={{ height: virtual.getTotalSize() }}>
        <div ref={viewport} className={styles.viewport} style={{ top: frame.header }}>
          <div ref={strip} className={styles.strip}>
            {virtual.getVirtualItems().map((item) => (
              <div
                key={item.key}
                className={styles.item}
                style={{
                  top: item.start - frame.margin,
                  height: item.size,
                  gridAutoRows: rowHeight,
                  ...(grid
                    ? {
                        gridTemplateColumns: `repeat(${columns}, ${grid.tileSize}px)`,
                        columnGap: grid.spacing,
                        justifyContent: 'center',
                      }
                    : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }),
                }}
                data-columns={(!grid && columns > 1) || undefined}
                data-last={item.index === virtual.options.count - 1 || undefined}
              >
                {hits.slice(item.index * columns, (item.index + 1) * columns).map((hit, offset) => {
                  const key = keyOf(hit);
                  return (
                    <Fragment key={key}>
                      {headings?.get(key)}
                      <MemoListItem
                        hit={hit}
                        renderItem={renderItem}
                        id={`${id}-${searchOptionId(key)}`}
                        selected={selection.selected.has(key)}
                        focused={key === active}
                        position={item.index * columns + offset + 1}
                        total={hits.length}
                        onActivate={activate}
                        onSelect={select}
                        onMenu={menu}
                        lift={aim}
                      />
                    </Fragment>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      {locate && !shape && (
        <LocateKey
          locate="items"
          items={hits}
          keyOf={locate.playingKeyOf}
          playingKey={locate.playing}
          visible={virtual.getVirtualItems()}
          scroller={scrolling}
          frame={frame}
          typeSearch={undefined}
          dragging={false}
          root={root}
          reveal={locateAt}
          pageScroll
        />
      )}
    </div>
  );
}
