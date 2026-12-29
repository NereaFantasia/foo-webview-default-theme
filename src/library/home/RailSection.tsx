import { useMemo, useState, type ReactNode } from 'react';
import { useElementWidth } from '../../kit/useElementWidth.ts';
import { InfoSection } from '../../track/info/InfoParts.tsx';
import { STANDARD_TILE_SIZE } from '../cover-tile/tileGeometry.ts';
import { HomeRail, RailPagerContext, TILE_VARS, type RailPager } from './HomeRail.tsx';
import { peekShape, RAIL_GAP, railLayout, type RailShape } from './homeRail.ts';
import { RowPager } from './RowPager.tsx';
import styles from './RailSection.module.css';

/** 首帧估算用的宽度，挂上后按实际宽度重排 */
const INITIAL_WIDTH = 700;

/** 图块的宽度：放不下时在 `size` 上下浮动 */
export const sectionShape = (
  rowWidth: number,
  count: number,
  size = STANDARD_TILE_SIZE,
): RailShape => peekShape(rowWidth, count, size);

/** 详情页里的一节封面横排，放不下时翻页键在标题行右端；没有条目时整节不出 */
export function RailSection<T>({
  name,
  title,
  items,
  size,
  keyOf,
  render,
}: {
  /** 写进 `data-info-section`，同一页里唯一 */
  readonly name: string;
  readonly title: string;
  readonly items: readonly T[];
  /** 图块的目标边长，CSS 像素；不给时与别处的专辑图块相同 */
  readonly size?: number;
  keyOf(item: NoInfer<T>): string;
  /** `side` 是图块此刻的边长，CSS 像素，按它取图 */
  render(item: NoInfer<T>, side: number): ReactNode;
}) {
  const [pager, setPager] = useState<RailPager | null>(null);
  const [width, setWidth] = useState(INITIAL_WIDTH);
  const row = useElementWidth<HTMLDivElement>(setWidth);
  const shape = useMemo(() => sectionShape(width, items.length, size), [width, items.length, size]);
  if (!items.length) return null;
  const side = railLayout(width, items.length, shape, RAIL_GAP).width;
  return (
    <InfoSection
      title={title}
      name={name}
      action={
        pager && (
          <div className={styles.pager}>
            <RowPager pager={pager} />
          </div>
        )
      }
    >
      <div ref={row} className={styles.row}>
        <RailPagerContext value={setPager}>
          <HomeRail
            id={name}
            label={title}
            rowWidth={width}
            shape={shape}
            items={items}
            keyOf={keyOf}
            render={(item) => <div style={TILE_VARS}>{render(item, side)}</div>}
          />
        </RailPagerContext>
      </div>
    </InfoSection>
  );
}
