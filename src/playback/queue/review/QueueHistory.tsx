import { mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { pluralAtom } from '../../../i18n/plural.ts';
import {
  activate,
  emptySelection,
  menuSelection,
  pruneSelection,
  selectAll,
  type Modifiers,
} from '../../../kit/keyedSelection.ts';
import { PageNotice } from '../../../kit/PageNotice.tsx';
import { useService } from '../../../kit/useService.ts';
import { useStableCallback } from '../../../kit/useStableCallback.ts';
import { QueueMenu, type QueueMenuProps, type QueueMenuTarget } from '../QueueMenu.tsx';
import { pathOf } from '../queueMenu.ts';
import { QueueNotice } from '../QueueNotice.tsx';
import { QueueRow, type RowPoint } from '../QueueRow.tsx';
import { SPLIT_HEAD_HEIGHT, useQueueRowHeight } from '../queueRowHeight.ts';
import { queueKey } from '../queueServices.ts';
import { QueueTextRow } from '../QueueTextRow.tsx';
import { rowOffset } from '../rowOffset.ts';
import upcoming from '../QueueUpcoming.module.css';
import { useQueueVirtualRows } from '../useQueueVirtualRows.ts';
import { historyDayLabel, historyItems } from './historyItems.ts';
import { earlierPlaysFailedAtom } from './queueReview.ts';
import type { ReviewTrack } from './queueReviewModel.ts';
import styles from './QueueHistory.module.css';
import { useQueueHistory } from './useQueueHistory.ts';
import { useQueueReviewKeys } from './useQueueReviewKeys.ts';

const ignore = () => {};

interface HistoryVariables extends CSSProperties {
  '--queue-row-height': string;
}

/**
 * 整页的播放历史：最近的在最上面，按天分段，日期粘在滚动区上缘，每行写播放的时刻。根元素的父元素是滚动容器。
 * 双击、Enter 或封面上的播放键从这一首播起，← 返回队列。选取与队列页相同：Ctrl、Shift、Ctrl+A，菜单作用于选中的几首
 */
export function QueueHistory({
  onBack,
  query = '',
  headTools,
  variables: appearance,
  menu: Menu = QueueMenu,
}: {
  onBack(): void;
  /** 只列与它匹配的，见 `searchHistory`；查找框由外框画 */
  readonly query?: string;
  /** 给了就在最上面画一个粘住的节头，写「播放历史」与首数，形态同「接下来」，这几件排在它右侧；外框另有标题时不给 */
  readonly headTools?: ReactNode;
  /** 外框给的外观变量（见 `QueueListProps.variables`） */
  readonly variables?: Readonly<Record<`--${string}`, string>>;
  /** 行菜单的画法（见 `QueueListProps.menu`） */
  readonly menu?: ComponentType<QueueMenuProps>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const services = useService(queueKey);
  const rows = useQueueHistory(query);
  const failed = useAtomValueRawSync(earlierPlaysFailedAtom);
  const rowHeight = useQueueRowHeight();
  const root = useRef<HTMLDivElement>(null);
  const [stored, setSelection] = useState(() => emptySelection<string>());
  const [focused, setFocused] = useState<string | null>(null);
  const [menu, setMenu] = useState<QueueMenuTarget | null>(null);
  const [failures, setFailures] = useState(0);
  const { review } = services;
  useEffect(() => void review.readEarlier(), [review]);

  const heading = headTools !== undefined;
  const order = useMemo(() => rows.map((row) => row.key), [rows]);
  // 查找时没列出来的不算选中，命令只作用于看得见的
  const selection = useMemo(() => pruneSelection(stored, order), [stored, order]);
  const items = useMemo(() => historyItems(rows), [rows]);
  /** 每一天的标题在第几格，后面跟着几首 */
  const days = useMemo(() => {
    const heads = items.flatMap((item, at) => (item.kind === 'day' ? [{ day: item.at, at }] : []));
    return heads.map((head, index) => ({
      ...head,
      count: (heads[index + 1]?.at ?? items.length) - head.at - 1,
    }));
  }, [items]);
  const clock = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    [locale],
  );
  const viewport = useQueueVirtualRows(root, items.length, undefined, {
    sticky: false,
    stuck: SPLIT_HEAD_HEIGHT,
  });
  useKeepReading(root, rows, query, rowHeight, viewport.sync);

  const perform = (command: () => Promise<boolean>) => {
    void command().then((done) => {
      if (!done) setFailures((count) => count + 1);
    });
  };
  const play = (key: string) => {
    const row = rows.find((item) => item.key === key);
    if (row) perform(() => services.commands.playHandle(row.track.handle));
  };
  const openMenu = (key: string, at: RowPoint) => {
    const picked = menuSelection(selection, order, key);
    const targets = new Set(picked.targets);
    const chosen = rows.flatMap(({ key: id, track }, index) =>
      targets.has(id)
        ? [{ key: id, kind: 'review' as const, number: index + 1, track, row: null }]
        : [],
    );
    const anchor = chosen.find((row) => row.key === key);
    if (!anchor) return;
    setSelection(picked.selection);
    setMenu({ anchor, rows: chosen, at, play: () => play(key) });
    void services.menu.prepare(chosen.map((row) => pathOf(row.track)));
  };
  const pick = (key: string, modifiers: Modifiers) =>
    setSelection(activate(selection, order, key, modifiers));
  useQueueReviewKeys({
    records: root,
    rows,
    activate: pick,
    selectAll: () => setSelection(selectAll(order)),
    scroll: (index) => {
      const at = items.findIndex((item) => item.kind === 'track' && item.index === index);
      // 第一首上面是当天的标题，一起露出来
      viewport.reveal(index === 0 ? 0 : at);
    },
    play,
    menu: openMenu,
    close: onBack,
  });
  // 行是 `memo` 的，回调引用不变才挡得住滚动时整屏重画
  const rowPlay = useStableCallback(play);
  const rowMenu = useStableCallback(openMenu);
  const rowFocus = useStableCallback((key: string) => setFocused(key));
  const rowPointerDown = useStableCallback((event: PointerEvent<HTMLDivElement>, key: string) => {
    if (event.button !== 0) return;
    pick(key, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey });
    event.currentTarget.focus({ preventScroll: true });
  });

  const shown = viewport.visible.flatMap(({ index }) => {
    const item = items[index];
    return item?.kind === 'track' ? [{ at: index, ...item }] : [];
  });
  const keys = shown.map(({ row }) => row.key);
  const tabKey = keys.find((key) => key === focused) ?? keys[0];
  const now = Date.now();
  const variables: HistoryVariables = { ...appearance, '--queue-row-height': `${rowHeight}px` };
  const list = (
    <div
      ref={viewport.element}
      className={styles.list}
      role="listbox"
      aria-label={t('queue.review.title')}
      aria-multiselectable
      style={{ height: viewport.height }}
      data-queue-virtual-list={heading || undefined}
      data-queue-racing={viewport.racing || undefined}
    >
      {days
        .filter(
          ({ at, count }) =>
            !viewport.racing && at <= viewport.last && at + count >= viewport.first,
        )
        .map(({ day, at: head, count }) => {
          const label = historyDayLabel(day, now, locale);
          return (
            <div
              key={day}
              className={mergeClasses(upcoming.section, styles.section)}
              role="group"
              aria-label={label}
              style={rowOffset(head * rowHeight)}
            >
              <div className={styles.day} aria-hidden data-queue-history-day>
                {label}
              </div>
              <div className={upcoming.upBody}>
                <div
                  className={styles.rows}
                  role="presentation"
                  style={{ height: count * rowHeight }}
                  data-queue-virtual-list
                >
                  {shown
                    .filter(({ at }) => at > head && at <= head + count)
                    .map(({ at, row, index }) => (
                      <div
                        key={row.key}
                        className={styles.slot}
                        role="presentation"
                        style={{ height: rowHeight, ...rowOffset((at - head - 1) * rowHeight) }}
                        data-queue-review-index={index}
                      >
                        {viewport.textOnly(at) ? (
                          <QueueTextRow
                            kind="review"
                            track={row.track}
                            time={clock.format(row.at)}
                            selected={selection.selected.has(row.key)}
                          />
                        ) : (
                          <QueueRow
                            kind="review"
                            rowKey={row.key}
                            track={row.track}
                            time={clock.format(row.at)}
                            selected={selection.selected.has(row.key)}
                            current={tabKey === row.key}
                            lifted={false}
                            edge={at === head + count ? 'end' : undefined}
                            onPlay={rowPlay}
                            onMenu={rowMenu}
                            onFocus={rowFocus}
                            onPointerDown={rowPointerDown}
                          />
                        )}
                      </div>
                    ))}
                </div>
              </div>
            </div>
          );
        })}
    </div>
  );
  const notes = (
    <>
      {failed && (
        <PageNotice
          intent="error"
          className={styles.notice}
          action={{ label: t('queue.retryRows'), run: () => void review.readEarlier() }}
        >
          {t('queue.review.earlierFailed')}
        </PageNotice>
      )}
      {rows.length === 0 && (query.trim() || !failed) && (
        <p className={styles.empty}>
          {t(query.trim() ? 'albumDetail.noMatches' : 'queue.review.empty')}
        </p>
      )}
    </>
  );
  return (
    <div
      ref={root}
      className={styles.root}
      style={variables}
      data-queue-history
      data-queue-cards={appearance ? '' : undefined}
    >
      {heading ? (
        <section className={upcoming.section}>
          <div className={upcoming.upHead} data-queue-head="history">
            <span className={upcoming.upHeadText}>
              <span className={upcoming.upHeadTitle}>
                {t('queue.review.title')}
                {rows.length > 0 && (
                  <span className={upcoming.upHeadCount}>
                    {t(plural(rows.length, 'queue.countOne', 'queue.count'), {
                      count: rows.length,
                    })}
                  </span>
                )}
              </span>
            </span>
            {headTools}
          </div>
          {notes}
          <div className={mergeClasses(upcoming.upBody, styles.underHead)}>{list}</div>
        </section>
      ) : (
        <>
          {notes}
          {list}
        </>
      )}
      <QueueNotice notice={null} failed={failures} onUndo={ignore} onDismiss={ignore} />
      <Menu
        target={menu}
        isCurrent={() => menu?.rows.every((row) => order.includes(row.key)) ?? false}
        perform={perform}
        onClose={() => setMenu(null)}
      />
    </div>
  );
}

/** 换曲时新的一条加在最上面。停在顶上时跟着露出来，往下翻过时正在读的行不移位；换了要查找的词就回到最上面 */
function useKeepReading(
  root: RefObject<HTMLElement | null>,
  rows: readonly ReviewTrack[],
  query: string,
  rowHeight: number,
  sync: () => void,
): void {
  const previous = useRef({ rows, query });
  useLayoutEffect(() => {
    const scroller = root.current?.parentElement;
    const { rows: before, query: asked } = previous.current;
    previous.current = { rows, query };
    if (!scroller || before === rows || scroller.scrollTop === 0) return;
    if (asked !== query) {
      scroller.scrollTop = 0;
      sync();
      return;
    }
    const places = new Map<string, number>();
    historyItems(rows).forEach((item, at) => {
      if (item.kind === 'track') places.set(item.row.key, at);
    });
    const from = Math.floor(scroller.scrollTop / rowHeight);
    for (const [at, item] of historyItems(before).entries()) {
      const next = item.kind === 'track' && at >= from ? places.get(item.row.key) : undefined;
      if (next === undefined) continue;
      scroller.scrollTop += (next - at) * rowHeight;
      sync();
      return;
    }
  }, [root, rows, query, rowHeight, sync]);
}
