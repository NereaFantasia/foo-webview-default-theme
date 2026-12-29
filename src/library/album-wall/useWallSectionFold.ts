import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { useVirtualFold, type FoldSpan } from '../../motion/useVirtualFold.ts';
import { REFLOW_KEY_ATTR, tileReflowKey } from '../cover-tile/tileReflow.ts';
import { flowItemSize } from './albumDropdown.ts';
import { tileKeyOf, type GridItem } from './albumGridLayout.ts';
import { headerReflowKey } from './wallReflow.ts';

/** 副本按这些属性画封面（加载完的图）与选中、正在播放的样子 */
const KEEP = new Set([
  'data-loaded',
  'data-instant',
  'data-selected',
  'data-playing',
  'data-expanded',
]);

interface WallSectionFoldOptions {
  /** 节头与图块的定位层 */
  readonly root: RefObject<HTMLElement | null>;
  readonly scroller: RefObject<HTMLElement | null>;
  readonly items: readonly GridItem[];
  readonly rowHeight: number;
  readonly headerHeight: number;
  /** 有下拉开着时为假：下拉自带开合与下方联动，两套位移不叠加，节的开合直接到位 */
  readonly enabled: boolean;
  /** 真正改折叠状态的那一步 */
  readonly onToggle: (sectionKey: string | null) => void;
}

function tileKeysOf(item: GridItem): string[] {
  return item.kind === 'row'
    ? item.albums.map((album) => tileReflowKey(tileKeyOf(item, album)))
    : [];
}

/**
 * 封面墙的节开合：节里的图块从节头下面滑出、滑回，下面的节同步让位、补位（`useVirtualFold`）。
 * 只播点节头的那一次；全部展开、全部收起与数据刷新直接到位。返回给节头的开合回调引用不变
 */
export function useWallSectionFold(options: WallSectionFoldOptions) {
  const { items, rowHeight, headerHeight, enabled, onToggle } = options;
  const indexOf = (key: string) =>
    items.findIndex((item) => item.kind === 'header' && headerReflowKey(item.section.key) === key);
  const spanOf = (key: string): FoldSpan => {
    const at = indexOf(key);
    const body = new Set<string>();
    const below = new Set<string>();
    let height = 0;
    let end = at + 1;
    for (; at >= 0 && end < items.length; end++) {
      const item = items[end];
      if (!item || item.kind === 'header') break;
      for (const tile of tileKeysOf(item)) body.add(tile);
      height += flowItemSize(item, rowHeight, headerHeight);
    }
    for (const item of items.slice(end)) {
      if (item.kind === 'header') below.add(headerReflowKey(item.section.key));
      for (const tile of tileKeysOf(item)) below.add(tile);
    }
    return { body, below, height };
  };
  const fold = useVirtualFold({
    root: options.root,
    scroller: options.scroller,
    enabled,
    keyAttribute: REFLOW_KEY_ATTR,
    markAttribute: 'data-wall-fold-ghost',
    keep: KEEP,
    floor: (root) => root,
    version: items,
    stateOf(key) {
      const item = items[indexOf(key)];
      if (item?.kind !== 'header') return null;
      return item.collapsed ? 'closed' : 'open';
    },
    spanOf,
  });
  useLayoutEffect(() => fold.commit());
  const playing = useRef(enabled);
  useLayoutEffect(() => {
    playing.current = enabled;
  }, [enabled]);
  return useCallback(
    (sectionKey: string | null) => {
      if (!playing.current) {
        fold.stop();
        onToggle(sectionKey);
        return;
      }
      fold.run(headerReflowKey(sectionKey), () => onToggle(sectionKey));
    },
    [fold, onToggle],
  );
}
