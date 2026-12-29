import { Button, mergeClasses } from '@fluentui/react-components';
import { ChevronLeft16Regular, ChevronRight16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo, useState, type ReactNode } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import { useElementWidth } from '../../../kit/useElementWidth.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { HomeRail, RailPagerContext, TILE_VARS, type RailPager } from '../../home/HomeRail.tsx';
import { peekShape } from '../../home/homeRail.ts';
import styles from './CardRail.module.css';

/** 图块的宽度，在它上下浮动，露出后面一张的一半 */
const TILE_WIDTH = 108;
/** 首帧估算用的行宽，挂上后按实际宽度重排 */
const ROW_WIDTH = 286;
/** 横排最多放的张数，更多的在艺人页看 */
export const CARD_RAIL_LIMIT = 24;

/** 右侧卡里的一横排专辑。翻页状态经 `onPager` 交给所在的一节，由标题行的 `CardPager` 画键 */
export function CardRail<T>({
  id,
  label,
  items,
  keyOf,
  render,
  onPager,
}: {
  readonly id: string;
  readonly label: string;
  readonly items: readonly T[];
  keyOf(item: NoInfer<T>): string;
  render(item: T): ReactNode;
  onPager(pager: RailPager | null): void;
}) {
  const [width, setWidth] = useState(ROW_WIDTH);
  const row = useElementWidth<HTMLDivElement>(setWidth);
  const shown = useMemo(() => items.slice(0, CARD_RAIL_LIMIT), [items]);
  const shape = useMemo(() => peekShape(width, shown.length, TILE_WIDTH), [width, shown.length]);
  return (
    <div ref={row} className={styles.rail}>
      <RailPagerContext value={onPager}>
        <HomeRail
          id={id}
          label={label}
          rowWidth={width}
          shape={shape}
          items={shown}
          keyOf={keyOf}
          render={(item) => <div style={TILE_VARS}>{render(item)}</div>}
        />
      </RailPagerContext>
    </div>
  );
}

/** 标题行右端的翻页键。首页那种带底的一组在窄卡里太重，这里用与「更多」键同样大小的普通图标键 */
export function CardPager({ pager }: { readonly pager: RailPager }) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const key = mergeClasses(styles.page, controls.icon);
  return (
    <div className={styles.pager}>
      <Tooltip content={t('home.previousPage')} relationship="label">
        <Button
          appearance="subtle"
          className={key}
          icon={<ChevronLeft16Regular />}
          disabledFocusable={pager.start}
          onClick={() => pager.page(-1)}
        />
      </Tooltip>
      <Tooltip content={t('home.nextPage')} relationship="label">
        <Button
          appearance="subtle"
          className={key}
          icon={<ChevronRight16Regular />}
          disabledFocusable={pager.end}
          onClick={() => pager.page(1)}
        />
      </Tooltip>
    </div>
  );
}
