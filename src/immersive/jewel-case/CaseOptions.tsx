import { useAtomValueRawSync } from 'jotai/react';
import type { Ref } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { CaseEntry } from './JewelCase.tsx';
import styles from './CaseOptions.module.css';

/** 选中项前后各列出的条目数，与平面封面绘制的范围一致 */
const NEAR = 3;

export interface CaseOptionsProps {
  readonly entries: readonly CaseEntry[];
  readonly selected: number;
  /** 选项 id 的前缀 */
  readonly baseId: string;
  readonly ref?: Ref<HTMLDivElement>;
}

/**
 * 供读屏软件使用的列表。三维舞台没有可朗读的元素，此处列出选中项附近的盒子，不可见但可以获得焦点。
 * 选中项由 `aria-activedescendant` 指定，更换时读屏软件会朗读其名称。相隔超过一只的条目对读屏软件隐藏
 */
export function CaseOptions({ entries, selected, baseId, ref }: CaseOptionsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const first = Math.max(0, selected - NEAR);
  const shown = entries.slice(first, selected + NEAR + 1);
  return (
    <div
      ref={ref}
      className={styles.options}
      role="listbox"
      tabIndex={0}
      aria-label={t('immersive.coverflow')}
      aria-activedescendant={entries[selected] ? `${baseId}-${selected}` : undefined}
    >
      {shown.map((entry, at) => {
        const index = first + at;
        return (
          <div
            key={entry.key}
            id={`${baseId}-${index}`}
            role="option"
            aria-selected={index === selected}
            aria-hidden={Math.abs(index - selected) > 1 || undefined}
            aria-label={entry.label || undefined}
          />
        );
      })}
    </div>
  );
}
