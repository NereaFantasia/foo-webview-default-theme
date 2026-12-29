import { useMemo, useState } from 'react';
import { useElementWidth } from '../../../kit/useElementWidth.ts';
import { SearchResultList, type SearchResultListProps } from '../SearchResultList.tsx';
import { byColumns, TRACK_ROWS, trackColumns } from './columnOrder.ts';
import styles from './TrackColumns.module.css';

/** 行高，像素；与最佳匹配的卡片对齐：四行正好是卡片的高度 */
const ROW_HEIGHT = 52;
/** 首帧估算用的宽度，挂上后按实际宽度重排 */
const INITIAL_WIDTH = 700;

/** 概览里的曲目：每列四首，随宽度排成一到四列，竖着读。其余的从节标题进分类页看 */
export function TrackColumns<T>({
  items,
  ...list
}: Omit<SearchResultListProps<T>, 'cell' | 'playsOnEnter' | 'onAll'>) {
  const [width, setWidth] = useState(INITIAL_WIDTH);
  const measure = useElementWidth<HTMLDivElement>(setWidth);
  const columns = trackColumns(width, items.length);
  const shown = useMemo(
    () => byColumns(items.slice(0, columns * TRACK_ROWS), columns),
    [items, columns],
  );
  return (
    <div ref={measure} className={styles.root}>
      <SearchResultList
        {...list}
        items={shown}
        cell={{ width: null, height: ROW_HEIGHT, stretch: true, columns }}
        playsOnEnter={() => true}
        onAll={async () => shown}
      />
    </div>
  );
}
