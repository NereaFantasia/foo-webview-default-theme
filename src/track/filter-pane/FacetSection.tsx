import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ChevronDown12Regular,
  Dismiss12Regular,
  ReOrderDotsVertical16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import styles from './FacetSection.module.css';
import { useSectionFold } from './useSectionFold.ts';

/** 标题行的高，像素，与样式表里的 `.head` 一致 */
export const HEAD_HEIGHT = 32;

/** 标题行右端的键：比内容轻一档 */
export const useFacetToolStyles = makeStyles({
  tool: { color: tokens.colorNeutralForeground3 },
});

/** 一节的折叠与排序，由筛选栏统一管 */
export interface FacetSectionControl {
  /** 排在第几节 */
  readonly position: number;
  readonly folded: boolean;
  readonly dragging: boolean;
  /** 插入线画在这一节的哪一侧 */
  readonly drop: 'before' | 'after' | undefined;
  readonly onFold: () => void;
  readonly onPress: (event: PointerEvent) => void;
  /** 手柄上按 ↑ ↓ */
  readonly onStep: (delta: -1 | 1) => void;
}

export interface FacetSectionProps {
  readonly id: string;
  readonly label: string;
  /** 取值的个数；有选中项时改写选中的名字，选中的行滚出视口后仍看得到 */
  readonly count: number;
  readonly picked: readonly string[];
  readonly control: FacetSectionControl;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** 标题行右端这一节自己的工具 */
  readonly tools?: ReactNode;
  readonly onClear: () => void;
  /** 参数是标题的元素 id，供内容作无障碍名称；折叠之后不调用 */
  readonly children: (labelId: string) => ReactNode;
}

/** 筛选栏的一节：点标题折叠或展开，按住标题或左侧的手柄拖动调整次序 */
export function FacetSection({
  id,
  label,
  count,
  picked,
  control,
  className,
  style,
  tools,
  onClear,
  children,
}: FacetSectionProps) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const tool = useFacetToolStyles();
  const labelId = useId();
  const { folded } = control;
  const root = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const present = useSectionFold(!folded, root, body, HEAD_HEIGHT);
  const names = picked.join(t('songs.quoteSeparator'));
  return (
    <section
      ref={root}
      className={className ? `${styles.root} ${className}` : styles.root}
      style={present ? style : undefined}
      aria-labelledby={labelId}
      data-facet-column={id}
      data-folded={!present || undefined}
      data-dragging={control.dragging || undefined}
      data-drop={control.drop}
    >
      <div
        className={styles.head}
        onPointerDown={(event) => {
          const { target } = event;
          if (target instanceof Element && target.closest('[data-facet-handle], [data-facet-fold]'))
            control.onPress(event);
        }}
      >
        <Tooltip content={t('query.facetMove', { field: label })} relationship="label">
          <button
            type="button"
            className={styles.handle}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              event.preventDefault();
              control.onStep(event.key === 'ArrowUp' ? -1 : 1);
            }}
            data-press="off"
            data-facet-handle
          >
            <ReOrderDotsVertical16Regular />
          </button>
        </Tooltip>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={!folded}
          onClick={control.onFold}
          data-facet-fold
        >
          <span id={labelId} className={styles.label}>
            {label}
          </span>
          {names ? (
            <span className={styles.picked} data-tip={names}>
              {names}
            </span>
          ) : (
            <span className={styles.count}>{new Intl.NumberFormat().format(count)}</span>
          )}
          <ChevronDown12Regular className={styles.chevron} />
        </button>
        {picked.length > 0 && (
          <Tooltip content={t('query.facetClear', { field: label })} relationship="label">
            <Button
              size="small"
              appearance="subtle"
              className={mergeClasses(controls.icon, tool.tool)}
              icon={<Dismiss12Regular />}
              onClick={onClear}
              data-facet-clear
            />
          </Tooltip>
        )}
        {tools && (
          <span className={styles.tools} data-off={folded || undefined}>
            {tools}
          </span>
        )}
      </div>
      {present && (
        <div className={styles.clip} inert={folded}>
          <div ref={body} className={styles.body}>
            {children(labelId)}
          </div>
        </div>
      )}
    </section>
  );
}
