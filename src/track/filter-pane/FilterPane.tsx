import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { FacetOption } from '../../kit/FacetPanel.tsx';
import { isOwnSlot, moveOrder, stepSlot } from '../../kit/listReorder.ts';
import { useListReorder } from '../../kit/useListReorder.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { DecadeBars } from './DecadeBars.tsx';
import { FacetList } from './FacetList.tsx';
import type { FacetSectionControl } from './FacetSection.tsx';
import styles from './FilterPane.module.css';

interface SectionBase {
  readonly label: string;
  /** 满足其余条件的取值，见 `linkedCounts` */
  readonly options: readonly FacetOption[];
  readonly selected: ReadonlySet<string>;
}

/** 一节的内容：列表，或一个年代一根柱子 */
export type FilterPaneSection =
  | (SectionBase & {
      readonly kind: 'list';
      /** 媒体库里的取值个数，这一节的最高高度按它算 */
      readonly capacity: number;
    })
  | (SectionBase & {
      readonly kind: 'decades';
      /** 媒体库里的全部年代与条数，新的在前 */
      readonly all: readonly FacetOption[];
      /** 条数写成「54 首」「12 张」 */
      readonly countText: (count: number) => string;
    });

export interface FilterPaneProps<T extends string> {
  /** 从上到下的次序，也是联动收窄的次序 */
  readonly order: readonly T[];
  readonly sections: Readonly<Record<T, FilterPaneSection>>;
  readonly folded: ReadonlySet<T>;
  readonly onOrder: (order: readonly T[]) => void;
  readonly onFold: (facet: T) => void;
  readonly onSelect: (facet: T, names: ReadonlySet<string>) => void;
  /** 栏顶的一行，不随内容滚动 */
  readonly head?: ReactNode;
  /** 各节上面与下面的内容，如评分与自定义条件 */
  readonly before?: ReactNode;
  readonly after?: ReactNode;
  /** 栏底的一行，不随内容滚动 */
  readonly footer?: ReactNode;
}

/** 竖放在列表左侧的筛选栏：几节分面从上到下排，可以折叠、拖动换次序。取值与联动由调用方计算 */
export function FilterPane<T extends string>({
  order,
  sections: data,
  folded,
  onOrder,
  onFold,
  onSelect,
  head,
  before,
  after,
  footer,
}: FilterPaneProps<T>) {
  const t = useAtomValueRawSync(translateAtom);
  const sections = useRef<HTMLDivElement>(null);
  // 挪动后那一节在 DOM 里换了位置，焦点会丢；记下要回到哪一节的手柄
  const refocus = useRef<T | null>(null);
  useLayoutEffect(() => {
    const facet = refocus.current;
    refocus.current = null;
    if (facet)
      sections.current
        ?.querySelector<HTMLElement>(`[data-facet-column="${facet}"] [data-facet-handle]`)
        ?.focus();
  }, [order]);
  const move = (from: number, slot: number) => {
    const next = moveOrder(order.length, from, slot)?.flatMap((at) => order[at] ?? []);
    if (next) onOrder(next);
  };
  const reorder = useListReorder({
    scroller: sections,
    row: '[data-facet-column]',
    enabled: true,
    signature: order.join(),
    drop: (key, slot) =>
      move(
        order.findIndex((facet) => facet === key),
        slot,
      ),
  });
  const { drag } = reorder;
  useCommand({
    id: 'filter.pane.cancelDrag',
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    enabled: () => drag !== null,
    run: reorder.cancel,
  });
  /** 插入位 k 画在第 k 节上沿，末尾画在最后一节下沿；落在原位不画 */
  const dropOf = (at: number): FacetSectionControl['drop'] => {
    if (
      !drag ||
      isOwnSlot(
        order.findIndex((facet) => facet === drag.key),
        drag.slot,
      )
    )
      return undefined;
    if (drag.slot === at) return 'before';
    return drag.slot === order.length && at === order.length - 1 ? 'after' : undefined;
  };
  const controlOf = (facet: T, at: number): FacetSectionControl => ({
    position: at,
    folded: folded.has(facet),
    dragging: drag?.key === facet,
    drop: dropOf(at),
    onFold: () => onFold(facet),
    onPress: (event) => reorder.press(event, facet),
    onStep: (delta) => {
      const slot = stepSlot(at, delta, order.length);
      if (slot === null) return;
      refocus.current = facet;
      move(at, slot);
    },
  });
  return (
    <aside className={styles.root} aria-label={t('query.filterPanel')} data-filter-pane>
      {head}
      <div ref={sections} className={styles.sections}>
        {before}
        {order.map((facet, at) => {
          const section = data[facet];
          const shared = {
            id: facet,
            label: section.label,
            options: section.options,
            selected: section.selected,
            control: controlOf(facet, at),
            onSelect: (names: ReadonlySet<string>) => onSelect(facet, names),
          };
          return section.kind === 'decades' ? (
            <DecadeBars key={facet} {...shared} all={section.all} countText={section.countText} />
          ) : (
            <FacetList key={facet} {...shared} capacity={section.capacity} />
          );
        })}
        {after}
      </div>
      {footer && <div className={styles.footer}>{footer}</div>}
    </aside>
  );
}
