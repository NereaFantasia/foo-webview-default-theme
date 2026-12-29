import { mergeClasses, ToggleButton } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { Search16Regular } from '@fluentui/react-icons';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { FacetOption } from '../../kit/FacetPanel.tsx';
import { FindBox } from '../../kit/FindBox.tsx';
import type { KeyChord } from '../../nav/commandRegistry.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import {
  FacetSection,
  HEAD_HEIGHT,
  useFacetToolStyles,
  type FacetSectionControl,
} from './FacetSection.tsx';
import styles from './FacetList.module.css';
import { useFacetPick } from './useFacetPick.ts';

/** 行高与列表末尾的留白，像素；末尾留白让最后一行能滚出底部的渐隐 */
const ROW = 28;
const TAIL = 12;

const KEYS: readonly KeyChord[] = [
  ...['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].map((key) => ({ key })),
  { key: ' ', ctrl: true },
];

export interface FacetListProps {
  readonly id: string;
  readonly label: string;
  readonly options: readonly FacetOption[];
  /** 整个媒体库里的取值个数。这一节最高按它算，换选别的栏、取值变少时版面不跳 */
  readonly capacity: number;
  readonly selected: ReadonlySet<string>;
  readonly control: FacetSectionControl;
  readonly onSelect: (next: ReadonlySet<string>) => void;
}

/** 筛选栏里的一节列表：流派、艺人或专辑。几节平分余下的高度，各自滚动 */
export function FacetList({
  id,
  label,
  options,
  capacity,
  selected,
  control,
  onSelect,
}: FacetListProps) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const tools = useFacetToolStyles();
  const domId = useId();
  const { folded, position } = control;
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [needle, setNeedle] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const lowered = needle?.trim().toLocaleLowerCase() ?? '';
  const shown = lowered
    ? options.filter((option) => option.label.toLocaleLowerCase().includes(lowered))
    : options;
  const order = shown.map((option) => option.value);
  const pick = useFacetPick(order, selected, onSelect);
  const virtual = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW,
    overscan: 6,
    paddingEnd: TAIL,
    getItemKey: (index) => order[index] ?? index,
  });
  const first = order.findIndex((value) => selected.has(value));
  const reveal = useRef(first);
  useLayoutEffect(() => {
    reveal.current = first;
  });
  // 打开筛选栏、展开或挪动这一节之后，已选的那一项要在视口里；挪动会让滚动位置归零
  useLayoutEffect(() => {
    if (!folded && reveal.current > 0) virtual.scrollToIndex(reveal.current, { align: 'center' });
  }, [folded, position, virtual]);

  const at = focus === null ? -1 : order.indexOf(focus);
  const moveTo = (index: number) => {
    const next = Math.max(0, Math.min(order.length - 1, index));
    setFocus(order[next] ?? null);
    virtual.scrollToIndex(next, { align: 'auto' });
  };
  useCommand({
    id: `filter.${id}.list`,
    layer: 'widget',
    keys: KEYS,
    enabled: () => list.current !== null && list.current === document.activeElement,
    run: (input) => {
      if (!input || order.length === 0) return;
      if (input.key === 'ArrowDown') moveTo(at + 1);
      else if (input.key === 'ArrowUp') moveTo(at - 1);
      else if (input.key === 'Home') moveTo(0);
      else if (input.key === 'End') moveTo(order.length - 1);
      else if (focus !== null && at >= 0) pick(focus, { ctrl: input.ctrlKey, shift: false });
    },
  });

  const numbers = new Intl.NumberFormat();
  const searchLabel = t('query.facetSearch', { field: label });
  return (
    <FacetSection
      id={id}
      label={label}
      count={options.length}
      picked={options.filter((option) => selected.has(option.value)).map((one) => one.label)}
      control={control}
      className={styles.root}
      style={{ maxHeight: HEAD_HEIGHT + capacity * ROW + TAIL }}
      onClear={() => onSelect(new Set())}
      tools={
        <Tooltip content={searchLabel} relationship="label">
          <ToggleButton
            size="small"
            appearance="subtle"
            className={mergeClasses(controls.icon, tools.tool)}
            icon={<Search16Regular />}
            checked={needle !== null}
            onClick={() => setNeedle((text) => (text === null ? '' : null))}
            data-facet-search
          />
        </Tooltip>
      }
    >
      {(labelId) => (
        <>
          {needle !== null && (
            <FindBox
              autoFocus
              size="small"
              className={styles.find}
              label={searchLabel}
              value={needle}
              onText={setNeedle}
            />
          )}
          <div ref={scroll} className={styles.scroll}>
            <div
              ref={list}
              role="listbox"
              tabIndex={0}
              aria-labelledby={labelId}
              aria-multiselectable
              aria-activedescendant={at < 0 ? undefined : `${domId}-${at}`}
              className={styles.rows}
              style={{ height: virtual.getTotalSize() }}
            >
              {virtual.getVirtualItems().map((item) => {
                const option = shown[item.index];
                if (!option) return null;
                return (
                  <div
                    key={item.key}
                    id={`${domId}-${item.index}`}
                    role="option"
                    aria-selected={selected.has(option.value)}
                    aria-posinset={item.index + 1}
                    aria-setsize={shown.length}
                    className={styles.row}
                    style={{ transform: `translateY(${item.start}px)` }}
                    data-focused={option.value === focus || undefined}
                    data-empty={option.count === 0 || undefined}
                    onClick={(event) => {
                      setFocus(option.value);
                      pick(option.value, { ctrl: event.ctrlKey, shift: event.shiftKey });
                    }}
                  >
                    <span className={styles.name} data-tip={option.label}>
                      {option.label}
                    </span>
                    <span className={styles.count}>{numbers.format(option.count)}</span>
                  </div>
                );
              })}
            </div>
            {shown.length === 0 && <div className={styles.empty}>{t('query.facetEmpty')}</div>}
          </div>
        </>
      )}
    </FacetSection>
  );
}
