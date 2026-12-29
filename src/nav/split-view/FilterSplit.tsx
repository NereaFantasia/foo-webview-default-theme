import { Button, useRestoreFocusTarget } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { translateAtom } from '../../i18n/locale.ts';
import { historyAtom } from '../navHistory.ts';
import { PageEntryContext } from '../usePageSnapshot.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import styles from './FilterSplit.module.css';
import { LibraryDrawer, LibraryDrawerToolsContext } from './LibraryDrawer.tsx';
import { LibrarySplitHandle } from './LibrarySplitHandle.tsx';
import { useLibrarySplit } from './useLibrarySplit.ts';
import { usePaneMotion } from './usePaneMotion.ts';

/** 筛选栏的缺省宽度，像素 */
const PANE_WIDTH = 264;

export interface FilterSplitState {
  /** 量页面的宽度，放在页面根上 */
  readonly measure: RefCallback<HTMLElement>;
  /** 筛选键此刻是不是按下：宽窗里是栏，窄时是抽屉 */
  readonly open: boolean;
  /** 栏在列表左侧展开着；抽屉不算，它盖在页面上 */
  readonly beside: boolean;
  /** 挂在筛选键上，抽屉关闭后焦点回到它 */
  readonly trigger: ReturnType<typeof useRestoreFocusTarget>;
  readonly setOpen: (open: boolean) => void;
  /** 交给 `FilterSplit` 用 */
  readonly parts: {
    readonly split: ReturnType<typeof useLibrarySplit>;
    readonly present: boolean;
    readonly side: RefObject<HTMLDivElement | null>;
    readonly content: RefObject<HTMLDivElement | null>;
  };
}

/** 筛选栏的开合：宽窗里由页面记住 `shown`，窄时用抽屉，开合只在这一次里有效 */
export function useFilterSplit(
  area: 'songs' | 'albums' | 'playlist',
  shown: boolean,
  onShown: (shown: boolean) => void,
): FilterSplitState {
  const split = useLibrarySplit(area, PANE_WIDTH);
  const trigger = useRestoreFocusTarget();
  const entry = useContext(PageEntryContext);
  const history = useAtomValueRawSync(historyAtom);
  const active = entry === null || entry === history.entry;
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    if (!split.compact || !active) setDrawer(false);
  }, [split.compact, active]);
  const beside = shown && !split.compact;
  const side = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const motion = usePaneMotion(beside, side, content);
  return {
    measure: split.measure,
    open: split.compact ? drawer && active : beside,
    beside,
    trigger,
    setOpen(open) {
      if (split.compact) {
        setDrawer(open);
        return;
      }
      motion.capture();
      onShown(open);
    },
    parts: { split, present: motion.present && !split.compact, side, content },
  };
}

/** 左侧筛选栏与右侧列表。列表的左边距在栏展开时收窄，列表的样式表用 `--beside-inset` 取 */
export function FilterSplit({
  state,
  pane,
  children,
}: {
  readonly state: FilterSplitState;
  readonly pane: ReactNode;
  readonly children: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { split, present, side, content } = state.parts;
  return (
    <div className={styles.root}>
      {present && (
        <div
          ref={side}
          className={styles.side}
          inert={!state.beside}
          data-leaving={!state.beside || undefined}
        >
          <div className={styles.pane} style={{ width: split.size }}>
            {pane}
          </div>
          <LibrarySplitHandle split={split} label={t('query.filterSplit')} />
        </div>
      )}
      <div ref={content} className={styles.content} data-beside={state.beside || undefined}>
        {children}
      </div>
      {split.compact && (
        <LibraryDrawer
          open={state.open}
          title={t('query.filterPanel')}
          closeLabel={t('query.filterClose')}
          onOpenChange={state.setOpen}
        >
          <div className={styles.drawer}>{pane}</div>
        </LibraryDrawer>
      )}
    </div>
  );
}

/** 栏顶的一行，与列头同高；在抽屉里时标题由抽屉写，清除键移到抽屉的标题行 */
export function FilterPaneHead({
  title,
  clear,
}: {
  readonly title: string;
  /** 没有可清除的条件时不给 */
  readonly clear?: { readonly label: string; run(): void } | undefined;
}) {
  const controls = useViewControlStyles();
  const tools = useContext(LibraryDrawerToolsContext);
  const button = clear && (
    <Button
      size="small"
      appearance="subtle"
      className={controls.icon}
      onClick={clear.run}
      data-filter-clear
    >
      {clear.label}
    </Button>
  );
  if (tools !== undefined) return tools && createPortal(button, tools);
  return (
    <div className={styles.head}>
      <span className={styles.title}>{title}</span>
      {button}
    </div>
  );
}
