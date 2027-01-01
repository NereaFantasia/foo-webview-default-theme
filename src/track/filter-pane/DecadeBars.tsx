import { mergeClasses, useArrowNavigationGroup } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import type { FacetOption } from '../../kit/FacetPanel.tsx';
import { UNKNOWN_DECADE } from '../trackFacets.ts';
import { FacetSection, type FacetSectionControl } from './FacetSection.tsx';
import styles from './DecadeBars.module.css';
import { useFacetPick } from './useFacetPick.ts';

/** 刻度最多写这么多个，再多就隔几根写一个 */
const TICKS = 10;

export interface DecadeBarsProps {
  readonly id: string;
  readonly label: string;
  /** 媒体库里的全部年代与条数，新的在前 */
  readonly all: readonly FacetOption[];
  /** 满足其余条件的条数 */
  readonly options: readonly FacetOption[];
  readonly countText: (count: number) => string;
  readonly selected: ReadonlySet<string>;
  readonly control: FacetSectionControl;
  readonly onSelect: (next: ReadonlySet<string>) => void;
}

/**
 * 年代一节：一个年代一根柱子，从旧到新，「未知」在最后。暗柱是整个媒体库，亮柱是满足其余条件的条数
 * 两者用同一把刻度并取平方根，筛出的几条在上万条的年代里仍看得见，准确的条数写在提示里
 */
export function DecadeBars({
  id,
  label,
  all,
  options,
  countText,
  selected,
  control,
  onSelect,
}: DecadeBarsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const arrows = useArrowNavigationGroup({ axis: 'horizontal', memorizeCurrent: true });
  const known = all.filter((option) => option.value !== UNKNOWN_DECADE).reverse();
  const bars = [...known, ...all.filter((option) => option.value === UNKNOWN_DECADE)];
  const matched = new Map(options.map((option) => [option.value, option.count]));
  const pick = useFacetPick(
    bars.map((bar) => bar.value),
    selected,
    onSelect,
  );
  const top = Math.max(1, ...bars.map((bar) => bar.count));
  const height = (count: number) => `${Math.sqrt(count / top) * 100}%`;
  const step = Math.ceil(bars.length / TICKS);
  return (
    <FacetSection
      id={id}
      label={label}
      count={all.length}
      picked={bars.flatMap((bar) => (selected.has(bar.value) ? bar.label : []))}
      control={control}
      className={styles.root}
      onClear={() => onSelect(new Set())}
    >
      {(labelId) => (
        <div
          {...arrows}
          role="group"
          aria-labelledby={labelId}
          className={styles.bars}
          data-picked={selected.size > 0 || undefined}
        >
          {bars.map((bar, index) => {
            const count = matched.get(bar.value) ?? 0;
            return (
              <Tooltip
                key={bar.value}
                content={t('common.labeled', { label: bar.label, text: countText(count) })}
                relationship="label"
              >
                <button
                  type="button"
                  className={styles.bar}
                  aria-pressed={selected.has(bar.value)}
                  onClick={(event) =>
                    pick(bar.value, { ctrl: event.ctrlKey, shift: event.shiftKey })
                  }
                  data-decade={bar.value}
                >
                  <span className={styles.track}>
                    <span className={styles.fill} style={{ height: height(bar.count) }} />
                    <span
                      className={mergeClasses(styles.fill, styles.matched)}
                      style={{ height: height(count) }}
                    />
                  </span>
                  <span className={styles.tick}>
                    {index % step > 0
                      ? ''
                      : bar.value === UNKNOWN_DECADE
                        ? bar.label
                        : bar.value.slice(2, 4)}
                  </span>
                </button>
              </Tooltip>
            );
          })}
        </div>
      )}
    </FacetSection>
  );
}
